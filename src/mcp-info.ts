/**
 * Agent → MCP 垫片配置的只读元数据。
 * 只返回路径、是否已安装和不含 token 的示例；真实 token 由 agent-hub install 写入，不经过控制台。
 */
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { BEGIN_MARK, shimPath } from './installers.js';

export type McpTarget = 'dsh' | 'claude' | 'opencode';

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
    case 'dsh': return 'dsh';
    case 'opencode': return 'opencode';
    default: return null;
  }
}

export function mcpConfigPath(target: McpTarget, profile = 'desktop'): string {
  switch (target) {
    case 'claude': return join(homedir(), '.claude.json');
    case 'dsh': return join(homedir(), '.dsh', 'profiles', profile, 'cordis.patch.yml');
    case 'opencode': return join(homedir(), '.config', 'opencode', 'opencode.json');
  }
}

export function isMcpInstalled(target: McpTarget, profile = 'desktop'): boolean {
  const file = mcpConfigPath(target, profile);
  if (!existsSync(file)) return false;
  try {
    const text = readFileSync(file, 'utf8');
    if (target === 'dsh') return text.includes(BEGIN_MARK) || text.includes('serverName: agenthub');
    const json = JSON.parse(text) as Record<string, unknown>;
    if (target === 'claude') {
      const servers = (json.mcpServers ?? {}) as Record<string, unknown>;
      return Boolean(servers.agenthub);
    }
    const mcp = (json.mcp ?? {}) as Record<string, unknown>;
    return Boolean(mcp.agenthub);
  } catch {
    return false;
  }
}

export function buildMcpSnippet(target: McpTarget, port: number): string {
  const shim = shimPath();
  const url = 'http://127.0.0.1:' + port;
  const token = '<由 agent-hub install 写入，不在此展示>';
  if (target === 'claude') {
    return JSON.stringify({
      mcpServers: {
        agenthub: {
          type: 'stdio',
          command: process.execPath,
          args: [shim],
          env: { AGENT_HUB_URL: url, AGENT_HUB_TOKEN: token },
        },
      },
    }, null, 2);
  }
  if (target === 'opencode') {
    return JSON.stringify({
      mcp: {
        agenthub: {
          type: 'local',
          enabled: true,
          command: [process.execPath, shim],
          environment: { AGENT_HUB_URL: url, AGENT_HUB_TOKEN: token },
        },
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

/** port 必传：片段里的 AGENT_HUB_URL 必须指向真实监听端口，不能默认 7676。 */
export function mcpInfoForAgent(agent: { runtime: string }, port: number): McpInfo | null {
  const target = mcpTargetForRuntime(agent.runtime);
  if (!target) return null;
  return {
    target,
    configFile: mcpConfigPath(target),
    installed: isMcpInstalled(target),
    shim: shimPath(),
    snippet: buildMcpSnippet(target, port),
    tokenNote: '实际 token 由 agent-hub install 写入目标配置；控制台不读取也不展示 token。',
  };
}
