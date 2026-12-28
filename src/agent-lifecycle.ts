/**
 * 统一的 Agent 生命周期服务：HTTP API 与 CLI 共用同一套注册/注销逻辑。
 *
 * 职责：
 * 1. 精确按 id 判重（不借 resolveAgent 误匹配 runtime/displayName）
 * 2. 统一推导 wake / wakeMode / dispatchable（显式 > 已信任插件 > 内置默认）
 * 3. 落盘 hub.json 并同步外部运行时的 MCP 接入（F26/F27/F28），
 *    遇到同 Hub 旧 token 残留时自动刷新而非静默复用，避免 401
 * 4. 通过 EventSink 发出 agent.registered / agent.removed 审计与 SSE 事件（不含任何凭证）
 */
import type { Agent, HubConfig, Runtime } from './types.js';
import { defaultWakeSpec, makeAgent, saveConfig } from './config.js';
import { canonicalRuntime, resolveBundledDesktopCli } from './desktop-runtime.js';
import { pluginWakeFor } from './plugins.js';
import { HubError, type EventSink } from './router.js';
import {
  isMcpInstalled,
  listOtherManagedMcpKeys,
  mcpEntryMatchesToken,
  mcpEntryUrlConflict,
  mcpTargetForRuntime,
} from './mcp-info.js';
import { agentMcpKey, installMcp, uninstallMcp } from './installers.js';

export interface RegisterAgentInput {
  id: string;
  runtime?: Runtime | string;
  displayName?: string;
  cwd?: string;
  skills?: string[];
  capabilities?: Agent['capabilities'];
  wakeMode?: Agent['wakeMode'] | string;
  wake?: Agent['wake'];
  role?: string;
  dispatchable?: boolean;
  token?: string;
}

export interface McpSyncResult {
  installed: boolean;
  refreshed?: boolean;
  reused?: boolean;
  target?: string;
  file?: string;
  key?: string;
  backup?: string;
  preview?: string;
  reason?: string;
  warning?: string;
  error?: string;
}

export interface McpRemoveResult {
  removed: boolean;
  target?: string;
  file?: string;
  error?: string;
}

export interface RegisterAgentOptions {
  /** 是否自动同步 MCP 配置（默认 true；CLI 可通过 --no-mcp 关闭）。 */
  installMcp?: boolean;
  /** 审计与 SSE 事件广播器（可选）。 */
  emit?: EventSink;
  /** 配置落盘后的内存同步回调（如 router.setConfig）。 */
  onConfigUpdated?: (cfg: HubConfig) => void;
}

export interface UnregisterAgentOptions {
  /** 是否同步卸载该 Agent 的 MCP 接入（默认 true；CLI 可通过 --no-mcp 关闭）。 */
  uninstallMcp?: boolean;
  emit?: EventSink;
  onConfigUpdated?: (cfg: HubConfig) => void;
}

export interface RegisterAgentResult {
  agent: Agent;
  mcp: McpSyncResult;
}

export interface UnregisterAgentResult {
  removed: Agent;
  mcp: McpRemoveResult;
}

function normalizeRole(role: string | undefined): Agent['role'] {
  if (role === 'quorum' || role === 'steward') return 'quorum';
  if (role === 'human') return 'human';
  return 'member';
}

function normalizeDispatchable(hasWakableCommand: boolean, value: boolean | undefined): boolean | undefined {
  if (!hasWakableCommand) return false;
  return typeof value === 'boolean' ? value : undefined;
}

/** 尽力卸载某 Agent 的 MCP 接入（不抛错），供注销与恢复出厂共用。 */
export function uninstallAgentMcp(agent: Pick<Agent, 'id' | 'runtime'>): McpRemoveResult {
  const target = mcpTargetForRuntime(agent.runtime);
  if (!target || target === 'pi') return { removed: false };
  try {
    const r = uninstallMcp(target, undefined, undefined, agent.id);
    return { removed: r.changed, target, file: r.file };
  } catch (err) {
    return { removed: false, target, error: String((err as Error) && (err as Error).message || err) };
  }
}

/**
 * 为已注册 Agent 同步 MCP 接入（F26/F27）。
 * - 跨 Hub 占用同一 key：拒绝覆盖并报错
 * - 同 Hub 同 key 且 token 一致：复用现有接入
 * - 同 Hub 同 key 但 token 已过期/不一致（例如删后重加或重建 hub.json）：刷新写入新 token，避免静默 401
 * - 同运行时全局配置里已有其他 Quorum MCP 入口：保留 F27 共存并附带明确 warning
 */
export function syncAgentMcp(agent: Agent, port: number): McpSyncResult {
  const target = mcpTargetForRuntime(agent.runtime);
  if (!target) {
    return { installed: false, reason: 'runtime 无需 MCP 接入' };
  }
  if (target === 'pi') {
    return {
      installed: false,
      target: 'pi',
      reason: 'Pi 运行时在委派回合动态注入 MCP 扩展与短时会话令牌，无需写入静态配置',
    };
  }
  try {
    const hubUrl = 'http://127.0.0.1:' + port;
    const otherKeys = listOtherManagedMcpKeys(target, 'desktop', agent.id);
    const warning = otherKeys.length > 0
      ? '该运行时全局配置已有其他 Quorum MCP 入口（' + otherKeys.join('、') + '）；交互会话将同时挂载多个入口'
      : undefined;
    // 同一个 key 可能属于另一个 Hub home（含 codex 的 <key>-direct 段）：地址不一致时拒绝覆盖。
    const conflict = mcpEntryUrlConflict(target, 'desktop', agent.id, hubUrl);
    if (conflict) {
      return {
        installed: false,
        reused: false,
        target,
        error: 'MCP 键 ' + agentMcpKey(agent.id) + ' 已被另一个 Hub 占用（现有地址 ' + conflict + '）。请先在目标配置里清理该条目再重试。',
        ...(warning ? { warning } : {}),
      };
    }
    const already = isMcpInstalled(target, 'desktop', agent.id);
    if (already) {
      // token 已匹配时复用不重写；若 token 不匹配（旧残留凭证），自动刷新以免静默 401。
      if (mcpEntryMatchesToken(target, 'desktop', agent.id, agent.token)) {
        return {
          installed: false,
          reused: true,
          target,
          reason: '该运行时已装 MCP，复用现有接入（不覆盖）',
          ...(warning ? { warning } : {}),
        };
      }
      const refreshed = installMcp({ target, agent, hubUrl });
      return {
        installed: true,
        refreshed: true,
        target,
        file: refreshed.file,
        key: refreshed.key || (refreshed.keys && refreshed.keys[0]) || agentMcpKey(agent.id),
        backup: refreshed.backup,
        preview: refreshed.preview,
        ...(warning ? { warning } : {}),
      };
    }
    const r = installMcp({ target, agent, hubUrl });
    return {
      installed: r.changed,
      target,
      file: r.file,
      key: r.key || (r.keys && r.keys[0]) || agentMcpKey(agent.id),
      backup: r.backup,
      preview: r.preview,
      ...(warning ? { warning } : {}),
    };
  } catch (err) {
    return {
      installed: false,
      target,
      error: String((err as Error) && (err as Error).message || err),
    };
  }
}

export function registerAgent(
  cfg: HubConfig,
  input: RegisterAgentInput,
  opts: RegisterAgentOptions = {},
): RegisterAgentResult {
  const id = String(input.id ?? '').trim();
  if (!/^[a-zA-Z0-9._-]+$/.test(id)) {
    throw new HubError('id 只能包含字母数字 . _ -', 'invalid_id', 400);
  }
  // 精确按 id 判重：不能用 resolveAgent（它会按 runtime / displayName 模糊命中，误拒合法 id）。
  if (cfg.agents.some((existing) => existing.id === id)) {
    throw new HubError('Agent 已存在: ' + id, 'agent_exists', 409);
  }

  const runtime = String(input.runtime ?? 'generic') as Runtime;
  // 显式 wake > 已信任插件模板 > 内置 runtime 默认模板；
  // 没有可执行 wake.command 的一律归正为 manual + 不可派发，避免注册出「@它必失败」的成员。
  const defaultRuntime = canonicalRuntime(runtime);
  const bundledDshCLI = defaultRuntime === 'dsh' && Boolean(resolveBundledDesktopCli(runtime) || resolveBundledDesktopCli(id));
  const wakeCfg = input.wake
    ?? pluginWakeFor(cfg.home, runtime)
    ?? defaultWakeSpec((bundledDshCLI || !/(?:^|-)desktop$/i.test(runtime) ? defaultRuntime : runtime) as Runtime);
  const hasWakableCommand = Boolean(String(wakeCfg?.command ?? '').trim());
  const requestedManual = input.wakeMode === 'manual';
  const wakeMode: Agent['wakeMode'] = requestedManual || !hasWakableCommand ? 'manual' : 'consult';
  const role: Agent['role'] = normalizeRole(input.role);

  const agent = makeAgent({
    id,
    runtime,
    displayName: input.displayName ? String(input.displayName) : undefined,
    cwd: input.cwd ? String(input.cwd) : undefined,
    skills: Array.isArray(input.skills) ? input.skills : undefined,
    capabilities: input.capabilities,
    wakeMode,
    wake: wakeCfg,
    role,
    dispatchable: normalizeDispatchable(hasWakableCommand, input.dispatchable),
    token: input.token ? String(input.token) : undefined,
  });

  cfg.agents.push(agent);
  try {
    saveConfig(cfg);
  } catch (err) {
    // 落盘失败时回滚内存，避免 /v1/agents 报告一个并未写入 hub.json 的 Agent。
    cfg.agents.pop();
    throw err;
  }
  opts.onConfigUpdated?.(cfg);

  const mcp: McpSyncResult = opts.installMcp === false
    ? { installed: false, reason: '已按请求跳过 MCP 安装' }
    : syncAgentMcp(agent, cfg.port);

  // 审计与 SSE 广播：严禁包含 token 或未脱敏配置内容。
  opts.emit?.('agent.registered', null, agent.id, {
    id: agent.id,
    runtime: agent.runtime,
    displayName: agent.displayName,
    wakeMode: agent.wakeMode,
    role: agent.role,
    dispatchable: agent.dispatchable,
    mcp: {
      ...(mcp.target ? { target: mcp.target } : {}),
      installed: mcp.installed,
      ...(mcp.refreshed ? { refreshed: true } : {}),
      ...(mcp.reused ? { reused: true } : {}),
      ...(mcp.warning ? { warning: mcp.warning } : {}),
      ...(mcp.error ? { error: mcp.error } : {}),
    },
  });

  return { agent, mcp };
}

export function unregisterAgent(
  cfg: HubConfig,
  id: string,
  opts: UnregisterAgentOptions = {},
): UnregisterAgentResult {
  id = String(id).trim();
  const idx = cfg.agents.findIndex((a) => a.id === id);
  if (idx < 0) {
    throw new HubError('Agent 不存在: ' + id, 'agent_not_found', 404);
  }
  const removed = cfg.agents[idx];
  cfg.agents.splice(idx, 1);
  try {
    saveConfig(cfg);
  } catch (err) {
    cfg.agents.splice(idx, 0, removed);
    throw err;
  }
  opts.onConfigUpdated?.(cfg);

  // F28: 删除 Agent 时一并摘掉它的 MCP 接入，避免客户端配置残留孤儿键。
  let mcp: McpRemoveResult = { removed: false };
  if (opts.uninstallMcp !== false) {
    mcp = uninstallAgentMcp(removed);
  }

  opts.emit?.('agent.removed', null, removed.id, {
    id: removed.id,
    runtime: removed.runtime,
    displayName: removed.displayName,
    mcp: {
      ...(mcp.target ? { target: mcp.target } : {}),
      removed: mcp.removed,
      ...(mcp.error ? { error: mcp.error } : {}),
    },
  });

  return { removed, mcp };
}
