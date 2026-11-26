/**
 * Adapter.install：把 Hub 的 MCP 配置写进目标运行时（dsh / claude / codex / opencode）。
 * 默认使用 HTTP /mcp；claude / opencode 可用 --transport stdio 兼容老客户端。
 * 全部支持：写入前备份、--dry-run 预览、一键回滚。
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import type { Agent } from './types.js';

export type InstallTarget = 'dsh' | 'claude' | 'codex' | 'opencode';
export type InstallTransport = 'http' | 'stdio';

export const BEGIN_MARK = '# >>> agent-hub — managed block, do not edit >>>';
export const END_MARK = '# <<< agent-hub — managed block <<<';

const CLAUDE_LEGACY_KEYS = ['agenthub'];
const CLAUDE_KEYS = ['quorum', ...CLAUDE_LEGACY_KEYS];
const OPENCODE_LEGACY_KEYS = ['agenthub'];
const REDACTED = '<由 agent-hub install 写入，不在此展示>';

export interface InstallOptions {
  target: InstallTarget;
  agent: Agent;
  hubUrl: string;
  /** dsh 的 profile 名，默认 desktop */
  profile?: string;
  /** 默认 http；claude / opencode 可显式传 stdio 兼容老客户端 */
  transport?: InstallTransport;
  /** opencode 多会话隔离键，配置键为 quorum-<id> */
  sessionKey?: string;
  dryRun?: boolean;
}

export interface InstallResult {
  file: string;
  backup?: string;
  changed: boolean;
  preview: string;
  key?: string;
  keys?: string[];
}

function backupFile(path: string): string {
  const bak = path + '.bak-agenthub-' + Date.now();
  copyFileSync(path, bak);
  return bak;
}

function httpMcpUrl(opts: InstallOptions): string {
  const base = opts.hubUrl.replace(/\/+$/, '');
  return base.endsWith('/mcp') ? base : base + '/mcp';
}

function transportOf(opts: InstallOptions): InstallTransport {
  return opts.transport ?? 'http';
}

function previewJson(before: string, after: string, token: string): string {
  return diffPreview(redactSecrets(before, token), redactSecrets(after, token));
}

function redactSecrets(text: string, token: string): string {
  const masked = token ? text.split(token).join(REDACTED) : text;
  return masked
    .replace(/("Authorization"\s*:\s*"Bearer )[^"]+(")/g, '$1' + REDACTED + '$2')
    .replace(/(Authorization\s*=\s*"Bearer )[^"]+(")/g, '$1' + REDACTED + '$2')
    .replace(/(AGENT_HUB_TOKEN['"]?\s*[:=]\s*['"])[^'"]+(['"])/g, '$1' + REDACTED + '$2');
}

export function installMcp(opts: InstallOptions): InstallResult {
  const transport = transportOf(opts);
  if (transport === 'stdio' && opts.target === 'codex') {
    throw new Error('codex 仅支持 HTTP MCP（--transport http）');
  }
  switch (opts.target) {
    case 'dsh': return installDsh(opts);
    case 'claude': return installClaude(opts, transport);
    case 'codex': return installCodex(opts);
    case 'opencode': return installOpencode(opts, transport);
  }
}

// ---------------------------------------------------------------- dsh

function dshPatchPath(profile: string): string {
  return join(homedir(), '.dsh', 'profiles', profile, 'cordis.patch.yml');
}

function dshBlock(opts: InstallOptions): string {
  return [
    BEGIN_MARK,
    '- insert:',
    '    - id: agent-hub',
    "      name: '@deepseek-ai/dsh-mcp-client'",
    '      config:',
    '        serverName: agenthub',
    '        transport: stdio',
    "        command: '" + process.execPath + "'",
    "        args: ['" + shimPath() + "']",
    '        env:',
    "          AGENT_HUB_URL: '" + opts.hubUrl + "'",
    "          AGENT_HUB_TOKEN: '" + opts.agent.token + "'",
    END_MARK,
    '',
  ].join('\n');
}

function installDsh(opts: InstallOptions): InstallResult {
  const file = dshPatchPath(opts.profile ?? 'desktop');
  const block = dshBlock(opts);
  const before = existsSync(file) ? readFileSync(file, 'utf8') : '[]\n';
  const stripped = stripManagedBlock(before);
  const after = stripped.trimEnd() + '\n\n' + block;
  if (opts.dryRun) {
    return { file, changed: before !== after, preview: previewJson(before, after, opts.agent.token) };
  }
  mkdirSync(dirname(file), { recursive: true });
  const backup = existsSync(file) ? backupFile(file) : undefined;
  writeFileSync(file, after);
  return { file, backup, changed: true, preview: previewJson(before, after, opts.agent.token) };
}

// ---------------------------------------------------------------- claude

function claudeConfigPath(): string {
  return join(homedir(), '.claude.json');
}

function installClaude(opts: InstallOptions, transport: InstallTransport): InstallResult {
  const file = claudeConfigPath();
  const before = existsSync(file) ? readFileSync(file, 'utf8') : '{}';
  let json: Record<string, unknown> = {};
  try { json = JSON.parse(before) as Record<string, unknown>; } catch { json = {}; }
  const servers = (json.mcpServers ?? {}) as Record<string, unknown>;
  for (const key of CLAUDE_KEYS) delete servers[key];
  servers.quorum = transport === 'stdio' ? {
    type: 'stdio',
    command: process.execPath,
    args: [shimPath()],
    env: { AGENT_HUB_URL: opts.hubUrl, AGENT_HUB_TOKEN: opts.agent.token },
  } : {
    type: 'http',
    url: httpMcpUrl(opts),
    headers: { Authorization: 'Bearer ' + opts.agent.token },
  };
  json.mcpServers = servers;
  const after = JSON.stringify(json, null, 2) + '\n';
  if (opts.dryRun) {
    return { file, changed: before !== after, preview: previewJson(before, after, opts.agent.token), key: 'quorum' };
  }
  mkdirSync(dirname(file), { recursive: true });
  const backup = existsSync(file) ? backupFile(file) : undefined;
  writeFileSync(file, after);
  return { file, backup, changed: true, preview: previewJson(before, after, opts.agent.token), key: 'quorum' };
}

// ---------------------------------------------------------------- codex

function codexConfigPath(): string {
  return join(homedir(), '.codex', 'config.toml');
}

function tomlValue(value: string): string {
  return JSON.stringify(value);
}

function codexBlock(opts: InstallOptions): string {
  const url = httpMcpUrl(opts);
  const authorization = tomlValue('Bearer ' + opts.agent.token);
  return [
    BEGIN_MARK,
    '[mcp_servers.quorum]',
    'url = ' + tomlValue(url + '?profile=standard'),
    'headers = { Authorization = ' + authorization + ' }',
    '',
    '[mcp_servers.quorum-direct]',
    'url = ' + tomlValue(url + '?profile=direct'),
    'headers = { Authorization = ' + authorization + ' }',
    'omit_tools_from = ["code_mode", "deferred"]',
    END_MARK,
    '',
  ].join('\n');
}

function installCodex(opts: InstallOptions): InstallResult {
  const file = codexConfigPath();
  const before = existsSync(file) ? readFileSync(file, 'utf8') : '';
  const block = codexBlock(opts);
  const stripped = stripManagedBlock(before);
  const after = stripped.trimEnd() + '\n\n' + block;
  if (opts.dryRun) {
    return { file, changed: before !== after, preview: previewJson(before, after, opts.agent.token), keys: ['quorum', 'quorum-direct'] };
  }
  mkdirSync(dirname(file), { recursive: true });
  const backup = existsSync(file) ? backupFile(file) : undefined;
  writeFileSync(file, after);
  return { file, backup, changed: true, preview: previewJson(before, after, opts.agent.token), keys: ['quorum', 'quorum-direct'] };
}

// ---------------------------------------------------------------- opencode

function opencodeConfigPath(): string {
  return join(homedir(), '.config', 'opencode', 'opencode.json');
}

function opencodeKey(opts: InstallOptions): string {
  return opts.sessionKey ? 'quorum-' + opts.sessionKey : 'quorum';
}

function installOpencode(opts: InstallOptions, transport: InstallTransport): InstallResult {
  const file = opencodeConfigPath();
  const key = opencodeKey(opts);
  const before = existsSync(file) ? readFileSync(file, 'utf8') : '{}';
  let json: Record<string, unknown> = {};
  try { json = JSON.parse(before) as Record<string, unknown>; } catch { json = {}; }
  const mcp = (json.mcp ?? {}) as Record<string, unknown>;
  const servers = (json.mcpServers ?? {}) as Record<string, unknown>;
  for (const legacy of OPENCODE_LEGACY_KEYS) {
    delete mcp[legacy];
    delete servers[legacy];
  }
  if (!opts.sessionKey) {
    for (const root of [mcp, servers]) {
      for (const stale of Object.keys(root)) {
        if (stale === 'quorum' || stale.startsWith('quorum-')) delete root[stale];
      }
    }
  }
  delete servers[key];
  if (Object.keys(servers).length) json.mcpServers = servers; else delete json.mcpServers;
  mcp[key] = transport === 'stdio' ? {
    type: 'local',
    enabled: true,
    command: [process.execPath, shimPath()],
    environment: { AGENT_HUB_URL: opts.hubUrl, AGENT_HUB_TOKEN: opts.agent.token },
  } : {
    type: 'remote',
    enabled: true,
    url: httpMcpUrl(opts),
    headers: { Authorization: 'Bearer ' + opts.agent.token },
    oauth: false,
  };
  json.mcp = mcp;
  const after = JSON.stringify(json, null, 2) + '\n';
  if (opts.dryRun) {
    return { file, changed: before !== after, preview: previewJson(before, after, opts.agent.token), key };
  }
  mkdirSync(dirname(file), { recursive: true });
  const backup = existsSync(file) ? backupFile(file) : undefined;
  writeFileSync(file, after);
  return { file, backup, changed: true, preview: previewJson(before, after, opts.agent.token), key };
}

// ---------------------------------------------------------------- 卸载 / 回滚

export function uninstallMcp(target: InstallTarget, profile?: string, sessionKey?: string): { file: string; changed: boolean } {
  if (target === 'dsh') {
    const file = dshPatchPath(profile ?? 'desktop');
    if (!existsSync(file)) return { file, changed: false };
    const before = readFileSync(file, 'utf8');
    const after = stripManagedBlock(before);
    if (before === after) return { file, changed: false };
    backupFile(file);
    writeFileSync(file, after);
    return { file, changed: true };
  }
  if (target === 'codex') {
    const file = codexConfigPath();
    if (!existsSync(file)) return { file, changed: false };
    const before = readFileSync(file, 'utf8');
    const after = stripManagedBlock(before);
    if (before === after) return { file, changed: false };
    backupFile(file);
    writeFileSync(file, after);
    return { file, changed: true };
  }
  const file = target === 'claude' ? claudeConfigPath() : opencodeConfigPath();
  if (!existsSync(file)) return { file, changed: false };
  const before = readFileSync(file, 'utf8');
  let json: Record<string, unknown> = {};
  try { json = JSON.parse(before) as Record<string, unknown>; } catch { return { file, changed: false }; }
  let changed = false;
  if (target === 'claude') {
    const servers = (json.mcpServers ?? {}) as Record<string, unknown>;
    for (const key of CLAUDE_KEYS) if (key in servers) { delete servers[key]; changed = true; }
  } else {
    const mcp = (json.mcp ?? {}) as Record<string, unknown>;
    if (sessionKey) {
      const key = opencodeKey({ sessionKey } as InstallOptions);
      if (key in mcp) { delete mcp[key]; changed = true; }
    } else {
      // install 写 mcp.*；历史版本可能写在 mcpServers.*，两处都要清，否则 uninstall 后仍残留。
      const servers = (json.mcpServers ?? {}) as Record<string, unknown>;
      for (const root of [mcp, servers]) {
        for (const key of Object.keys(root)) {
          if (OPENCODE_LEGACY_KEYS.includes(key) || key === 'quorum' || key.startsWith('quorum-')) {
            delete root[key];
            changed = true;
          }
        }
      }
      if (Object.keys(servers).length) json.mcpServers = servers; else delete json.mcpServers;
    }
  }
  if (!changed) return { file, changed: false };
  backupFile(file);
  writeFileSync(file, JSON.stringify(json, null, 2) + '\n');
  return { file, changed: true };
}

/** 回滚到最新的 .bak-agenthub-* 备份 */
export function rollback(target: InstallTarget, profile?: string): { file: string; restored: string } {
  const file = target === 'dsh' ? dshPatchPath(profile ?? 'desktop')
    : target === 'claude' ? claudeConfigPath()
      : target === 'codex' ? codexConfigPath() : opencodeConfigPath();
  const dir = dirname(file);
  const base = file.split('/').pop() ?? '';
  const baks = readdirSync(dir)
    .filter((f) => f.startsWith(base + '.bak-agenthub-'))
    .sort()
    .reverse();
  if (!baks.length) throw new Error('没有找到 ' + file + ' 的 agent-hub 备份');
  const bak = join(dir, baks[0]);
  copyFileSync(bak, file);
  return { file, restored: bak };
}

// ---------------------------------------------------------------- 工具

export function shimPath(): string {
  // dist/mcp-shim.js 与本文件（dist/installers.js）同目录；路径可能含空格/中文，需解码
  return join(decodeURIComponent(dirname(new URL(import.meta.url).pathname)), 'mcp-shim.js');
}

export function stripManagedBlock(text: string): string {
  const lines = text.split('\n');
  const out: string[] = [];
  let inBlock = false;
  for (const line of lines) {
    if (line.trim() === BEGIN_MARK) { inBlock = true; continue; }
    if (line.trim() === END_MARK) { inBlock = false; continue; }
    if (!inBlock) out.push(line);
  }
  return out.join('\n');
}

function diffPreview(before: string, after: string): string {
  const b = before.split('\n');
  const a = after.split('\n');
  const added = a.filter((l) => !b.includes(l) && l.trim() !== '');
  const removed = b.filter((l) => !a.includes(l) && l.trim() !== '');
  return [
    '--- 将新增 ' + added.length + ' 行 / 删除 ' + removed.length + ' 行 ---',
    ...added.slice(0, 40).map((l) => '+ ' + l),
    ...removed.slice(0, 10).map((l) => '- ' + l),
  ].join('\n');
}
