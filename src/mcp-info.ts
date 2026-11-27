/**
 * Agent → MCP 配置的只读元数据。
 * 只返回路径、是否已安装和不含 token 的示例；真实 token 由 agent-hub install 写入，不经过控制台。
 */
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { BEGIN_MARK, shimPath, type InstallTransport } from './installers.js';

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
  switch (runtime) {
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

export function isMcpInstalled(target: McpTarget, profile = 'desktop'): boolean {
  const file = mcpConfigPath(target, profile);
  if (!existsSync(file)) return false;
  try {
    const text = readFileSync(file, 'utf8');
    if (target === 'dsh' || target === 'codex') return text.includes(BEGIN_MARK);
    if (target === 'pi') return hasJsonKey(text, 'mcpServers', ['quorum']);
    if (target === 'claude') return hasJsonKey(text, 'mcpServers', ['quorum', 'agenthub']);
    return hasJsonKey(text, 'mcp', ['quorum', 'agenthub']) || hasJsonKey(text, 'mcpServers', ['quorum', 'agenthub']);
  } catch {
    return false;
  }
}

export function buildMcpSnippet(target: McpTarget, port: number, transport: InstallTransport = 'http'): string {
  const shim = shimPath();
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
    return JSON.stringify({ mcpServers: { quorum: entry } }, null, 2);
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
    return JSON.stringify({ mcp: { quorum: entry } }, null, 2);
  }
  if (target === 'codex') {
    return [
      '[mcp_servers.quorum]',
      'url = "' + url + '/mcp?profile=standard"',
      'headers = { Authorization = "Bearer ' + token + '" }',
      '',
      '[mcp_servers.quorum-direct]',
      'url = "' + url + '/mcp?profile=direct"',
      'headers = { Authorization = "Bearer ' + token + '" }',
      'omit_tools_from = ["code_mode", "deferred"]',
    ].join('\n');
  }
  if (target === 'pi') {
    return JSON.stringify({
      mcpServers: {
        quorum: { type: 'http', url: url + '/mcp', headers: { Authorization: 'Bearer ' + token } },
      },
    }, null, 2);
  }
  return [
    BEGIN_MARK,
    '- insert:',
    '    - id: agent-hub',
    "      name: '@deepseek-ai/dsh-mcp-client'",
    '      config:',
    '        serverName: agenthub',
    '        transport: stdio',
    "        command: '" + process.execPath + "'",
    "        args: ['" + shim + "']",
    '        env:',
    "          AGENT_HUB_URL: '" + url + "'",
    "          AGENT_HUB_TOKEN: '" + token + "'",
    '# <<< agent-hub — managed block <<<',
  ].join('\n');
}

/** port 必传：片段里的 URL 必须指向真实监听端口，不能默认 7676。 */
export function mcpInfoForAgent(agent: { runtime: string }, port: number, transport: InstallTransport = 'http'): McpInfo | null {
  const target = mcpTargetForRuntime(agent.runtime);
  if (!target) return null;
  return {
    target,
    configFile: mcpConfigPath(target),
    installed: isMcpInstalled(target),
    shim: shimPath(),
    snippet: buildMcpSnippet(target, port, transport),
    tokenNote: '实际 token 由 agent-hub install 写入目标配置；控制台不读取也不展示 token。',
  };
}
