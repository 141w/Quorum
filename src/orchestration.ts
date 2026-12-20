/**
 * 编排服务（NEXT_PLAN Phase 4/5，吸收 T3 Code Orchestrator 工具面）。
 *
 * 与 Router.ask 的分工：ask_agent 保留「一次性只读问答」语义；
 * 本服务提供 delegate_task（角色 / 隔离 / 幂等 / 结构化输出）、
 * thread_send 四态续接、task_status/task_cancel、pending_request 反向提问、
 * thread_read 分页。进程管理与存储复用 Waker / Store，不重复造轮子。
 */
import { join } from 'node:path';
import type { Agent, Delegation, DelegationIsolation, DelegationRole, HostSpec, HubConfig, Message, SendMode, Thread } from './types.js';
import { isRemote, resolveHost } from './host-router.js';
import { isQuorumRole } from './types.js';
import type { Store } from './store.js';
import type { Waker } from './waker.js';
import { HubError, type EventSink, type Router } from './router.js';
import { resolveAgent, resolveCapabilities } from './config.js';
import { wakeDisablesTools } from './prompt.js';
import { renderDelegatePrompt } from './prompt.js';
import { collectWorktreeDiff, createWorktree, removeWorktree } from './worktree.js';
import { buildHandoff, type HandoffPacket } from './handoff.js';
import { clamp, estimateTokens, nowIso, shortId } from './util.js';
import { issueSession, revokeSession, type Cap } from './session.js';
import { ensurePiMcpExtension } from './pi-mcp-extension.js';
import { decisionCommandId, delegateCreatedEvent, delegateStatusEvent } from './event-kernel.js';
import { createApproval as issueApproval, peekApproval, redeemApproval as redeemApprovalToken, revokeApprovals } from './approvals.js';

export interface OrchestratorDeps {
  home: string;
  getConfig: () => HubConfig;
  store: Store;
  router: Router;
  waker: Waker;
  emit: EventSink;
  /** 决策事件内核（可选）：有则把委派决策写成可重放事件。 */
  decisionSink?: import('./event-sink.js').EventSink;
  /** 持久会话守护（可选）：用于 Hub 重启后重连未完成回合。 */
  sessions?: import('./session-daemon.js').SessionDaemon;
}

export interface DelegateInput {
  to: string;
  task: string;
  role?: DelegationRole;
  isolation?: DelegationIsolation;
  outputSchema?: Record<string, unknown>;
  /** 幂等键：同一 (fromAgent, clientRequestId) 只建一单，重试返回原收据 */
  clientRequestId?: string;
  /** wait=阻塞到完成或超时（超时不杀任务）；async=立即返回 */
  mode?: 'wait' | 'async';
  timeoutS?: number;
  /** 委派链上的父线程（子线程回指） */
  parentThreadId?: string;
  /** 执行宿主 id（缺省 local）；远端宿主时子任务在 ssh 主机上跑 */
  host?: string;
}

export interface DelegateResult {
  taskId: string;
  childThreadId: string;
  status: string;
  sessionId: string | null;
  answer: string | null;
  /** true = 幂等重放，返回的是原有任务单 */
  receipt?: boolean;
  hasPendingQuestion?: boolean;
  /** wait 模式超时：任务仍在跑，等待 Hub 唤醒（禁止轮询契约） */
  waitTimedOut?: boolean;
  next?: string;
  /** 执行宿主 id（缺省 local） */
  host?: string;
  worktree?: { path: string; diffStat: string; files: string[] } | null;
}

export interface SendResult {
  status: string;
  steered: boolean;
  fellBack?: string;
  reason?: string;
  killed?: number;
}

export interface TaskStatus {
  taskId: string;
  status: string;
  childThreadId: string;
  answer: string | null;
  hasPendingQuestion: boolean;
  pendingQuestion: { question: string; options?: string[]; context?: string } | null;
  output: unknown | null;
  outputError: string | null;
  worktree: { path: string } | null;
  sessionId: string | null;
  /** 执行宿主 id（缺省 local） */
  host?: string;
  graph?: { parent: string | null; children: string[] };
  next?: string;
}

const ROLES: DelegationRole[] = ['implementation', 'research', 'review', 'design', 'test', 'general'];
const ISOLATIONS: DelegationIsolation[] = ['shared', 'worktree'];

/** 子任务阻塞提问上浮标记（提示词契约，见 renderDelegatePrompt）。 */
const QUESTION_RE = /\[\[QUESTION\]\]\s*([\s\S]*?)\s*\[\[\/QUESTION\]\]/;

/** Pi 回合签发绑定 (agentId, childThreadId, caps) 的短时凭证，回合结束立即吊销。 */
function issuePiTurnCredential(home: string, agent: Agent, childThreadId: string, timeoutS: number): string {
  const caps: Cap[] = agent.role === 'quorum' ? ['read'] : ['read', 'orchestrate', 'submit'];
  // TTL 必须盖住整个回合：写死 180s 会让长耗时 delegate/thread_wait 在中途 401。
  const ttlS = Math.min(3600, Math.max(180, Math.round(timeoutS) + 60));
  return issueSession(home, { sub: agent.id, thread: childThreadId, capabilities: caps, ttlS }).token;
}

/** Pi 里与「允许工具」冲突的开关；注入扩展前必须剔除。 */
const NO_TOOL_ARGS = new Set(['--no-tools', '-nt', '--no-mcp', '--no-extensions']);

interface TurnOpts {
  taskId: string | null;
  childThreadId: string;
  target: Agent;
  prompt: string;
  timeoutS: number;
  worktreePath: string | null;
  /** 委派角色；仅 implementation/test + worktree 时才放开 claude 写权限。 */
  role?: DelegationRole;
  outputSchema?: Record<string, unknown>;
  /** 该轮由 pending_request 代答触发（落库时标注来源） */
  respondedBy?: string;
  /** 启动时的线程世代；finishTurn 发现世代已变（被 restart）则让位 */
  generation?: number;
  /** 该回合签名给 Pi 扩展的临时 session token（只经 spawn env 传递） */
  tempToken?: string;
  /** 执行宿主（缺省本机）；远端时 Waker 用 ssh 包装命令 */
  host?: HostSpec;
}

export class Orchestrator {
  /** 每个子线程一条待发队列（thread_send queue / steer 回落） */
  private queues = new Map<string, string[]>();
  /** 正在跑的子线程（线程级，比 Agent 级并发更精确） */
  private activeThreads = new Set<string>();
  private draining = new Set<string>();
  /** 线程世代：restart 时 +1，旧回合的迟到收尾据此让位 */
  private generations = new Map<string, number>();
  private delegateWindow = new Map<string, number[]>();

  constructor(private readonly deps: OrchestratorDeps) {}

  // ---------------------------------------------------------------- delegate_task

  async delegate(fromAgent: Agent, input: DelegateInput): Promise<DelegateResult> {
    const cfg = this.deps.getConfig();
    const task = (input.task ?? '').trim();
    if (!task) throw new HubError('task 不能为空', 'empty_task', 400);
    const to = (input.to ?? '').trim();
    if (!to) throw new HubError('缺少 to（目标 Agent）', 'missing_to', 400);
    const role: DelegationRole = input.role && ROLES.includes(input.role) ? input.role : 'general';
    const isolation: DelegationIsolation = input.isolation && ISOLATIONS.includes(input.isolation) ? input.isolation : 'shared';
    const clientRequestId = input.clientRequestId?.trim() || null;

    // 幂等：同一发起方 + 同一 clientRequestId 直接返回原单收据，绝不重复建线程
    if (clientRequestId) {
      const existing = this.deps.store.getDelegationByRequestId(fromAgent.id, clientRequestId);
      if (existing) {
        const last = this.lastAnswer(existing.childThreadId);
        return {
          taskId: existing.id, childThreadId: existing.childThreadId, status: existing.status,
          sessionId: existing.sessionId, answer: last, receipt: true,
        };
      }
    }

    const target = resolveAgent(cfg, to);
    if (!target) throw new HubError('找不到目标 Agent: ' + to + '（可用 id / 运行时 / 显示名）', 'agent_not_found', 404);
    if (target.id === fromAgent.id) throw new HubError('不能委派给自己', 'self_delegate', 400);
    if (isQuorumRole(target.role)) throw new HubError('群主 Quorum 不接受委派；请在群聊里 @Quorum', 'quorum_not_delegatee', 400);
    if (target.wakeMode === 'manual') throw new HubError('manual 模式的 Agent 不会自动执行，不能作为委派目标', 'manual_not_delegatee', 400);

    const win = (this.delegateWindow.get(fromAgent.id) ?? []).filter((t) => Date.now() - t < 60_000);
    if (win.length >= cfg.limits.ratePerMin) {
      throw new HubError('触发委派频率限制（' + cfg.limits.ratePerMin + ' 次/分钟）', 'rate_limit', 429);
    }
    win.push(Date.now());
    this.delegateWindow.set(fromAgent.id, win);

    const estIn = estimateTokens(task + JSON.stringify(input.outputSchema ?? null));
    const used = this.deps.store.listDelegations(500)
      .filter((x) => x.fromAgent === fromAgent.id)
      .reduce((sum, x) => sum + (x.tokensUsed ?? 0), 0);
    if (used + estIn > cfg.limits.budgetTokens) {
      throw new HubError('委派 token 预算超限（>' + cfg.limits.budgetTokens + '）', 'delegate_budget_limit', 429);
    }

    // 能力门禁（借鉴 T3 Code ProviderCapabilities）：worktree 隔离必须目标声明支持
    if (isolation === 'worktree' && !resolveCapabilities(target).worktree) {
      throw new HubError('目标 Agent ' + target.id + ' 不支持 worktree 隔离（capabilities.worktree=false）', 'capability_unsupported', 400);
    }

    // 权限天花板：发起方自身只读（wake 禁工具）时，写角色必须有 worktree 物理隔离
    if (wakeDisablesTools(fromAgent) && (role === 'implementation' || role === 'test') && isolation !== 'worktree') {
      throw new HubError(
        '权限天花板：发起方 ' + fromAgent.id + ' 是只读运行时，角色 ' + role + ' 需要 isolation:"worktree" 隔离后才允许写操作',
        'privilege_ceiling', 403,
      );
    }

    // 执行宿主：显式 host 优先，否则回落本机。未知 id 明确报错，不静默降级到本机。
    const host = resolveHost(cfg.hosts ?? [], input.host);
    if (!host) {
      throw new HubError('未知执行宿主: ' + input.host + '（在 hub.json 的 hosts 里声明）', 'host_not_found', 400);
    }
    // 远端宿主不支持 pi（MCP 扩展/回调都在 Hub 本机）；必须在建 worktree 之前拒绝，
    // 否则留下孤儿远端 worktree + failed 任务无人清理。
    if (isRemote(host) && target.runtime === 'pi') {
      throw new HubError('远端宿主暂不支持 pi 运行时（MCP 扩展与回调地址都在 Hub 本机）', 'host_runtime_unsupported', 400);
    }

    const active = this.deps.waker.activeCount(target.id);
    if (active >= cfg.limits.maxConcurrentPerAgent) {
      throw new HubError('Agent ' + target.id + ' 正在会诊中（并发上限 ' + cfg.limits.maxConcurrentPerAgent + '）', 'agent_busy', 429);
    }

    const taskId = shortId('task');
    const childThreadId = shortId('thr');
    const now = nowIso();

    let worktreePath: string | null = null;
    let worktreeBase: string | null = null;
    if (isolation === 'worktree') {
      // 远端宿主：base 目录优先用 host.cwd（远端仓库根），否则用显式配置的 target.cwd；
      // 不能用本机 process.cwd() 兜底（那是 Hub 本机路径，远端 git 会 cd 失败）。
      let baseDir: string;
      if (isRemote(host)) {
        // 远端只能用 host.cwd：target.cwd 是 Hub 本机路径（makeAgent 恒填 process.cwd()），
        // 用它会 cd 到远端同名路径或报看不懂的错误。
        baseDir = (host as HostSpec).cwd || '';
        if (!baseDir) throw new HubError('远端宿主 ' + (host as HostSpec).id + ' 未配置 cwd，无法在其上切 worktree', 'host_no_cwd', 400);
      } else {
        baseDir = target.cwd || process.cwd();
      }
      const wt = createWorktree(baseDir, taskId, host);
      if (!wt.ok) throw new HubError(wt.error, 'worktree_failed', 400);
      worktreePath = wt.info.path;
      worktreeBase = baseDir;
    }

    this.deps.store.insertThread({
      id: childThreadId, fromAgent: fromAgent.id, toAgent: target.id,
      title: task.slice(0, 60), status: 'submitted', hop: 1, tokensUsed: 0, resolution: '',
      createdAt: now, updatedAt: now, parentThreadId: input.parentThreadId ?? undefined,
    });
    this.deps.store.insertDelegation({
      id: taskId, threadId: taskId, childThreadId, parentThreadId: input.parentThreadId ?? null,
      fromAgent: fromAgent.id, toAgent: target.id, role, isolation, status: 'queued',
      clientRequestId, sessionId: null, outputJson: null, outputError: null,
      worktreePath, pendingQuestionJson: null, createdAt: now, updatedAt: now,
      outputSchemaJson: input.outputSchema ? JSON.stringify(input.outputSchema) : null,
      host: host.id,
      worktreeBase,
    } as Delegation);
    // 决策事件：投影行已写入，事件同时落日志，便于重放与审计（失败不阻塞主流程）。
    try {
      this.deps.decisionSink?.commit(
        { commandId: decisionCommandId('delegate_task', taskId, clientRequestId), kind: 'delegate_task', aggregateId: taskId, payload: {} },
        [delegateCreatedEvent(this.deps.store.getDelegation(taskId) as Delegation)],
        // 崩溃恢复意图：若回合在真正跑起来前 Hub 就死了，effect worker 会补跑一次。
        { effects: [{ kind: 'wake.run', payload: { taskId } }] },
      );
    } catch { /* 事件日志失败不改变委派结果 */ }
    this.deps.emit('task.created', childThreadId, fromAgent.id, { taskId, to: target.id, role, isolation, host: host.id });

    const msg: Message = {
      id: shortId('msg'), threadId: childThreadId, from: fromAgent.id, to: [target.id],
      type: 'question', text: task, context: null, hop: 1, status: 'pending', createdAt: nowIso(),
    };
    this.deps.store.insertMessage(msg);
    this.deps.store.updateThread(childThreadId, { status: 'working' });
    this.deps.store.updateDelegation(taskId, { status: 'running', updatedAt: nowIso() });
    // 回合已真正起跑：清掉崩溃恢复意图，避免重启后重复补跑同一任务。
    try { this.deps.decisionSink?.completeWakeEffectForTask(taskId); } catch { /* 事件日志问题不影响回合 */ }
    this.deps.emit('consult.started', childThreadId, target.id, { taskId, agent: target.id, runtime: target.runtime });

    const timeoutS = Math.min(Math.max(1, input.timeoutS ?? cfg.limits.consultTimeoutS), 600);
    const prompt = renderDelegatePrompt({
      from: fromAgent, target, task, role, childThreadId,
      worktreePath: worktreePath ?? undefined, outputSchema: input.outputSchema,
    });
    const runPromise = this.runTurn({ taskId, childThreadId, target, prompt, timeoutS, worktreePath, role, outputSchema: input.outputSchema, generation: this.generations.get(childThreadId) ?? 0, host });

    if (input.mode === 'async') {
      void runPromise.catch(() => { /* 收尾路径已落库与事件 */ });
      return { taskId, childThreadId, status: 'running', sessionId: null, answer: null, host: host.id };
    }

    // wait 模式：超时不杀任务（响应式唤醒契约），交给 task_status / 事件通知
    const settled = await Promise.race([
      runPromise.then((r) => ({ done: true as const, r })),
      new Promise<null>((resolve) => { setTimeout(() => resolve(null), timeoutS * 1000).unref?.(); }),
    ]);
    if (!settled) {
      const d = this.deps.store.getDelegation(taskId);
      return {
        taskId, childThreadId, status: d?.status ?? 'running', sessionId: d?.sessionId ?? null,
        answer: this.lastAnswer(childThreadId), waitTimedOut: true, next: 'wait_for_wakeup',
      };
    }
    return settled.r;
  }

  // ---------------------------------------------------------------- 任务查询 / 取消

  taskStatus(taskId: string, callerId?: string): TaskStatus | null {
    const d = this.deps.store.getDelegation(taskId);
    if (!d) return null;
    if (callerId && d.fromAgent !== callerId && d.toAgent !== callerId) return null;
    const thread = this.deps.store.getThread(d.childThreadId);
    const running = this.activeThreads.has(d.childThreadId);
    const allDelegations = this.deps.store.listDelegations();
    const parentByThread = new Map(allDelegations.map((x) => [x.childThreadId, x]));
    return {
      taskId: d.id,
      status: running ? 'running' : d.status,
      childThreadId: d.childThreadId,
      answer: this.lastAnswer(d.childThreadId),
      hasPendingQuestion: !!d.pendingQuestionJson,
      pendingQuestion: d.pendingQuestionJson ? (safeParse(d.pendingQuestionJson) as TaskStatus['pendingQuestion']) : null,
      output: d.outputJson ? safeParse(d.outputJson) : null,
      outputError: d.outputError,
      worktree: d.worktreePath ? { path: d.worktreePath } : null,
      sessionId: d.sessionId ?? thread?.sessionId ?? null,
      host: d.host ?? 'local',
      graph: {
        parent: d.parentThreadId ? (parentByThread.get(d.parentThreadId)?.id ?? null) : null,
        children: allDelegations
          .filter((x) => x.parentThreadId === d.childThreadId && (!callerId || x.fromAgent === callerId || x.toAgent === callerId))
          .map((x) => x.id),
      },
      ...(running ? { next: 'wait_for_wakeup' } : {}),
    };
  }

  /** 任务执行图：从已有 Delegation.parentThreadId 派生父子边（不新增 schema）。callerId 用于可见范围过滤。 */
  taskGraph(callerId?: string, rootTaskId?: string): { tasks: Array<Record<string, unknown>>; edges: Array<{ from: string; to: string; type: string }> } {
    const full = this.deps.store.listDelegations();
    const all = full.filter((d) => !callerId || d.fromAgent === callerId || d.toAgent === callerId);
    const root = rootTaskId ? all.find((d) => d.id === rootTaskId) : undefined;
    if (rootTaskId && !root) return { tasks: [], edges: [] };
    const byChildThread = new Map(full.map((d) => [d.childThreadId, d]));
    const inScope = (d: Delegation): boolean => {
      if (!root) return true;
      let childThreadId = d.childThreadId;
      const seen = new Set<string>();
      while (childThreadId && !seen.has(childThreadId)) {
        seen.add(childThreadId);
        const cur = byChildThread.get(childThreadId);
        if (!cur || !cur.parentThreadId) break;
        if (cur.parentThreadId === root.childThreadId) return true;
        childThreadId = cur.parentThreadId;
      }
      return d.id === root.id;
    };
    const scoped = all.filter(inScope);
    const scopedIds = new Set(scoped.map((d) => d.id));
    const tasks = scoped.map((d) => ({
      taskId: d.id, childThreadId: d.childThreadId,
      parent: d.parentThreadId ? (byChildThread.get(d.parentThreadId)?.id ?? null) : null,
      from: d.fromAgent, to: d.toAgent, role: d.role, status: d.status, isolation: d.isolation,
      createdAt: d.createdAt, updatedAt: d.updatedAt,
    }));
    const edges: Array<{ from: string; to: string; type: string }> = [];
    for (const d of scoped) {
      if (!d.parentThreadId) continue;
      const parent = byChildThread.get(d.parentThreadId);
      if (parent && scopedIds.has(parent.id) && scopedIds.has(d.id)) {
        edges.push({ from: parent.id, to: d.id, type: 'delegated' });
      }
    }
    return { tasks, edges };
  }

  /**
   * 恢复出厂前调用：杀掉所有运行中的实例，清空队列，并让在跑的回合世代过期，
   * 避免它们在数据清空后又把答案/状态写回来。
   */
  abortAll(): { killed: number; threads: number; queues: number } {
    const killed = this.deps.waker.stopAll();
    const queues = this.queues.size;
    const threads = this.activeThreads.size;
    for (const id of this.activeThreads) {
      this.generations.set(id, (this.generations.get(id) ?? 0) + 1);
    }
    this.queues.clear();
    this.draining.clear();
    this.activeThreads.clear();
    return { killed, threads, queues };
  }

  /** 取消任务：杀进程、清队列、回收 worktree。线程置 canceled。 */
  taskCancel(taskId: string): { ok: boolean; killed: number; worktreeRemoved: boolean } {
    const d = this.deps.store.getDelegation(taskId);
    if (!d) throw new HubError('任务不存在: ' + taskId, 'task_not_found', 404);
    const killed = this.deps.waker.stopThread(d.childThreadId);
    this.activeThreads.delete(d.childThreadId);
    this.queues.delete(d.childThreadId);
    this.draining.delete(d.childThreadId);
    this.deps.store.updateDelegation(taskId, { status: 'canceled', updatedAt: nowIso() });
    revokeApprovals(this.deps.store, taskId);
    const thread = this.deps.store.getThread(d.childThreadId);
    if (thread && (thread.status === 'working' || thread.status === 'submitted')) {
      this.deps.store.updateThread(d.childThreadId, { status: 'canceled', resolution: 'task_canceled', updatedAt: nowIso() });
    }
    let worktreeRemoved = false;
    if (d.worktreePath) {
      const cfg = this.deps.getConfig();
      const cancelHost = resolveHost(cfg.hosts ?? [], d.host ?? undefined);
      // 宿主已从配置删除时，绝不能回落到本机 git 去删远端路径（必然失败并泄漏远端 worktree）。
      if (d.host && d.host !== 'local' && !cancelHost) {
        this.deps.emit('task.canceled', d.childThreadId, d.fromAgent, { taskId, killed, worktreeRemoved: false, worktreeError: '执行宿主 ' + d.host + ' 已不存在，未回收远端 worktree' });
        return { ok: true, killed, worktreeRemoved: false };
      }
      // 优先用创建时持久化的 base（host.cwd/agent.cwd 之后可能被改或 Agent 被删）；
      // 没有历史记录时才回退当前配置。
      let baseDir: string;
      if (d.worktreeBase) baseDir = d.worktreeBase;
      else if (isRemote(cancelHost)) baseDir = (cancelHost as HostSpec).cwd || '';
      else baseDir = resolveAgent(cfg, d.toAgent)?.cwd ?? process.cwd();
      if (!baseDir) {
        this.deps.emit('task.canceled', d.childThreadId, d.fromAgent, { taskId, killed, worktreeRemoved: false, worktreeError: '执行宿主 ' + (d.host ?? 'local') + ' 未配置 cwd，未回收 worktree ' + d.worktreePath });
        return { ok: true, killed, worktreeRemoved: false };
      }
      const rm = removeWorktree(baseDir, d.worktreePath, cancelHost ?? undefined);
      worktreeRemoved = rm.ok;
      if (!rm.ok && rm.error) {
        this.deps.emit('task.canceled', d.childThreadId, d.fromAgent, { taskId, killed, worktreeRemoved: false, worktreeError: rm.error });
        return { ok: true, killed, worktreeRemoved: false };
      }
    }
    this.deps.emit('task.canceled', d.childThreadId, d.fromAgent, { taskId, killed });
    return { ok: true, killed, worktreeRemoved };
  }

  // ---------------------------------------------------------------- thread_send 四态

  async threadSend(threadId: string, message: string, sendMode: SendMode = 'auto', fromAgentId = 'human'): Promise<SendResult> {
    const cfg = this.deps.getConfig();
    const thread = this.deps.store.getThread(threadId);
    if (!thread) throw new HubError('线程不存在: ' + threadId, 'thread_not_found', 404);
    if (thread.status === 'canceled' || thread.status === 'failed') {
      throw new HubError('线程已结束（' + thread.status + '），不能续接: ' + threadId, 'thread_closed', 400);
    }
    const target = resolveAgent(cfg, thread.toAgent);
    if (!target) throw new HubError('线程目标 Agent 已不存在: ' + thread.toAgent, 'agent_not_found', 404);
    const body = (message ?? '').trim();
    if (!body) throw new HubError('message 不能为空', 'empty_message', 400);

    if (sendMode === 'steer') {
      const r = this.deps.waker.steer(threadId, body);
      if (r.ok) {
        this.deps.store.insertMessage({
          id: shortId('msg'), threadId, from: fromAgentId, to: [thread.toAgent],
          type: 'question', text: body, context: null, hop: thread.hop, status: 'delivered', createdAt: nowIso(),
        });
        this.deps.emit('thread.steered', threadId, fromAgentId, { to: thread.toAgent });
        return { status: 'steered', steered: true };
      }
      // 运行时不支持中途插话：按契约回落 queue，并如实告知。
      // 线程本来就没在跑时，入队后同样没有 runTurn.finally 会来排水，必须显式补一次。
      this.enqueue(threadId, body, fromAgentId);
      if (!this.activeThreads.has(threadId)) void this.drainQueue(threadId);
      return { status: 'queued', steered: false, fellBack: 'queue', reason: r.reason };
    }

    if (sendMode === 'restart') {
      this.generations.set(threadId, (this.generations.get(threadId) ?? 0) + 1);
      const killed = this.deps.waker.stopThread(threadId);
      this.queues.delete(threadId);
      this.deps.store.updateThread(threadId, { status: 'working', updatedAt: nowIso() });
      void this.startTurn(thread, target, body, fromAgentId, { force: true }).catch((e) => { this.markTurnError(thread.id, e); });
      return { status: 'restarted', steered: false, killed };
    }

    const running = this.activeThreads.has(threadId);
    if (sendMode === 'queue' || (sendMode === 'auto' && running)) {
      this.enqueue(threadId, body, fromAgentId);
      // 回合已经结束（没有在跑的 runTurn）时，入队后没有任何东西会触发排水——
      // 排水只挂在 runTurn 的 finally 上，于是消息会静默卡死。这里显式补一次。
      if (!running) void this.drainQueue(threadId);
      return { status: 'queued', steered: false };
    }
    void this.startTurn(thread, target, body, fromAgentId).catch((e) => { this.markTurnError(thread.id, e); });
    return { status: 'sending', steered: false };
  }

  // ---------------------------------------------------------------- 结构化输出 / 反向提问

  /** submit_output：按任务单的 outputSchema 校验；失败返回字段级错误，可重交。 */
  submitOutput(taskId: string, value: unknown): { ok: boolean; errors?: string[] } {
    const d = this.deps.store.getDelegation(taskId);
    if (!d) throw new HubError('任务不存在: ' + taskId, 'task_not_found', 404);
    const schema = d.outputSchemaJson ? (safeParse(d.outputSchemaJson) as Record<string, unknown> | null) : null;
    if (!schema) {
      this.deps.store.updateDelegation(taskId, { outputJson: JSON.stringify(value), outputError: null, updatedAt: nowIso() });
      return { ok: true };
    }
    const v = validateJsonSchema(schema, value);
    if (!v.ok) {
      this.deps.store.updateDelegation(taskId, { outputError: v.errors.join('; '), updatedAt: nowIso() });
      return { ok: false, errors: v.errors };
    }
    this.deps.store.updateDelegation(taskId, { outputJson: JSON.stringify(value), outputError: null, updatedAt: nowIso() });
    this.deps.emit('task.output', d.childThreadId, d.fromAgent, { taskId });
    return { ok: true };
  }

  /** pending_request：read=取子任务卡住的问题；respond=代答并唤醒子任务续跑。 */
  /** 为一个待回答任务签发审批令牌（HTTP /v1/approvals 用）。 */
  createApproval(taskId: string): { token: string; expiresAt: string; question: unknown } {
    const d = this.deps.store.getDelegation(taskId);
    if (!d) throw new HubError('任务不存在: ' + taskId, 'task_not_found', 404);
    const question = d.pendingQuestionJson ? safeParse(d.pendingQuestionJson) : null;
    if (!question) throw new HubError('任务没有待回答问题', 'no_pending_question', 400);
    const ap = issueApproval(this.deps.store, taskId, question);
    return { token: ap.token, expiresAt: ap.expiresAt, question };
  }

  async pendingRequest(taskId: string, action: 'read' | 'respond', text?: string, fromAgentId = 'human'): Promise<Record<string, unknown>> {
    const d = this.deps.store.getDelegation(taskId);
    if (!d) throw new HubError('任务不存在: ' + taskId, 'task_not_found', 404);
    if (action === 'read') {
      const pendingQuestion = d.pendingQuestionJson ? safeParse(d.pendingQuestionJson) : null;
      if (!pendingQuestion) return { ok: true, taskId, pendingQuestion: null };
      // 顺带签发一次性审批令牌：移动端/外部页拿它答题，不需要 Agent token。
      const ap = issueApproval(this.deps.store, taskId, pendingQuestion);
      return { ok: true, taskId, pendingQuestion, approval_token: ap.token, approval_expires_at: ap.expiresAt };
    }
    const committed = this.deps.store.transaction(() => {
      const context = this.pendingAnswerContext(taskId, text ?? '', fromAgentId);
      this.commitPendingAnswer(context);
      return context;
    });
    this.deps.emit('task.question_answered', committed.thread.id, committed.fromAgentId, { taskId });
    await this.startTurn(committed.thread, committed.target, '【对上一轮提问的答复】' + committed.body, committed.fromAgentId, { respondedBy: committed.fromAgentId });
    return { ok: true, taskId, resumed: true };
  }

  /** 外部审批页：token 校验、代答落库和 pending 清理必须同一事务提交。 */
  async redeemApproval(token: string, answer: string, answeredBy = 'approval'): Promise<Record<string, unknown>> {
    const preview = peekApproval(this.deps.store, token);
    const committed = this.deps.store.transaction(() => {
      const context = this.pendingAnswerContext(preview.taskId, answer, answeredBy);
      redeemApprovalToken(this.deps.store, token, answer, answeredBy);
      this.commitPendingAnswer(context);
      return context;
    });
    this.deps.emit('task.question_answered', committed.thread.id, committed.fromAgentId, { taskId: preview.taskId });
    await this.startTurn(committed.thread, committed.target, '【对上一轮提问的答复】' + committed.body, committed.fromAgentId, { respondedBy: committed.fromAgentId });
    return { ok: true, taskId: preview.taskId, resumed: true };
  }

  private pendingAnswerContext(taskId: string, text: string, fromAgentId: string): { taskId: string; thread: Thread; target: Agent; body: string; fromAgentId: string } {
    const body = text.trim();
    if (!body) throw new HubError('respond 需要 text（代答内容）', 'empty_text', 400);
    const d = this.deps.store.getDelegation(taskId);
    if (!d) throw new HubError('任务不存在: ' + taskId, 'task_not_found', 404);
    if (['canceled', 'completed', 'failed'].includes(d.status) || !d.pendingQuestionJson) {
      throw new HubError('任务没有待回答问题', 'no_pending_question', 409);
    }
    const thread = this.deps.store.getThread(d.childThreadId);
    if (!thread) throw new HubError('子线程不存在: ' + d.childThreadId, 'thread_not_found', 404);
    if (thread.status === 'canceled' || thread.status === 'failed') {
      throw new HubError('线程已结束（' + thread.status + '），不能代答', 'thread_closed', 400);
    }
    const cfg = this.deps.getConfig();
    const target = resolveAgent(cfg, thread.toAgent);
    if (!target) throw new HubError('线程目标 Agent 已不存在: ' + thread.toAgent, 'agent_not_found', 404);
    return { taskId, thread, target, body: clamp(body, cfg.limits.maxReplyChars), fromAgentId };
  }

  private commitPendingAnswer(context: { taskId: string; thread: Thread; body: string; fromAgentId: string }): void {
    this.deps.store.insertMessage({
      id: shortId('msg'), threadId: context.thread.id, from: context.fromAgentId, to: [context.thread.toAgent],
      type: 'answer', text: context.body, context: null,
      hop: context.thread.hop, status: 'answered', createdAt: nowIso(),
    });
    this.deps.store.updateDelegation(context.taskId, { pendingQuestionJson: null, updatedAt: nowIso() });
    revokeApprovals(this.deps.store, context.taskId);
  }

  // ---------------------------------------------------------------- thread_read 分页

  readThread(threadId: string, cursor: string | null, limit = 50): { thread: Thread | null; messages: Message[]; nextCursor: string | null } {
    const thread = this.deps.store.getThread(threadId);
    if (!thread) throw new HubError('线程不存在: ' + threadId, 'thread_not_found', 404);
    const all = this.deps.store.listMessages(threadId);
    const start = cursor ? all.findIndex((m) => m.createdAt + '|' + m.id === cursor) : -1;
    const slice = start >= 0 ? all.slice(start + 1) : all;
    const page = slice.slice(0, Math.max(1, Math.min(200, limit)));
    const last = page.length ? page[page.length - 1] : null;
    const nextCursor = last && slice.length > page.length ? last.createdAt + '|' + last.id : null;
    return { thread, messages: page, nextCursor };
  }

  // ---------------------------------------------------------------- 跨厂商上下文接力

  /** 生成便携上下文包（确定性提取，不调模型）；被省略原文用 thread_read 取回。 */
  createHandoff(threadId: string, budgetTokens?: number): HandoffPacket {
    if (!this.deps.store.getThread(threadId)) throw new HubError('线程不存在: ' + threadId, 'thread_not_found', 404);
    return buildHandoff(this.deps.store, threadId, budgetTokens);
  }

  // ---------------------------------------------------------------- 内部：回合执行

  /** fire-and-forget 的 startTurn 抛错兜底：把卡在 working/submitted 的线程标 failed，避免永久 hang。 */
  private markTurnError(threadId: string, err: unknown): void {
    const msg = err instanceof Error ? err.message : String(err);
    try {
      const t = this.deps.store.getThread(threadId);
      if (t && (t.status === 'working' || t.status === 'submitted')) {
        this.deps.store.updateThread(threadId, { status: 'failed', resolution: 'turn_error: ' + msg.slice(0, 120), updatedAt: nowIso() });
      }
      // 任务单也要落 failed，否则 task_status 会一直报 running（它读 d.status）。
      const d = this.deps.store.getDelegationByChildThreadId(threadId);
      if (d && (d.status === 'running' || d.status === 'queued')) {
        this.deps.store.updateDelegation(d.id, { status: 'failed', updatedAt: nowIso() });
      }
      this.deps.emit('thread.error', threadId, null, { error: msg.slice(0, 240) });
    } catch { /* 兜底日志失败不应再抛 */ }
  }

  private enqueue(threadId: string, message: string, fromAgentId: string): void {
    const q = this.queues.get(threadId) ?? [];
    q.push(fromAgentId + '\u0000' + message);
    this.queues.set(threadId, q);
    this.deps.emit('thread.queued', threadId, fromAgentId, { queueLength: q.length });
  }

  /** 启动一轮续接：claude 走 --resume；其余运行时用上轮摘要做 portable 续接。 */
  /**
   * Hub 重启后接管仍在运行的持久会话：等它结束后按正常回合收尾（写状态、答复、事件）。
   * 找不到线程/目标/任务单时安全放弃，不伪造结果。
   */
  async resumePersisted(record: import('./session-daemon.js').SessionRecord): Promise<DelegateResult | null> {
    const cfg = this.deps.getConfig();
    const thread = this.deps.store.getThread(record.threadId);
    if (!thread || (thread.status !== 'working' && thread.status !== 'submitted')) {
      this.deps.sessions?.finalize(record.id);
      return null;
    }
    const target = resolveAgent(cfg, thread.toAgent);
    if (!target) { this.deps.sessions?.finalize(record.id); return null; }
    const d = this.deps.store.getDelegationByChildThreadId(thread.id);
    const res = await this.deps.waker.resume(target, record);
    let outputSchema: Record<string, unknown> | undefined;
    if (d?.outputSchemaJson) { try { outputSchema = JSON.parse(d.outputSchemaJson) as Record<string, unknown>; } catch { /* 坏 schema 忽略 */ } }
    return this.finishTurn({
      taskId: d?.id ?? record.taskId ?? null,
      childThreadId: thread.id,
      target,
      prompt: '',
      timeoutS: record.timeoutS,
      worktreePath: d?.worktreePath ?? null,
      role: d?.role,
      outputSchema,
      generation: 0,
      host: resolveHost(cfg.hosts ?? [], d?.host ?? undefined) ?? undefined,
    }, res);
  }

  private async startTurn(thread: Thread, target: Agent, message: string, fromAgentId: string, opts?: { respondedBy?: string; force?: boolean }): Promise<DelegateResult | null> {
    const cfg = this.deps.getConfig();
    // force：restart 已同步杀旧轮，旧轮的 activeThreads 登记要等 close 事件才撤销，
    // 这里凭 force 直接放行，旧轮收尾由世代守卫挡掉。
    if (!opts?.force && this.activeThreads.has(thread.id)) return null;
    const hop = thread.hop + 1;
    if (hop > cfg.limits.maxHops) {
      this.deps.store.updateThread(thread.id, { status: 'failed', resolution: '跳数超限', updatedAt: nowIso() });
      throw new HubError('线程跳数超过上限 ' + cfg.limits.maxHops, 'hop_limit', 429);
    }
    // 先校验、后变更：宿主解析/校验必须先于 updateThread/insertMessage，否则 startTurn 的
    // 400 会被 threadSend 的 .catch(()=>{}) 吞掉，线程永久卡在 working、消息永远 pending。
    const d = this.deps.store.getDelegationByChildThreadId(thread.id);
    const turnHost = resolveHost(cfg.hosts ?? [], d?.host ?? undefined) ?? undefined;
    if (d?.host && d.host !== 'local' && !turnHost) {
      throw new HubError('未知执行宿主: ' + d.host + '（任务创建时的宿主已不在 hub.json 的 hosts 里）', 'host_not_found', 400);
    }
    this.deps.store.updateThread(thread.id, { hop, status: 'working', updatedAt: nowIso() });
    this.deps.store.insertMessage({
      id: shortId('msg'), threadId: thread.id, from: fromAgentId, to: [target.id],
      type: 'question', text: message, context: null, hop, status: 'pending', createdAt: nowIso(),
    });
    const taskId = d?.id ?? null;
    const timeoutS = cfg.limits.consultTimeoutS;
    const prompt = this.buildFollowUpPrompt(thread, target, message, d?.worktreePath ?? null);
    // 原生会话恢复：claude 运行时且已拿到 session_id 时注入 --resume；其余走 portable 降级
    const resumeTarget: Agent = thread.sessionId && resolveCapabilities(target).sessionResume
      ? { ...target, wake: { ...target.wake, args: [...target.wake.args, '--resume', thread.sessionId] } }
      : target;
    return await this.runTurn({
      taskId, childThreadId: thread.id, target: resumeTarget, prompt, timeoutS,
      worktreePath: d?.isolation === 'worktree' ? d.worktreePath : null,
      role: d?.role as DelegationRole | undefined,
      respondedBy: opts?.respondedBy,
      generation: this.generations.get(thread.id) ?? 0,
      host: turnHost,
    });
  }

  /** Hub 的 MCP 端点地址；端口以运行配置为准，避免硬编码 7676 在改端口后失效。 */
  private mcpUrl(): string {
    // 端口以当前 hub 配置为准；OrchestratorDeps 从来就没有 port 字段，之前强转只会永远回落 7676。
    const port = this.deps.getConfig().port || 7676;
    return 'http://127.0.0.1:' + port + '/mcp';
  }

  private async runTurn(opts: TurnOpts): Promise<DelegateResult> {
    let target: Agent = opts.worktreePath
      ? { ...opts.target, cwd: opts.worktreePath }
      : opts.target;
    const steerable = resolveCapabilities(opts.target).steer;
    this.activeThreads.add(opts.childThreadId);
    let tempToken: string | undefined;
    try {
      // Pi 默认唤醒参数带 --no-tools / --no-mcp / --no-extensions（Quorum 只读约束），
      // 它们会让扩展注册的工具被整体过滤掉；注入扩展时必须同时放开这三项。
      // 放在 try 内：ensurePiMcpExtension 抛错时 finally 仍会回收 activeThreads 与临时 token。
      // 真实注册的 claude Agent 默认带 --disallowedTools Edit,Write,...（只读会诊安全闸）。
      // 但 worktree 委派的实现/测试角色必须能写文件，否则无头模式只会 pending_question；
      // 仅在这一种场景放开，普通会诊实例仍保持只读。
      const needsWriteAccess = target.runtime === 'claude'
        && Boolean(opts.worktreePath)
        && (opts.role === 'implementation' || opts.role === 'test');
      if (needsWriteAccess) {
        const args = target.wake.args
          .filter((arg) => arg !== '--disallowedTools' && !/^Edit,Write/.test(arg))
          .concat(['--permission-mode', 'acceptEdits']);
        target = { ...target, wake: { ...target.wake, args } };
      }

      if (target.runtime === 'pi') {
        tempToken = issuePiTurnCredential(this.deps.home, target, opts.childThreadId, opts.timeoutS);
        const ext = ensurePiMcpExtension(this.deps.home);
        const baseArgs = target.wake.args.filter((a) => !NO_TOOL_ARGS.has(a));
        target = { ...target, wake: { ...target.wake, args: [...baseArgs, '--extension', ext] } };
      }
      const res = await this.deps.waker.run(target, opts.prompt, opts.timeoutS, opts.childThreadId, {
        keepStdinOpen: steerable, tempToken, mcpUrl: this.mcpUrl(), host: opts.host, worktreePath: opts.worktreePath,
        // 本地非 steer 回合走持久会话：Hub 重启后子进程继续跑并可重连。
        persistent: !isRemote(opts.host) && !steerable,
        pty: target.wake.pty === true,
        taskId: opts.taskId,
      });
      return await this.finishTurn(opts, res);
    } finally {
      if (tempToken) revokeSession(tempToken);
      this.activeThreads.delete(opts.childThreadId);
      void this.drainQueue(opts.childThreadId);
    }
  }

  private async finishTurn(opts: TurnOpts, res: { ok: boolean; text: string; timedOut: boolean; exitCode: number | null; elapsedMs: number; stderrTail: string; tokensEstimated: number; rawStdout?: string }): Promise<DelegateResult> {
    const store = this.deps.store;
    const cfg = this.deps.getConfig();
    const thread = store.getThread(opts.childThreadId);
    if (!thread) {
      return { taskId: opts.taskId ?? '', childThreadId: opts.childThreadId, status: 'failed', sessionId: null, answer: null };
    }
    const sessionId = opts.target.wake.parse === 'claude-json' ? extractClaudeSessionId(res.rawStdout ?? '') : null;

    // 世代过期（被 restart 杀掉的旧回合）：让位，不写状态不插答复。
    // sessionId 也必须在这道门之后写——否则旧回合被杀后迟到的输出仍会覆盖
    // 新回合的会话 id，后续 --resume 会接着一个已经作废的会话。
    if ((this.generations.get(opts.childThreadId) ?? 0) !== (opts.generation ?? 0)) {
      return { taskId: opts.taskId ?? '', childThreadId: opts.childThreadId, status: 'superseded', sessionId, answer: null };
    }

    // 已取消的任务单不再改写状态：取消是终态，迟到的回合输出只留痕不改判
    if (opts.taskId && store.getDelegation(opts.taskId)?.status === 'canceled') {
      this.deps.emit('consult.finished', opts.childThreadId, opts.target.id, { taskId: opts.taskId, ok: res.ok, canceled: true });
      return { taskId: opts.taskId, childThreadId: opts.childThreadId, status: 'canceled', sessionId, answer: null };
    }

    if (sessionId) store.updateThread(opts.childThreadId, { sessionId });

    if (res.timedOut) {
      store.updateThread(opts.childThreadId, { status: 'failed', resolution: '会诊超时', updatedAt: nowIso() });
      if (opts.taskId) store.updateDelegation(opts.taskId, { status: 'failed', updatedAt: nowIso() });
      this.deps.emit('consult.timeout', opts.childThreadId, opts.target.id, { taskId: opts.taskId, timeoutS: opts.timeoutS });
      return { taskId: opts.taskId ?? '', childThreadId: opts.childThreadId, status: 'expired', sessionId, answer: null };
    }

    let answer = clamp(res.text || ('[会诊实例无输出] exit=' + String(res.exitCode) + ' stderr=' + res.stderrTail.slice(0, 300)), cfg.limits.maxReplyChars);
    const q = extractQuestion(answer);
    const hasPendingQuestion = q !== null;
    if (q) {
      answer = answer.replace(QUESTION_RE, '').trim() || '（子任务提出问题，等待答复）';
      if (opts.taskId) {
        store.updateDelegation(opts.taskId, { pendingQuestionJson: JSON.stringify(q), status: 'running', updatedAt: nowIso() });
      }
      this.deps.emit('task.pending_question', opts.childThreadId, opts.target.id, { taskId: opts.taskId, question: q });
    }

    store.insertMessage({
      id: shortId('msg'), threadId: opts.childThreadId, from: opts.target.id, to: [thread.fromAgent],
      type: 'answer', text: answer, context: null, hop: thread.hop, status: 'answered', createdAt: nowIso(),
    });

    const finalOk = res.ok && !hasPendingQuestion;
    store.updateThread(opts.childThreadId, {
      status: hasPendingQuestion ? 'working' : (res.ok ? 'completed' : 'failed'),
      tokensUsed: thread.tokensUsed + res.tokensEstimated,
      updatedAt: nowIso(),
    });
    if (opts.taskId) {
      store.updateDelegation(opts.taskId, {
        status: hasPendingQuestion ? 'running' : (res.ok ? 'completed' : 'failed'),
        sessionId, tokensUsed: res.tokensEstimated, updatedAt: nowIso(),
      });
    }

    let worktree: DelegateResult['worktree'] = null;
    if (opts.worktreePath) {
      const diff = collectWorktreeDiff(opts.worktreePath, opts.host);
      worktree = { path: opts.worktreePath, diffStat: diff.stat, files: diff.files };
    }

    // outputSchema 兜底：子任务没走 submit_output 时，从答复里的 json 代码块提取并校验
    if (opts.outputSchema && opts.taskId) {
      const d = store.getDelegation(opts.taskId);
      if (d && !d.outputJson) {
        // 回复里可能有多个 ```json 块（例如先回显 schema、再给结果）。
        // 逐个按 schema 校验，取第一个真正合规的；不能把先出现的 schema 样本当结果。
        const blocks = extractFencedJsonBlocks(answer);
        let accepted = false;
        let firstError = '';
        for (const candidate of blocks) {
          const v = validateJsonSchema(opts.outputSchema, candidate);
          if (v.ok) {
            store.updateDelegation(opts.taskId, { outputJson: JSON.stringify(candidate), outputError: null, updatedAt: nowIso() });
            // 与 submitOutput 保持一致：兜底路径也必须发 task.output，
            // 否则订阅方收不到完成通知，只能轮询 task_status。
            this.deps.emit('task.output', opts.childThreadId, thread.fromAgent, { taskId: opts.taskId });
            accepted = true;
            break;
          }
          if (!firstError) firstError = v.errors.join('; ');
        }
        if (!accepted && blocks.length) {
          store.updateDelegation(opts.taskId, { outputError: firstError, updatedAt: nowIso() });
        }
      }
    }

    if (opts.taskId) {
      try {
        const kind = hasPendingQuestion ? 'delegate.assigned' : (res.ok ? 'delegate.completed' : 'delegate.failed');
        const latest = store.getDelegation(opts.taskId);
        this.deps.decisionSink?.commit(
          { commandId: decisionCommandId(kind, opts.taskId, String(opts.generation ?? 0)), kind, aggregateId: opts.taskId, payload: {} },
          [delegateStatusEvent(kind, opts.taskId, {
            status: latest?.status ?? (hasPendingQuestion ? 'running' : (res.ok ? 'completed' : 'failed')),
            sessionId: latest?.sessionId ?? sessionId,
            tokensUsed: latest?.tokensUsed ?? res.tokensEstimated,
            outputJson: latest?.outputJson ?? null,
            outputError: latest?.outputError ?? null,
            pendingQuestionJson: latest?.pendingQuestionJson ?? null,
            outputSchemaJson: latest?.outputSchemaJson ?? null,
            updatedAt: latest?.updatedAt ?? nowIso(),
          })],
        );
      } catch { /* 事件日志失败不改变任务结果 */ }
    }

    this.deps.emit('consult.finished', opts.childThreadId, opts.target.id, {
      taskId: opts.taskId, ok: res.ok, hasPendingQuestion, elapsedMs: res.elapsedMs,
    });
    return {
      taskId: opts.taskId ?? '', childThreadId: opts.childThreadId,
      status: finalOk ? 'completed' : (res.ok ? 'pending_question' : 'failed'),
      sessionId, answer, hasPendingQuestion, worktree,
      host: opts.host?.id ?? 'local',
    };
  }

  /** 队列排水：当前回合结束后自动执行排队的下一条（queue / steer 回落共用）。 */
  private async drainQueue(threadId: string): Promise<void> {
    if (this.draining.has(threadId)) return;
    this.draining.add(threadId);
    try {
      for (;;) {
        const q = this.queues.get(threadId);
        if (!q || q.length === 0) break;
        const item = q.shift();
        if (item === undefined) break;
        const sep = item.indexOf('\u0000');
        const fromAgentId = sep > 0 ? item.slice(0, sep) : 'human';
        const message = sep > 0 ? item.slice(sep + 1) : item;
        const thread = this.deps.store.getThread(threadId);
        if (!thread || thread.status === 'canceled' || thread.status === 'failed') { q.length = 0; break; }
        const cfg = this.deps.getConfig();
        const target = resolveAgent(cfg, thread.toAgent);
        if (!target) { q.length = 0; break; }
        try {
          await this.startTurn(thread, target, message, fromAgentId);
        } catch (e) {
          // drainQueue 是 fire-and-forget（void drainQueue），异常逃逸会成 unhandledRejection 甚至崩进程；
          // 且这条消息已 q.shift() 出队，必须在此兜底标记失败，不能静默丢。
          this.markTurnError(threadId, e);
          q.length = 0;
          break;
        }
      }
    } finally {
      this.draining.delete(threadId);
    }
  }

  private lastAnswer(threadId: string): string | null {
    const msgs = this.deps.store.listMessages(threadId);
    for (let i = msgs.length - 1; i >= 0; i--) {
      if (msgs[i].type === 'answer') return msgs[i].text;
    }
    return null;
  }

  /**
   * 续接提示词：原生 session 恢复（claude --resume，由 startTurn 注入参数）
   * 或 portable 降级——把上一轮结论摘要带进新提示词，不拷贝全量历史。
   */
  private buildFollowUpPrompt(thread: Thread, target: Agent, message: string, worktreePath: string | null): string {
    const lines: string[] = [];
    lines.push('续接线程 ' + thread.id + '（第 ' + (thread.hop + 1) + ' 轮）。');
    if (thread.sessionId && resolveCapabilities(target).sessionResume) {
      lines.push('Hub 已通过 --resume ' + thread.sessionId + ' 恢复你的上一轮会话，请基于它继续。');
    } else {
      lines.push('本运行时不支持原生会话恢复，以下一轮结论摘要作为上下文续接（PortableContextHandoff 降级）。');
      const prev = this.lastAnswer(thread.id);
      if (prev) lines.push('【上一轮结论摘要】' + clamp(prev, 2000));
    }
    if (worktreePath) lines.push('【你的工作目录】' + worktreePath + '（独立 Git Worktree）');
    lines.push('【本轮指令】' + message);
    return lines.join('\n');
  }
}

// ---------------------------------------------------------------- 纯函数

function safeParse(json: string): unknown {
  try { return JSON.parse(json); } catch { return null; }
}

/** claude -p --output-format json 的 session_id 提取（thread_send --resume 的钥匙）。 */
export function extractClaudeSessionId(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed.startsWith('{')) return null;
  try {
    const obj = JSON.parse(trimmed) as { session_id?: unknown; sessionId?: unknown };
    if (typeof obj.session_id === 'string' && obj.session_id) return obj.session_id;
    if (typeof obj.sessionId === 'string' && obj.sessionId) return obj.sessionId;
  } catch { /* 非纯 JSON：忽略 */ }
  return null;
}

/** 从答复里提取子任务阻塞提问（提示词契约标记）。 */
export function extractQuestion(text: string): { question: string; options?: string[]; context?: string } | null {
  const m = QUESTION_RE.exec(text);
  if (!m) return null;
  const payload = safeParse(m[1].trim());
  if (!payload || typeof payload !== 'object') return null;
  const p = payload as { question?: unknown; options?: unknown; context?: unknown };
  if (typeof p.question !== 'string' || !p.question.trim()) return null;
  return {
    question: p.question.trim(),
    ...(Array.isArray(p.options) ? { options: p.options.map(String) } : {}),
    ...(typeof p.context === 'string' && p.context.trim() ? { context: p.context.trim() } : {}),
  };
}

/** 从答复里提取第一个可解析的 json 代码块（outputSchema 兜底路径）。 */
export function extractFencedJsonBlocks(text: string): unknown[] {
  const re = /\u0060\u0060\u0060(?:json)?\s*([\s\S]*?)\u0060\u0060\u0060/g;
  const out: unknown[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const v = safeParse(m[1].trim());
    if (v !== null) out.push(v);
  }
  return out;
}

export function extractFencedJson(text: string): unknown | null {
  return extractFencedJsonBlocks(text)[0] ?? null;
}

/**
 * 最小 JSON Schema 校验器：type / properties / required / items / enum /
 * additionalProperties:false。覆盖 submit_output 契约所需子集，
 * 错误带路径（如 findings[0].summary），让子任务能当场修正。
 */
export function validateJsonSchema(schema: unknown, value: unknown, path = ''): { ok: true } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  validate(schema, value, path, errors);
  return errors.length ? { ok: false, errors } : { ok: true };
}

function validate(schema: unknown, value: unknown, path: string, errors: string[]): void {
  if (!schema || typeof schema !== 'object') return;
  const s = schema as { type?: unknown; enum?: unknown; properties?: unknown; required?: unknown; items?: unknown; additionalProperties?: unknown };
  const at = path || '(root)';
  if (Array.isArray(s.enum) && !s.enum.includes(value as never)) {
    errors.push(at + ': 取值 ' + JSON.stringify(value) + ' 不在枚举 ' + JSON.stringify(s.enum) + ' 内');
    return;
  }
  switch (s.type) {
    case 'object': {
      if (!value || typeof value !== 'object' || Array.isArray(value)) {
        errors.push(at + ': 应为 object，实际是 ' + typeName(value));
        return;
      }
      const obj = value as Record<string, unknown>;
      const props = (s.properties ?? {}) as Record<string, unknown>;
      if (Array.isArray(s.required)) {
        for (const key of s.required) {
          if (obj[String(key)] === undefined) errors.push((path ? path + '.' : '') + String(key) + ': 缺失必填字段');
        }
      }
      if (s.additionalProperties === false) {
        for (const key of Object.keys(obj)) {
          if (!(key in props)) errors.push((path ? path + '.' : '') + key + ': 不允许的额外字段');
        }
      }
      for (const [key, sub] of Object.entries(props)) {
        if (obj[key] !== undefined) validate(sub, obj[key], path ? path + '.' + key : key, errors);
      }
      return;
    }
    case 'array': {
      if (!Array.isArray(value)) {
        errors.push(at + ': 应为 array，实际是 ' + typeName(value));
        return;
      }
      if (s.items) value.forEach((item, i) => validate(s.items, item, path + '[' + i + ']', errors));
      return;
    }
    case 'string': {
      if (typeof value !== 'string') errors.push(at + ': 应为 string，实际是 ' + typeName(value));
      return;
    }
    case 'number': {
      if (typeof value !== 'number' || !Number.isFinite(value)) errors.push(at + ': 应为 number，实际是 ' + typeName(value));
      return;
    }
    case 'integer': {
      if (typeof value !== 'number' || !Number.isInteger(value)) errors.push(at + ': 应为 integer，实际是 ' + typeName(value));
      return;
    }
    case 'boolean': {
      if (typeof value !== 'boolean') errors.push(at + ': 应为 boolean，实际是 ' + typeName(value));
      return;
    }
    default:
      return;
  }
}

function typeName(v: unknown): string {
  if (v === null) return 'null';
  if (Array.isArray(v)) return 'array';
  return typeof v;
}
