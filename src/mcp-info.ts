/**
 * Agent → MCP 配置的只读元数据。
 * 只返回路径、是否已安装和不含 token 的示例；真实 token 由 agent-hub install 写入，不经过控制台。
 */
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { BEGIN_MARK, agentMcpKey, dshPluginId, shimPath, tomlKey, type InstallTransport } from './installers.js';
import { canonicalRuntime } from './desktop-runtime.js';

export type McpTarget = 'dsh' | 'claude' | 'codex' | 'opencode' | 'pi';

export interface McpInfo {
  target: McpTarget;
  configFile: string;
  installed: boolean;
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

function hasDshServerName(text: string, key: string): boolean {
  for (const match of text.matchAll(/^\s*serverName\s*:\s*(.*?)\s*$/gm)) {
    if (yamlScalar(match[1] ?? '') === key) return true;
  }
  return false;
}

function hasCodexTable(text: string, key: string): boolean {
  const header = '[mcp_servers.' + tomlKey(key) + ']';
  return text.split(/\r?\n/).some((line) => line.trim().replace(/\s+#.*$/, '') === header);
}

export function isMcpInstalled(target: McpTarget, profile = 'desktop', agentId?: string, _token?: string): boolean {
  const file = mcpConfigPath(target, profile);
  if (!existsSync(file)) return false;
  try {
    const text = readFileSync(file, 'utf8');
    // F27: 传 agentId 时优先看该 Agent 自己的 key，避免「别人装了就算我装了」。
    const key = agentId ? agentMcpKey(agentId) : '';
    if (target === 'pi') return hasJsonKey(text, 'mcpServers', key ? [key] : ['quorum']);
    if (target === 'claude') {
      return hasJsonKey(text, 'mcpServers', key ? [key] : ['quorum', 'agenthub']);
    }
    if (target === 'opencode') {
      return hasJsonKey(text, 'mcp', key ? [key] : ['quorum', 'agenthub']) ||
        hasJsonKey(text, 'mcpServers', key ? [key] : ['quorum', 'agenthub']);
    }
    // dsh / codex 用文本配置：只认完整 serverName 值或 TOML 表头，避免 key 包含关系误判。
    if (key) return target === 'codex' ? hasCodexTable(text, key) : hasDshServerName(text, key);
    return text.includes(BEGIN_MARK);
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
 * 复用 MCP 接入前的冲突检查：同一个 key 可能被另一个 Hub home 占用。
 * 命中时返回现有地址（调用方拒绝复用并报错），否则返回 null。
 */
export function mcpEntryUrlConflict(target: McpTarget, profile: string, agentId: string, hubUrl: string): string | null {
  const file = mcpConfigPath(target, profile);
  if (!existsSync(file)) return null;
  const key = agentMcpKey(agentId);
  let text = '';
  try { text = readFileSync(file, 'utf8'); } catch { return null; }

  if (target === 'claude' || target === 'opencode' || target === 'pi') {
    const roots = target === 'opencode' ? ['mcp', 'mcpServers'] : ['mcpServers'];
    const entry = jsonServerEntry(text, roots, key);
    if (!entry) return null;
    const env = (entry.env && typeof entry.env === 'object') ? entry.env as Record<string, unknown> : {};
    const url = String(entry.url ?? env.AGENT_HUB_URL ?? '');
    if (!url) return null;
    const want = hostPort(hubUrl);
    const got = hostPort(url);
    return want && got && want !== got ? url : null;
  }

  // dsh / codex 是文本配置：精确 key 存在但全文没有当前 Hub 地址，视为疑似冲突。
  const hasKey = target === 'codex' ? hasCodexTable(text, key) : hasDshServerName(text, key);
  if (hasKey && !text.includes(hubUrl)) return '配置中没有当前 Hub 地址';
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
  return {
    target,
    configFile: mcpConfigPath(target),
    installed: isMcpInstalled(target, 'desktop', agentId, agent.token),
    shim: shimPath(),
    snippet: buildMcpSnippet(target, port, transport, agentId),
    tokenNote: '实际 token 由 agent-hub install 写入目标配置；控制台不读取也不展示 token。',
  };
}
