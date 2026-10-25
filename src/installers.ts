/**
 * Adapter.install：把 Hub 的 MCP 垫片写进目标运行时的配置（方案 4.6）。
 * 三个安装目标：dsh（cordis.patch.yml managed block）、claude（~/.claude.json mcpServers）、
 * opencode（~/.config/opencode/opencode.json mcp）。
 * 全部支持：写入前备份、--dry-run 预览、一键回滚。
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import type { Agent } from './types.js';

export type InstallTarget = 'dsh' | 'claude' | 'opencode';

export const BEGIN_MARK = '# >>> agent-hub — managed block, do not edit >>>';
export const END_MARK = '# <<< agent-hub — managed block <<<';

export interface InstallOptions {
  target: InstallTarget;
  agent: Agent;
  hubUrl: string;
  /** dsh 的 profile 名，默认 desktop */
  profile?: string;
  dryRun?: boolean;
}

export interface InstallResult {
  file: string;
  backup?: string;
  changed: boolean;
  preview: string;
}

function backupFile(path: string): string {
  const bak = path + '.bak-agenthub-' + Date.now();
  copyFileSync(path, bak);
  return bak;
}

export function installMcp(opts: InstallOptions): InstallResult {
  switch (opts.target) {
    case 'dsh': return installDsh(opts);
    case 'claude': return installClaude(opts);
    case 'opencode': return installOpencode(opts);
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
    return { file, changed: before !== after, preview: diffPreview(before, after) };
  }
  mkdirSync(dirname(file), { recursive: true });
  const backup = existsSync(file) ? backupFile(file) : undefined;
  writeFileSync(file, after);
  return { file, backup, changed: true, preview: diffPreview(before, after) };
}

// ---------------------------------------------------------------- claude

function claudeConfigPath(): string {
  return join(homedir(), '.claude.json');
}

function installClaude(opts: InstallOptions): InstallResult {
  const file = claudeConfigPath();
  const before = existsSync(file) ? readFileSync(file, 'utf8') : '{}';
  let json: Record<string, unknown> = {};
  try { json = JSON.parse(before) as Record<string, unknown>; } catch { json = {}; }
  const servers = (json.mcpServers ?? {}) as Record<string, unknown>;
  servers.agenthub = {
    type: 'stdio',
    command: process.execPath,
    args: [shimPath()],
    env: { AGENT_HUB_URL: opts.hubUrl, AGENT_HUB_TOKEN: opts.agent.token },
  };
  json.mcpServers = servers;
  const after = JSON.stringify(json, null, 2) + '\n';
  if (opts.dryRun) {
    return { file, changed: before !== after, preview: diffPreview(before, after) };
  }
  mkdirSync(dirname(file), { recursive: true });
  const backup = existsSync(file) ? backupFile(file) : undefined;
  writeFileSync(file, after);
  return { file, backup, changed: true, preview: diffPreview(before, after) };
}

// ---------------------------------------------------------------- opencode

function opencodeConfigPath(): string {
  return join(homedir(), '.config', 'opencode', 'opencode.json');
}

function installOpencode(opts: InstallOptions): InstallResult {
  const file = opencodeConfigPath();
  const before = existsSync(file) ? readFileSync(file, 'utf8') : '{}';
  let json: Record<string, unknown> = {};
  try { json = JSON.parse(before) as Record<string, unknown>; } catch { json = {}; }
  const mcp = (json.mcp ?? {}) as Record<string, unknown>;
  mcp.agenthub = {
    type: 'local',
    enabled: true,
    command: [process.execPath, shimPath()],
    environment: { AGENT_HUB_URL: opts.hubUrl, AGENT_HUB_TOKEN: opts.agent.token },
  };
  json.mcp = mcp;
  const after = JSON.stringify(json, null, 2) + '\n';
  if (opts.dryRun) {
    return { file, changed: before !== after, preview: diffPreview(before, after) };
  }
  mkdirSync(dirname(file), { recursive: true });
  const backup = existsSync(file) ? backupFile(file) : undefined;
  writeFileSync(file, after);
  return { file, backup, changed: true, preview: diffPreview(before, after) };
}

// ---------------------------------------------------------------- 卸载 / 回滚

export function uninstallMcp(target: InstallTarget, profile?: string): { file: string; changed: boolean } {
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
  // JSON 型配置：删除对应键
  const file = target === 'claude' ? claudeConfigPath() : opencodeConfigPath();
  if (!existsSync(file)) return { file, changed: false };
  const before = readFileSync(file, 'utf8');
  let json: Record<string, unknown> = {};
  try { json = JSON.parse(before) as Record<string, unknown>; } catch { return { file, changed: false }; }
  if (target === 'claude') {
    const servers = (json.mcpServers ?? {}) as Record<string, unknown>;
    if (!('agenthub' in servers)) return { file, changed: false };
    delete servers.agenthub;
  } else {
    const mcp = (json.mcp ?? {}) as Record<string, unknown>;
    if (!('agenthub' in mcp)) return { file, changed: false };
    delete mcp.agenthub;
  }
  backupFile(file);
  writeFileSync(file, JSON.stringify(json, null, 2) + '\n');
  return { file, changed: true };
}

/** 回滚到最新的 .bak-agenthub-* 备份 */
export function rollback(target: InstallTarget, profile?: string): { file: string; restored: string } {
  const file = target === 'dsh' ? dshPatchPath(profile ?? 'desktop')
    : target === 'claude' ? claudeConfigPath() : opencodeConfigPath();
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
