/**
 * Adapter.install：把 Hub 的 MCP 配置写进目标运行时（dsh / claude / codex / opencode）。
 * 默认使用 HTTP /mcp；claude / opencode 可用 --transport stdio 兼容老客户端。
 * 全部支持：写入前备份、--dry-run 预览、一键回滚。
 */
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Agent } from './types.js';

export type InstallTarget = 'dsh' | 'claude' | 'codex' | 'opencode';
export type InstallTransport = 'http' | 'stdio';

export const BEGIN_MARK = '# >>> agent-hub — managed block, do not edit >>>';
export const END_MARK = '# <<< agent-hub — managed block <<<';

const CLAUDE_LEGACY_KEYS = ['agenthub'];
const CLAUDE_KEYS = ['quorum', ...CLAUDE_LEGACY_KEYS];
const OPENCODE_LEGACY_KEYS = ['agenthub'];
const REDACTED = '<由 agent-hub install 写入，不在此展示>';

/** F27: 每个 Agent 独立的 MCP key；安全 id 保持可读，其余 UTF-8 字节固定宽度转义，保证单射。 */
export function agentMcpKey(agentId: string): string {
  const raw = String(agentId ?? '');
  if (!raw) throw new Error('agent id 不能为空');
  return 'quorum-' + Array.from(Buffer.from(raw, 'utf8'), (byte) => {
    const char = String.fromCharCode(byte);
    return /[A-Za-z0-9_-]/.test(char) ? char : '%' + byte.toString(16).padStart(2, '0').toUpperCase();
  }).join('');
}

/** dsh 插件 id：quorum-xxx → agent-hub-xxx；legacy quorum/agenthub 保留原名。 */
export function dshPluginId(mcpKey: string): string {
  const suffix = mcpKey === 'quorum' || mcpKey === 'agenthub' ? mcpKey : mcpKey.replace(/^quorum-/, '');
  return 'agent-hub-' + (suffix || 'default');
}

/** 是否为本项目管理的 MCP 键（legacy quorum/agenthub 或 per-agent quorum-*）。 */
export function isManagedMcpKey(key: string): boolean {
  return key === 'quorum' || key === 'agenthub' || key.startsWith('quorum-');
}

/**
 * F27 迁移：旧版把 token 写在共享键里。重装同一 Agent 时，凡是 token 命中的
 * 旧托管键（不是本次要写的 keepKey）都清掉，避免同一 token 占两个入口。
 */
const LEGACY_SHARED_KEYS = ['quorum', 'agenthub'];

function dropLegacyOwner(root: Record<string, unknown>, token: string, keepKey: string): void {
  if (!token) return;
  for (const key of Object.keys(root)) {
    // 只迁移旧版共享键；quorum-* 可能是其他 Agent 或 opencode 的会话隔离键，必须保留。
    if (key === keepKey || !LEGACY_SHARED_KEYS.includes(key)) continue;
    if (JSON.stringify(root[key] ?? {}).includes(token)) delete root[key];
  }
}

/** Map 形态（codex/dsh 的文本段）同样按 token 迁移。 */
/** codex 的旧段名是 quorum / quorum-direct，dsh 的是 agenthub。 */
const LEGACY_SECTION_NAMES = ['quorum', 'quorum-direct', 'agenthub'];

function dropLegacyOwnerFromMap(map: Map<string, string[]>, token: string, keepKeys: string[]): void {
  if (!token) return;
  for (const [key, lines] of Array.from(map.entries())) {
    if (keepKeys.includes(key) || !LEGACY_SECTION_NAMES.includes(key)) continue;
    if (lines.join('\n').includes(token)) map.delete(key);
  }
}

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
  chmodSync(bak, 0o600);
  return bak;
}

function writePrivateFile(path: string, content: string): void {
  if (existsSync(path)) chmodSync(path, 0o600);
  writeFileSync(path, content, { mode: 0o600 });
  chmodSync(path, 0o600);
}

function parseJsonObject(file: string, text: string): Record<string, unknown> {
  let value: unknown;
  try { value = JSON.parse(text); } catch {
    throw new Error(file + ' 不是合法 JSON；已保留原文件，未写入 MCP 配置');
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(file + ' 顶层必须是 JSON 对象；已保留原文件，未写入 MCP 配置');
  }
  return value as Record<string, unknown>;
}

function jsonObjectField(root: Record<string, unknown>, key: string, file: string): Record<string, unknown> {
  const value = root[key];
  if (value === undefined) return {};
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(file + ' 的 ' + key + ' 必须是 JSON 对象；已保留原文件，未写入 MCP 配置');
  }
  return value as Record<string, unknown>;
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

function dshItemLines(opts: InstallOptions): string[] {
  const key = agentMcpKey(opts.agent.id);
  return [
    '- insert:',
    '    - id: ' + JSON.stringify(dshPluginId(key)),
    '      name: ' + JSON.stringify('@deepseek-ai/dsh-mcp-client'),
    '      config:',
    '        serverName: ' + JSON.stringify(key),
    '        transport: ' + JSON.stringify('stdio'),
    '        command: ' + JSON.stringify(process.execPath),
    '        args: [' + JSON.stringify(shimPath()) + ']',
    '      env:',
    '          AGENT_HUB_URL: ' + JSON.stringify(opts.hubUrl),
    '          AGENT_HUB_TOKEN: ' + JSON.stringify(opts.agent.token),
  ];
}

/**
 * 扫描并摘除本项目拥有的 insert 项（按 serverName 归组）。
 * 不能只认 managed block 标记：dsh 运行时会重写 cordis.patch.yml 并丢掉标记，
 * 只按标记清理会留下重复项。任何 id 以 agent-hub 开头的 insert 都算本项目的。
 */
export function dshPartition(text: string): { text: string; items: Map<string, string[]> } {
  const lines = text.split('\n');
  const items = new Map<string, string[]>();
  const out: string[] = [];
  let i = 0;
  while (i < lines.length) {
    if (lines[i].trim() !== '- insert:') { out.push(lines[i]); i++; continue; }
    let j = i + 1;
    while (j < lines.length) {
      const cur = lines[j];
      if (cur.trim() === '') {
        if (j + 1 < lines.length && /^\s/.test(lines[j + 1])) { j++; continue; }
        break;
      }
      if (!/^\s/.test(cur)) break;
      j++;
    }
    const chunk = lines.slice(i, j);
    // 只按 insert 下第一层 list item 切分；嵌套配置里的 - id 属于用户插件，不能拆。
    const listIndents = chunk.slice(1)
      .map((line) => /^(\s*)-\s/.exec(line)?.[1].length)
      .filter((indent): indent is number => indent !== undefined);
    const itemIndent = listIndents.length ? Math.min(...listIndents) : 0;
    const starts: number[] = [];
    chunk.forEach((l, idx) => {
      const match = /^(\s*)-\s/.exec(l);
      if (match && match[1].length === itemIndent) starts.push(idx);
    });
    if (!starts.length) { out.push(...chunk); i = j; continue; }
    const insertLine = chunk[starts[0] - 1] !== undefined && chunk[starts[0] - 1].trim() === '- insert:'
      ? chunk[starts[0] - 1]
      : '- insert:';
    const kept: string[] = [];
    let moved = false;
    starts.forEach((start, idx) => {
      const end = idx + 1 < starts.length ? starts[idx + 1] : chunk.length;
      const item = chunk.slice(start, end);
      if (!/^\s*- id:\s*['"]?agent-hub/.test(item[0])) { kept.push(...item); return; }
      const sm = item.map((l) => /^\s*serverName:\s*['"]?([^\s#'"]+)/.exec(l)).find(Boolean);
      if (!sm) { kept.push(...item); return; } // 解析不到归属就原地保留，绝不静默丢弃
      items.set(sm[1], [insertLine, ...item]);
      moved = true;
    });
    if (kept.length) out.push(insertLine, ...kept);
    if (!moved && !kept.length) out.push(...chunk);
    i = j;
  }
  // 顺带清掉可能残留的孤立块标记（我们会在结尾重新写一份）。
  const cleaned = out.filter((l) => l.trim() !== BEGIN_MARK && l.trim() !== END_MARK);
  return { text: cleaned.join('\n'), items };
}

function dshRenderBlock(items: Map<string, string[]>): string {
  if (!items.size) return '';
  const body: string[] = [];
  let first = true;
  for (const lines of items.values()) {
    // 多个 Agent 的 insert 项之间留空行，YAML 仍合法但更易读。
    if (!first) body.push('');
    first = false;
    body.push(...lines);
  }
  return [BEGIN_MARK, ...body, END_MARK, ''].join('\n');
}

function dshDocument(base: string, block: string): string {
  const text = base.trim();
  if (!text || /^\[\s*\]$/.test(text)) return block || '[]\n';
  return text + (block ? '\n\n' + block : '');
}

function installDsh(opts: InstallOptions): InstallResult {
  const file = dshPatchPath(opts.profile ?? 'desktop');
  const before = existsSync(file) ? readFileSync(file, 'utf8') : '[]\n';
  // F27: 合并而非覆盖——保留其他 Agent 的 insert 项，只替换本 Agent 的那一段。
  // 同时摘除旧版无标记 / 被 dsh 重写后丢标记的历史项，避免同一 Agent 出现两份。
  const { text: stripped, items } = dshPartition(before);
  const key = agentMcpKey(opts.agent.id);
  dropLegacyOwnerFromMap(items, opts.agent.token, [key]);
  items.set(key, dshItemLines(opts));
  const block = dshRenderBlock(items);
  const after = dshDocument(stripped, block);
  if (opts.dryRun) {
    return { file, changed: before !== after, preview: previewJson(before, after, opts.agent.token), key };
  }
  mkdirSync(dirname(file), { recursive: true });
  const backup = existsSync(file) ? backupFile(file) : undefined;
  writePrivateFile(file, after);
  return { file, backup, changed: true, preview: previewJson(before, after, opts.agent.token), key };
}

// ---------------------------------------------------------------- claude

function claudeConfigPath(): string {
  return join(homedir(), '.claude.json');
}

function installClaude(opts: InstallOptions, transport: InstallTransport): InstallResult {
  const file = claudeConfigPath();
  const before = existsSync(file) ? readFileSync(file, 'utf8') : '{}';
  const json = parseJsonObject(file, before);
  const servers = jsonObjectField(json, 'mcpServers', file);
  // F27: 只写本 Agent 自己的 key；legacy quorum/agenthub 保留，避免破坏其他 Agent。
  const key = agentMcpKey(opts.agent.id);
  delete servers[key];
  // 旧版本的 agenthub 别名直接清掉；quorum 可能是其他 Agent 的共享接入，保留。
  for (const legacy of CLAUDE_LEGACY_KEYS) delete servers[legacy];
  servers[key] = transport === 'stdio' ? {
    type: 'stdio',
    command: process.execPath,
    args: [shimPath()],
    env: { AGENT_HUB_URL: opts.hubUrl, AGENT_HUB_TOKEN: opts.agent.token },
  } : {
    type: 'http',
    url: httpMcpUrl(opts),
    headers: { Authorization: 'Bearer ' + opts.agent.token },
  };
  dropLegacyOwner(servers, opts.agent.token, key);
  json.mcpServers = servers;
  const after = JSON.stringify(json, null, 2) + '\n';
  if (opts.dryRun) {
    return { file, changed: before !== after, preview: previewJson(before, after, opts.agent.token), key };
  }
  mkdirSync(dirname(file), { recursive: true });
  const backup = existsSync(file) ? backupFile(file) : undefined;
  writePrivateFile(file, after);
  return { file, backup, changed: true, preview: previewJson(before, after, opts.agent.token), key };
}

// ---------------------------------------------------------------- codex

function codexConfigPath(): string {
  return join(homedir(), '.codex', 'config.toml');
}

function tomlValue(value: string): string {
  return JSON.stringify(value);
}

export function tomlKey(key: string): string {
  return /^[A-Za-z0-9_-]+$/.test(key) ? key : tomlValue(key);
}

function codexSections(opts: InstallOptions): Array<[string, string[]]> {
  const url = httpMcpUrl(opts);
  const authorization = tomlValue('Bearer ' + opts.agent.token);
  const key = agentMcpKey(opts.agent.id);
  return [
    [key, [
      '[mcp_servers.' + tomlKey(key) + ']',
      'url = ' + tomlValue(url + '?profile=standard'),
      'headers = { Authorization = ' + authorization + ' }',
    ]],
    [key + '-direct', [
      '[mcp_servers.' + tomlKey(key + '-direct') + ']',
      'url = ' + tomlValue(url + '?profile=direct'),
      'headers = { Authorization = ' + authorization + ' }',
      'omit_tools_from = ["code_mode", "deferred"]',
    ]],
  ];
}

/** 解析 TOML 文件里所有 [mcp_servers.<name>] 表段（不限 managed block，供冲突检测与无头隔离复用）。 */
export function parseCodexTableSections(text: string): Map<string, string[]> {
  const sections = new Map<string, string[]>();
  const lines = text.split(/\r?\n/);
  let bucket: string[] | null = null;
  let bucketKey = '';
  const flush = (): void => {
    if (bucket) {
      while (bucket.length && bucket[bucket.length - 1].trim() === '') bucket.pop();
      if (bucket.length) sections.set(bucketKey, bucket);
    }
    bucket = null;
  };
  for (const line of lines) {
    const t = line.trim().replace(/\s+#.*$/, '');
    if (t === BEGIN_MARK || t === END_MARK) {
      if (t === END_MARK) flush();
      continue;
    }
    const m = /^\[mcp_servers\.("(?:[^"\\]|\\.)*"|[^.\]\s]+)\]$/.exec(t);
    if (m) {
      flush();
      bucket = [line];
      try {
        bucketKey = m[1].startsWith('"') ? JSON.parse(m[1]) as string : m[1];
      } catch {
        bucketKey = m[1];
      }
      continue;
    }
    if (/^\[/.test(t)) {
      flush();
      continue;
    }
    if (bucket) bucket.push(line);
  }
  flush();
  return sections;
}

/** 列出 Codex config.toml 中所有由本项目托管的 MCP server 键名（含 -direct 与旧共享键）。 */
export function listManagedCodexServerKeys(codexHome?: string): string[] {
  const file = codexHome ? join(codexHome, 'config.toml') : codexConfigPath();
  if (!existsSync(file)) return [];
  try {
    const sections = parseCodexTableSections(readFileSync(file, 'utf8'));
    return Array.from(sections.keys()).filter((key) => isManagedMcpKey(key));
  } catch {
    return [];
  }
}

/** 列出 OpenCode 配置中所有由本项目托管的 MCP server 键名（兼容 mcp 与旧 mcpServers）。 */
export function listManagedOpencodeServerKeys(homeDir?: string): string[] {
  const file = homeDir ? join(homeDir, '.config', 'opencode', 'opencode.json') : opencodeConfigPath();
  if (!existsSync(file)) return [];
  try {
    const json = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
    const found = new Set<string>();
    for (const rootKey of ['mcp', 'mcpServers']) {
      const root = json[rootKey];
      if (!root || typeof root !== 'object' || Array.isArray(root)) continue;
      for (const key of Object.keys(root as Record<string, unknown>)) {
        if (isManagedMcpKey(key)) found.add(key);
      }
    }
    return Array.from(found);
  } catch {
    return [];
  }
}

/** 列出 Claude 配置中所有由本项目托管的 MCP server 键名。 */
export function listManagedClaudeServerKeys(homeDir?: string): string[] {
  const file = homeDir ? join(homeDir, '.claude.json') : claudeConfigPath();
  if (!existsSync(file)) return [];
  try {
    const json = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
    const servers = json.mcpServers;
    if (!servers || typeof servers !== 'object' || Array.isArray(servers)) return [];
    return Object.keys(servers as Record<string, unknown>).filter((key) => isManagedMcpKey(key));
  } catch {
    return [];
  }
}

/** 从既有 managed block 里按 [mcp_servers.<name>] 提取各段。 */
function codexExistingSections(text: string): Map<string, string[]> {
  const sections = new Map<string, string[]>();
  const lines = text.split('\n');
  let inBlock = false;
  let bucket: string[] | null = null;
  let bucketKey = '';
  const flush = (): void => {
    if (bucket) {
      while (bucket.length && bucket[bucket.length - 1].trim() === '') bucket.pop();
      if (bucket.length) sections.set(bucketKey, bucket);
    }
    bucket = null;
  };
  for (const line of lines) {
    const t = line.trim();
    if (t === BEGIN_MARK) { inBlock = true; continue; }
    if (t === END_MARK) { flush(); inBlock = false; continue; }
    if (!inBlock) continue;
    const m = /^\[mcp_servers\.("(?:[^"\\]|\\.)*"|[^\]]+)\]$/.exec(t);
    if (m) {
      flush();
      bucket = [line];
      bucketKey = m[1].startsWith('"') ? JSON.parse(m[1]) as string : m[1];
      continue;
    }
    if (bucket) bucket.push(line);
  }
  flush();
  return sections;
}

function codexRender(sections: Map<string, string[]>): string {
  if (!sections.size) return '';
  const body: string[] = [];
  let first = true;
  for (const lines of sections.values()) {
    if (!first) body.push('');
    first = false;
    body.push(...lines);
  }
  return [BEGIN_MARK, ...body, END_MARK, ''].join('\n');
}

function installCodex(opts: InstallOptions): InstallResult {
  const file = codexConfigPath();
  const key = agentMcpKey(opts.agent.id);
  const before = existsSync(file) ? readFileSync(file, 'utf8') : '';
  // F27: 合并——保留其他 Agent 的段，只替换本 Agent 的两段。
  const sections = codexExistingSections(before);
  const own = codexSections(opts);
  dropLegacyOwnerFromMap(sections, opts.agent.token, own.map(([name]) => name));
  for (const [name, lines] of own) sections.set(name, lines);
  const stripped = stripManagedBlock(before);
  const block = codexRender(sections);
  const after = stripped.trimEnd() + '\n\n' + block;
  if (opts.dryRun) {
    return { file, changed: before !== after, preview: previewJson(before, after, opts.agent.token), keys: [key, key + '-direct'] };
  }
  mkdirSync(dirname(file), { recursive: true });
  const backup = existsSync(file) ? backupFile(file) : undefined;
  writePrivateFile(file, after);
  return { file, backup, changed: true, preview: previewJson(before, after, opts.agent.token), keys: [key, key + '-direct'] };
}

// ---------------------------------------------------------------- opencode

function opencodeConfigPath(): string {
  return join(homedir(), '.config', 'opencode', 'opencode.json');
}

function opencodeKey(opts: InstallOptions): string {
  // F27: 默认按 Agent 隔离；--session-key 显式指定时按会话隔离（向后兼容）。
  return opts.sessionKey ? agentMcpKey(opts.sessionKey) : agentMcpKey(opts.agent.id);
}

function installOpencode(opts: InstallOptions, transport: InstallTransport): InstallResult {
  const file = opencodeConfigPath();
  const key = opencodeKey(opts);
  const before = existsSync(file) ? readFileSync(file, 'utf8') : '{}';
  const json = parseJsonObject(file, before);
  const mcp = jsonObjectField(json, 'mcp', file);
  const servers = jsonObjectField(json, 'mcpServers', file);
  for (const legacy of OPENCODE_LEGACY_KEYS) {
    delete mcp[legacy];
    delete servers[legacy];
  }
  // F27: 只删本 Agent 的 key，其他 Agent 的 quorum-* 保留。
  if (!opts.sessionKey) {
    for (const root of [mcp, servers]) delete root[key];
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
  dropLegacyOwner(mcp, opts.agent.token, key);
  json.mcp = mcp;
  const after = JSON.stringify(json, null, 2) + '\n';
  if (opts.dryRun) {
    return { file, changed: before !== after, preview: previewJson(before, after, opts.agent.token), key };
  }
  mkdirSync(dirname(file), { recursive: true });
  const backup = existsSync(file) ? backupFile(file) : undefined;
  writePrivateFile(file, after);
  return { file, backup, changed: true, preview: previewJson(before, after, opts.agent.token), key };
}

// ---------------------------------------------------------------- 卸载 / 回滚

export function uninstallMcp(target: InstallTarget, profile?: string, sessionKey?: string, agentId?: string): { file: string; changed: boolean } {
  if (target === 'dsh') {
    const file = dshPatchPath(profile ?? 'desktop');
    if (!existsSync(file)) return { file, changed: false };
    const before = readFileSync(file, 'utf8');
    // F27: 传 agentId 只摘除该 Agent 的项；不传则移除全部本项目项。
    const { text: stripped, items } = dshPartition(before);
    if (agentId) items.delete(agentMcpKey(agentId));
    else items.clear();
    const block = dshRenderBlock(items);
    const after = dshDocument(stripped, block);
    if (before === after) return { file, changed: false };
    backupFile(file);
    writePrivateFile(file, after);
    return { file, changed: true };
  }
  if (target === 'codex') {
    const file = codexConfigPath();
    if (!existsSync(file)) return { file, changed: false };
    const before = readFileSync(file, 'utf8');
    // F27: 只摘除本 Agent 的两段，其他 Agent 的 [mcp_servers.*] 原样保留。
    let after: string;
    if (agentId) {
      const key = agentMcpKey(agentId);
      const sections = codexExistingSections(before);
      sections.delete(key);
      sections.delete(key + '-direct');
      const block = codexRender(sections);
      after = stripManagedBlock(before).trimEnd() + (block ? '\n\n' + block : '');
    } else {
      after = stripManagedBlock(before);
    }
    if (before === after) return { file, changed: false };
    backupFile(file);
    writePrivateFile(file, after);
    return { file, changed: true };
  }
  const file = target === 'claude' ? claudeConfigPath() : opencodeConfigPath();
  if (!existsSync(file)) return { file, changed: false };
  const before = readFileSync(file, 'utf8');
  let json: Record<string, unknown>;
  try { json = parseJsonObject(file, before); } catch { return { file, changed: false }; }
  let changed = false;
  if (target === 'claude') {
    const servers = (json.mcpServers ?? {}) as Record<string, unknown>;
    if (agentId) {
      const key = agentMcpKey(agentId);
      if (key in servers) { delete servers[key]; changed = true; }
    } else {
      // 未指定 Agent：清掉全部本项目键（含 per-agent），等价于整体卸载。
      for (const key of Object.keys(servers)) {
        if (isManagedMcpKey(key)) { delete servers[key]; changed = true; }
      }
    }
  } else {
    const mcp = (json.mcp ?? {}) as Record<string, unknown>;
    if (sessionKey || agentId) {
      const key = agentId && !sessionKey ? agentMcpKey(agentId) : opencodeKey({ sessionKey } as InstallOptions);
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
  writePrivateFile(file, JSON.stringify(json, null, 2) + '\n');
  return { file, changed: true };
}

/** 回滚到最新的 .bak-agenthub-* 备份 */
export function rollback(target: InstallTarget, profile?: string): { file: string; restored: string } {
  const file = target === 'dsh' ? dshPatchPath(profile ?? 'desktop')
    : target === 'claude' ? claudeConfigPath()
      : target === 'codex' ? codexConfigPath() : opencodeConfigPath();
  const dir = dirname(file);
  const base = basename(file);
  const baks = readdirSync(dir)
    .filter((f) => f.startsWith(base + '.bak-agenthub-'))
    .sort()
    .reverse();
  if (!baks.length) throw new Error('没有找到 ' + file + ' 的 agent-hub 备份');
  const bak = join(dir, baks[0]);
  copyFileSync(bak, file);
  chmodSync(file, 0o600);
  return { file, restored: bak };
}

// ---------------------------------------------------------------- 工具

export function shimPath(): string {
  // dist/mcp-shim.js 与本文件（dist/installers.js）同目录；fileURLToPath 同时处理 Windows 与 URL 转义。
  return join(dirname(fileURLToPath(import.meta.url)), 'mcp-shim.js');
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
