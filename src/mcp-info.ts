/**
 * Agent → MCP 配置的只读元数据。
 * 只返回路径、是否已安装和不含 token 的示例；真实 token 由 agent-hub install 写入，不经过控制台。
 */
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import {
  BEGIN_MARK,
  agentMcpKey,
  dshPartition,
  dshPluginId,
  isManagedMcpKey,
  listManagedClaudeServerKeys,
  listManagedCodexServerKeys,
  listManagedOpencodeServerKeys,
  parseCodexTableSections,
  shimPath,
  tomlKey,
  type InstallTransport,
} from './installers.js';
import { canonicalRuntime } from './desktop-runtime.js';

export type McpTarget = 'dsh' | 'claude' | 'codex' | 'opencode' | 'pi';

export interface McpInfo {
  target: McpTarget;
  configFile: string;
  installed: boolean;
  /** config-file = 静态写入客户端配置文件；dynamic-extension = 回合时按需注入扩展与短时令牌（Pi）。 */
  mode?: 'config-file' | 'dynamic-extension';
  shim: string;
  snippet: string;
  tokenNote: string;
}

export function mcpTargetForRuntime(runtime: string): McpTarget | null {
  switch (canonicalRuntime(runtime)) {
    case 'claude': return 'claude';
    case 'codex': return 'codex';
    case 'dsh': return 'dsh';
    case 'opencode': return 'opencode';
    case 'pi': return 'pi';
    default: return null;
  }
}

export function mcpConfigPath(target: McpTarget, profile = 'desktop'): string {
  switch (target) {
    case 'claude': return join(homedir(), '.claude.json');
    case 'codex': return join(homedir(), '.codex', 'config.toml');
    case 'dsh': return join(homedir(), '.dsh', 'profiles', profile, 'cordis.patch.yml');
    case 'opencode': return join(homedir(), '.config', 'opencode', 'opencode.json');
    // Pi 读的是 <agentDir>/mcp.json（默认 ~/.pi/agent/mcp.json），不是 ~/.pi/mcp.json。
    case 'pi': return join(homedir(), '.pi', 'agent', 'mcp.json');
  }
}

function hasJsonKey(text: string, root: string, keys: string[]): boolean {
  try {
    const json = JSON.parse(text) as Record<string, unknown>;
    const servers = (json[root] ?? {}) as Record<string, unknown>;
    return keys.some((key) => key in servers);
  } catch {
    return false;
  }
}

function yamlScalar(raw: string): string | null {
  const value = raw.trim();
  if (value.startsWith('"')) {
    const match = /^("(?:[^"\\]|\\.)*")/.exec(value);
    if (!match) return null;
    try { return JSON.parse(match[1]) as string; } catch { return null; }
  }
  if (value.startsWith("'")) {
    const match = /^('(?:''|[^'])*')/.exec(value);
    return match ? match[1].slice(1, -1).replace(/''/g, "'") : null;
  }
  return value.replace(/\s+#.*$/, '').trim() || null;
}

interface DshServerLine { index: number; indent: number }

/** 零散 dsh 条目里与 serverName 同级、仍属于本条目的键。 */
const DSH_LOOSE_SIBLING_KEYS = new Set(['env', 'transport', 'command', 'args', 'type', 'url', 'headers', 'timeout', 'cwd', 'name', 'oauth', 'enabled']);

function indentOf(line: string): number {
  return /^\s*/.exec(line)?.[0].length ?? 0;
}

/** 空行与 YAML 注释不参与条目边界判定（注释夹在 serverName 与 env 之间不代表条目结束）。 */
function isDshFiller(line: string): boolean {
  const t = line.trim();
  return !t || t.startsWith('#');
}

function isLooseSiblingKey(line: string): boolean {
  const m = /^\s*([A-Za-z0-9_.-]+)\s*:/.exec(line);
  return Boolean(m && DSH_LOOSE_SIBLING_KEYS.has(m[1]));
}

/** 扫描所有 serverName 行，返回与 key 精确匹配的行（按出现顺序）。 */
function findDshServerLines(lines: string[], key: string): DshServerLine[] {
  const out: DshServerLine[] = [];
  for (let i = 0; i < lines.length; i++) {
    const m = /^(\s*)serverName\s*:\s*(.*?)\s*$/.exec(lines[i]);
    if (!m || yamlScalar(m[2] ?? '') !== key) continue;
    out.push({ index: i, indent: m[1].length });
  }
  return out;
}

function hasDshServerName(text: string, key: string): boolean {
  return findDshServerLines(text.split(/\r?\n/), key).length > 0;
}

/**
 * 取 dsh 配置中 serverName 等于 key 的零散条目（非 agent-hub 托管项）的完整行范围。
 *
 * 条目边界取「列表项」或「最外层祖先映射键」，因此 transport / command / args / env
 * 无论写在 serverName 之前还是之后都会被包含；同时绝不跨到相邻条目，
 * 避免多 Agent 同文件时串用别人的 AGENT_HUB_URL / AGENT_HUB_TOKEN。
 */
function dshLooseEntryLines(text: string, key: string): string[] | null {
  const lines = text.split(/\r?\n/);
  const hits = findDshServerLines(lines, key);
  if (!hits.length) return null;
  // 多个同 serverName 条目时取后者：与 dshPartition 用 items.set 覆盖的结果保持一致。
  const { index: at, indent: serverIndent } = hits[hits.length - 1];
  let start = at;
  let boundary = serverIndent;
  let hasItem = false;
  for (let j = at - 1; j >= 0; j--) {
    if (isDshFiller(lines[j])) continue;
    const line = lines[j];
    const indent = indentOf(line);
    // 同级或更浅的列表项是新条目的起点（含 serverName 内联在 "- " 行上的写法），
    // 必须先于缩进比较判定，否则会越过它继续向上、把范围扩到整份文件。
    const item = /^(\s*)-\s/.exec(line);
    if (item && indent <= boundary) {
      start = j;
      boundary = indent;
      hasItem = true;
      break;
    }
    if (indent >= boundary) continue; // 与当前边界同级或更深：仍属本条目
    // 祖先映射键（config: / name: / id: 等）要并入条目，boundary 收窄到它的缩进。
    start = j;
    boundary = indent;
  }
  // 顶层零散映射（没有列表项祖先）：把写在 serverName 之前的同级兄弟键也纳入范围。
  if (!hasItem && serverIndent === 0) {
    for (let j = start - 1; j >= 0; j--) {
      if (isDshFiller(lines[j])) { start = j; continue; }
      const indent = indentOf(lines[j]);
      if (indent > 0 || isLooseSiblingKey(lines[j])) { start = j; continue; }
      break;
    }
  }
  let end = lines.length;
  for (let j = start + 1; j < lines.length; j++) {
    if (j === at) continue;
    const line = lines[j];
    if (isDshFiller(line)) continue;
    const indent = indentOf(line);
    if (indent > boundary) continue; // 条目内部
    if (!hasItem && indent === boundary && isLooseSiblingKey(line)) continue; // 同级的 env / transport 等
    end = j;
    break;
  }
  return lines.slice(start, end);
}

function hasCodexTable(text: string, key: string): boolean {
  const header = '[mcp_servers.' + tomlKey(key) + ']';
  return text.split(/\r?\n/).some((line) => line.trim().replace(/\s+#.*$/, '') === header);
}

function tomlStringScalar(raw: string): string | null {
  const value = raw.trim();
  if (value.startsWith('"')) {
    const match = /^("(?:[^"\\]|\\.)*")/.exec(value);
    if (!match) return null;
    try { return JSON.parse(match[1]) as string; } catch { return null; }
  }
  if (value.startsWith("'")) {
    const match = /^'([^']*)'/.exec(value);
    return match ? match[1] : null;
  }
  return null;
}

function codexSectionUrl(lines: string[]): string | null {
  for (const line of lines) {
    const m = /^\s*url\s*=\s*(.+)$/.exec(line);
    if (m) return tomlStringScalar(m[1]);
  }
  return null;
}

function codexSectionBearerToken(lines: string[]): string | null {
  for (const line of lines) {
    const m = /\bAuthorization\s*=\s*("(?:[^"\\]|\\.)*"|'[^']*')/.exec(line);
    if (!m) continue;
    const val = tomlStringScalar(m[1]);
    if (val && val.startsWith('Bearer ')) return val.slice(7);
  }
  return null;
}

function dshItemEnvScalar(lines: string[], envName: string): string | null {
  const re = new RegExp('^\\s*' + envName + '\\s*:\\s*(.*?)\\s*$');
  for (const line of lines) {
    const m = re.exec(line);
    if (m) return yamlScalar(m[1] ?? '');
  }
  return null;
}

function jsonEntryEnv(entry: Record<string, unknown>): Record<string, unknown> {
  // opencode stdio 写入字段为 environment；claude / 其余客户端为 env，两者都要兼容。
  const environment = entry.environment && typeof entry.environment === 'object' && !Array.isArray(entry.environment)
    ? entry.environment as Record<string, unknown>
    : {};
  const env = entry.env && typeof entry.env === 'object' && !Array.isArray(entry.env)
    ? entry.env as Record<string, unknown>
    : {};
  return { ...env, ...environment };
}

function jsonEntryUrl(entry: Record<string, unknown>): string {
  const env = jsonEntryEnv(entry);
  return String(entry.url ?? env.AGENT_HUB_URL ?? '');
}

function jsonEntryToken(entry: Record<string, unknown>): string | null {
  const headers = entry.headers && typeof entry.headers === 'object' && !Array.isArray(entry.headers)
    ? entry.headers as Record<string, unknown>
    : {};
  const authHeader = headers.Authorization ?? headers.authorization;
  if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    return authHeader.slice(7);
  }
  const env = jsonEntryEnv(entry);
  if (typeof env.AGENT_HUB_TOKEN === 'string' && env.AGENT_HUB_TOKEN) {
    return env.AGENT_HUB_TOKEN;
  }
  return null;
}

/**
 * 校验目标配置中指定 Agent 的 MCP 条目是否与当前 token 一致。
 * 用于避免删后重加 / 重置 hub.json 时复用旧 token 导致静默 401。
 */
export function mcpEntryMatchesToken(target: McpTarget, profile = 'desktop', agentId?: string, token?: string): boolean {
  if (!agentId || !token) return false;
  const file = mcpConfigPath(target, profile);
  if (!existsSync(file)) return false;
  let text = '';
  try { text = readFileSync(file, 'utf8'); } catch { return false; }
  const key = agentMcpKey(agentId);

  if (target === 'claude' || target === 'opencode' || target === 'pi') {
    // pi 现在走 dynamic-extension 注入（syncAgentMcp 不再静态安装）；这里保留对旧版 ~/.pi/agent/mcp.json 静态条目的兼容读取。
    const roots = target === 'opencode' ? ['mcp', 'mcpServers'] : ['mcpServers'];
    const entry = jsonServerEntry(text, roots, key);
    return entry ? jsonEntryToken(entry) === token : false;
  }
  if (target === 'codex') {
    const sections = parseCodexTableSections(text);
    const mainLines = sections.get(key);
    if (!mainLines || codexSectionBearerToken(mainLines) !== token) return false;
    // codex 同时维护 <key>-direct：如果存在但 token 过期，同样视为不匹配以便刷新。
    const directLines = sections.get(key + '-direct');
    if (directLines && codexSectionBearerToken(directLines) !== token) return false;
    return true;
  }
  const item = dshPartition(text).items.get(key);
  if (item) return dshItemEnvScalar(item, 'AGENT_HUB_TOKEN') === token;
  const loose = dshLooseEntryLines(text, key);
  return loose ? dshItemEnvScalar(loose, 'AGENT_HUB_TOKEN') === token : false;
}

/** 列出同一运行时共享配置文件中除当前 Agent 之外的其它 Quorum 托管 MCP 键名。 */
export function listOtherManagedMcpKeys(target: McpTarget, profile = 'desktop', ownAgentId?: string): string[] {
  const ownKey = ownAgentId ? agentMcpKey(ownAgentId) : '';
  let keys: string[] = [];
  if (target === 'claude') {
    keys = listManagedClaudeServerKeys();
  } else if (target === 'opencode') {
    keys = listManagedOpencodeServerKeys();
  } else if (target === 'codex') {
    // 折叠 <k>-direct，避免同一 Agent 在提示里出现两次。
    const raw = listManagedCodexServerKeys();
    const seen = new Set<string>();
    for (const k of raw) {
      if (ownKey && (k === ownKey || k === ownKey + '-direct')) continue;
      const base = k.endsWith('-direct') && k !== 'quorum-direct' ? k.slice(0, -'-direct'.length) : k;
      if (ownKey && base === ownKey) continue;
      seen.add(base);
    }
    return Array.from(seen);
  } else if (target === 'dsh') {
    const file = mcpConfigPath('dsh', profile);
    if (existsSync(file)) {
      try {
        keys = Array.from(dshPartition(readFileSync(file, 'utf8')).items.keys()).filter((k) => isManagedMcpKey(k));
      } catch { keys = []; }
    }
  }
  return keys.filter((k) => k !== ownKey);
}

export function isMcpInstalled(target: McpTarget, profile = 'desktop', agentId?: string, token?: string): boolean {
  const file = mcpConfigPath(target, profile);
  if (!existsSync(file)) return false;
  try {
    const text = readFileSync(file, 'utf8');
    // F27: 传 agentId 时优先看该 Agent 自己的 key，避免「别人装了就算我装了」。
    const key = agentId ? agentMcpKey(agentId) : '';
    let present = false;
    if (target === 'pi') {
      present = hasJsonKey(text, 'mcpServers', key ? [key] : ['quorum']);
    } else if (target === 'claude') {
      present = hasJsonKey(text, 'mcpServers', key ? [key] : ['quorum', 'agenthub']);
    } else if (target === 'opencode') {
      present = hasJsonKey(text, 'mcp', key ? [key] : ['quorum', 'agenthub']) ||
        hasJsonKey(text, 'mcpServers', key ? [key] : ['quorum', 'agenthub']);
    } else if (key) {
      // dsh / codex 用文本配置：只认完整 serverName 值或 TOML 表头，避免 key 包含关系误判。
      present = target === 'codex' ? hasCodexTable(text, key) : hasDshServerName(text, key);
    } else {
      present = text.includes(BEGIN_MARK);
    }
    if (!present) return false;
    // 同时提供 agentId 与 token 时，校验条目内的 token 与当前 Agent 一致，避免过期凭证误报已连接。
    if (agentId && token) return mcpEntryMatchesToken(target, profile, agentId, token);
    return true;
  } catch {
    return false;
  }
}

/** 取 URL 的 host:port，用于判断两个 Hub 地址是否指向同一实例。 */
function hostPort(raw: string): string | null {
  try { const u = new URL(raw); return u.host; } catch { return null; }
}

/** 在 JSON 配置里按 key 找 server 条目。 */
function jsonServerEntry(text: string, roots: string[], key: string): Record<string, unknown> | null {
  try {
    const json = JSON.parse(text) as Record<string, unknown>;
    for (const root of roots) {
      const servers = json[root];
      if (servers && typeof servers === 'object' && key in (servers as Record<string, unknown>)) {
        return (servers as Record<string, unknown>)[key] as Record<string, unknown>;
      }
    }
  } catch { /* 配置不是合法 JSON，交给 isMcpInstalled 的文本兜底 */ }
  return null;
}

/**
 * 复用/刷新 MCP 接入前的冲突检查：同一个 key 可能被另一个 Hub home 占用。
 * 严格按指定 key 所属的段/条目读取 URL（不拿整文件做子串包含），避免多 Hub 共存漏检。
 * 命中时返回现有地址（调用方拒绝覆盖并报错），否则返回 null。
 */
export function mcpEntryUrlConflict(target: McpTarget, profile: string, agentId: string, hubUrl: string): string | null {
  const file = mcpConfigPath(target, profile);
  if (!existsSync(file)) return null;
  const key = agentMcpKey(agentId);
  let text = '';
  try { text = readFileSync(file, 'utf8'); } catch { return null; }
  const want = hostPort(hubUrl);

  if (target === 'claude' || target === 'opencode' || target === 'pi') {
    // 同上：旧版 pi 静态条目仍可做 URL 冲突检查，新安装不会再写该文件。
    // 逐个根检查：jsonServerEntry 只返回第一个命中的根，旧残留条目可能落在另一个根里。
    const roots = target === 'opencode' ? ['mcp', 'mcpServers'] : ['mcpServers'];
    for (const root of roots) {
      const entry = jsonServerEntry(text, [root], key);
      if (!entry) continue;
      const url = jsonEntryUrl(entry);
      if (!url) continue;
      const got = hostPort(url);
      if (want && got && want !== got) return url;
    }
    return null;
  }

  if (target === 'codex') {
    const sections = parseCodexTableSections(text);
    // codex 会写 <key> 与 <key>-direct 两段：任一段指向别的 Hub 都要报冲突。
    for (const name of [key, key + '-direct']) {
      const lines = sections.get(name);
      if (!lines) continue;
      const url = codexSectionUrl(lines);
      if (!url) continue;
      const got = hostPort(url);
      if (want && got && want !== got) return url;
    }
    return null;
  }

  // dsh：优先按 dshPartition 提取本 Agent 对应 insert 项内的 AGENT_HUB_URL。
  const item = dshPartition(text).items.get(key);
  if (item) {
    const url = dshItemEnvScalar(item, 'AGENT_HUB_URL');
    if (!url) return null;
    const got = hostPort(url);
    return want && got && want !== got ? url : null;
  }
  // 非托管格式的零散条目（例如手工写入或测试最小样本）：没有 AGENT_HUB_URL 不误判冲突。
  const loose = dshLooseEntryLines(text, key);
  const fallbackUrl = loose ? dshItemEnvScalar(loose, 'AGENT_HUB_URL') : null;
  if (fallbackUrl) {
    const got = hostPort(fallbackUrl);
    if (want && got && want !== got) return fallbackUrl;
  }
  return null;
}

export function buildMcpSnippet(target: McpTarget, port: number, transport: InstallTransport = 'http', agentId?: string): string {
  const shim = shimPath();
  // F27: 示例片段也按 Agent 的 key 展示，和实际写入保持一致。
  const key = agentId ? agentMcpKey(agentId) : 'quorum';
  const url = 'http://127.0.0.1:' + port;
  const token = '<由 agent-hub install 写入，不在此展示>';
  if (target === 'claude') {
    const entry = transport === 'stdio' ? {
      type: 'stdio',
      command: process.execPath,
      args: [shim],
      env: { AGENT_HUB_URL: url, AGENT_HUB_TOKEN: token },
    } : {
      type: 'http',
      url: url + '/mcp',
      headers: { Authorization: 'Bearer ' + token },
    };
    return JSON.stringify({ mcpServers: { [key]: entry } }, null, 2);
  }
  if (target === 'opencode') {
    const entry = transport === 'stdio' ? {
      type: 'local',
      enabled: true,
      command: [process.execPath, shim],
      environment: { AGENT_HUB_URL: url, AGENT_HUB_TOKEN: token },
    } : {
      type: 'remote',
      enabled: true,
      url: url + '/mcp',
      headers: { Authorization: 'Bearer ' + token },
      oauth: false,
    };
    return JSON.stringify({ mcp: { [key]: entry } }, null, 2);
  }
  if (target === 'codex') {
    return [
      '[mcp_servers.' + tomlKey(key) + ']',
      'url = "' + url + '/mcp?profile=standard"',
      'headers = { Authorization = "Bearer ' + token + '" }',
      '',
      '[mcp_servers.' + tomlKey(key + '-direct') + ']',
      'url = "' + url + '/mcp?profile=direct"',
      'headers = { Authorization = "Bearer ' + token + '" }',
      'omit_tools_from = ["code_mode", "deferred"]',
    ].join('\n');
  }
  if (target === 'pi') {
    return JSON.stringify({
      mcpServers: {
        [key]: { type: 'http', url: url + '/mcp', headers: { Authorization: 'Bearer ' + token } },
      },
    }, null, 2);
  }
  return [
    BEGIN_MARK,
    '- insert:',
    '    - id: ' + JSON.stringify(dshPluginId(key)),
    '      name: ' + JSON.stringify('@deepseek-ai/dsh-mcp-client'),
    '      config:',
    '        serverName: ' + JSON.stringify(key),
    '        transport: ' + JSON.stringify('stdio'),
    '        command: ' + JSON.stringify(process.execPath),
    '        args: [' + JSON.stringify(shim) + ']',
    '      env:',
    '          AGENT_HUB_URL: ' + JSON.stringify(url),
    '          AGENT_HUB_TOKEN: ' + JSON.stringify(token),
    '# <<< agent-hub — managed block <<<',
  ].join('\n');
}

/** port 必传：片段里的 URL 必须指向真实监听端口，不能默认 7676。 */
export function mcpInfoForAgent(agent: { runtime: string; id?: string; token?: string }, port: number, transport: InstallTransport = 'http'): McpInfo | null {
  const target = mcpTargetForRuntime(agent.runtime);
  if (!target) return null;
  const agentId = agent.id;
  const isPi = target === 'pi';
  return {
    target,
    configFile: mcpConfigPath(target),
    installed: isMcpInstalled(target, 'desktop', agentId, agent.token),
    mode: isPi ? 'dynamic-extension' : 'config-file',
    shim: shimPath(),
    snippet: buildMcpSnippet(target, port, transport, agentId),
    tokenNote: isPi
      ? 'Pi 运行时在委派回合动态注入扩展与短时会话令牌，无需写入静态 mcp.json。'
      : '实际 token 由 agent-hub install 或注册流程写入目标配置；控制台不读取也不展示 token。',
  };
}
