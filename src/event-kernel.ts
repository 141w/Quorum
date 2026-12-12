/**
 * 事件溯源内核：决策命令 / 事件 / 回执的类型与纯函数。
 *
 * 定位：只描述「一次决策产生了哪些事件」，不做 I/O。落库由 event-sink.ts 的事务完成，
 * 投影由 projection.ts 重建，副作用由 effect-worker.ts 兜底重放。
 */
import { createHash } from 'node:crypto';
import type { Delegation } from './types.js';

/** 决策事件类型。新增类型必须同步 PROJECTIONS 的处理分支。 */
export type DecisionEventKind =
  | 'delegate.created'
  | 'delegate.assigned'
  | 'delegate.completed'
  | 'delegate.failed'
  | 'quorum.action'
  | 'thread.message';

export const DECISION_EVENT_KINDS: DecisionEventKind[] = [
  'delegate.created', 'delegate.assigned', 'delegate.completed', 'delegate.failed', 'quorum.action', 'thread.message',
];

/** 一条已发生的事实（append-only）。 */
export interface DecisionEvent {
  kind: DecisionEventKind;
  /** 聚合根 id：委派用 taskId，线程用 threadId。 */
  aggregateId: string;
  payload: Record<string, unknown>;
}

/** 需要副作用兜底的意图（先记 outbox，再由 worker 重放）。 */
export type EffectKind = 'wake.run' | 'quorum.action';

export interface EffectIntent {
  kind: EffectKind;
  payload: Record<string, unknown>;
}

/** 一次决策命令。commandId 是幂等键。 */
export interface DecisionCommand {
  commandId: string;
  /** 业务动作名，如 delegate_task / thread_send / quorum.review。 */
  kind: string;
  aggregateId: string;
  payload: Record<string, unknown>;
}

/** 命令回执：重放同一 commandId 必须返回同一条。 */
export interface CommandReceipt {
  commandId: string;
  status: 'accepted' | 'replayed';
  resultRef: string | null;
  createdAt: string;
}

/** 用业务键推导稳定的 commandId，避免调用方每次生成新随机 id 破坏幂等。 */
export function decisionCommandId(kind: string, aggregateId: string, businessKey?: string | null): string {
  const raw = [kind, aggregateId, businessKey ?? ''].join('\u0000');
  return 'cmd_' + createHash('sha256').update(raw).digest('hex').slice(0, 24);
}

export function isDecisionEventKind(v: unknown): v is DecisionEventKind {
  return typeof v === 'string' && (DECISION_EVENT_KINDS as string[]).includes(v);
}

/** 校验事件形状；落库前调用，避免脏事件进入日志。 */
export function assertDecisionEvents(events: DecisionEvent[]): void {
  if (!Array.isArray(events) || events.length === 0) throw new Error('决策至少要产生一个事件');
  for (const e of events) {
    if (!e || !isDecisionEventKind(e.kind)) throw new Error('未知事件类型: ' + String(e?.kind));
    if (typeof e.aggregateId !== 'string' || !e.aggregateId) throw new Error('事件缺少 aggregateId');
    if (!e.payload || typeof e.payload !== 'object' || Array.isArray(e.payload)) throw new Error('事件 payload 必须是对象');
  }
}

/** delegate.created 的载荷：整行快照，投影据此重建 delegations。 */
export function delegateCreatedEvent(d: Delegation): DecisionEvent {
  return {
    kind: 'delegate.created',
    aggregateId: d.id,
    payload: {
      id: d.id, threadId: d.threadId, childThreadId: d.childThreadId, parentThreadId: d.parentThreadId,
      fromAgent: d.fromAgent, toAgent: d.toAgent, role: d.role, isolation: d.isolation, status: d.status,
      clientRequestId: d.clientRequestId, sessionId: d.sessionId, worktreePath: d.worktreePath,
      worktreeBase: d.worktreeBase ?? null, host: d.host ?? null,
      outputSchemaJson: d.outputSchemaJson ?? null, tokensUsed: d.tokensUsed ?? 0,
      createdAt: d.createdAt, updatedAt: d.updatedAt,
    },
  };
}

/** 线程消息事件：question/answer/note 都进同一条流，投影可据此重建 messages。 */
export function threadMessageEvent(m: {
  id: string; threadId: string; from: string; to: string[]; type: string;
  text: string; hop: number; createdAt: string; context?: unknown;
}): DecisionEvent {
  return {
    kind: 'thread.message',
    aggregateId: m.threadId,
    payload: {
      id: m.id, threadId: m.threadId, from: m.from, to: m.to, type: m.type,
      text: m.text, hop: m.hop, createdAt: m.createdAt,
      context: m.context ?? null,
    },
  };
}

/** 群主动作事件：dispatch/note/close_thread/escalate 的成功执行记录。 */
export function quorumActionEvent(action: {
  type: string; detail: string; threadId?: string | null; extra?: Record<string, unknown>;
}): DecisionEvent {
  const aggregateId = action.threadId || ('quorum:' + action.type);
  return {
    kind: 'quorum.action',
    aggregateId,
    payload: { action: action.type, detail: action.detail, threadId: action.threadId ?? null, ...(action.extra ?? {}) },
  };
}

/** 任务状态迁移事件（完成 / 失败 / 指派）。 */
export function delegateStatusEvent(
  kind: 'delegate.assigned' | 'delegate.completed' | 'delegate.failed',
  taskId: string,
  patch: { status?: string; sessionId?: string | null; tokensUsed?: number; outputJson?: string | null; outputError?: string | null; updatedAt: string },
): DecisionEvent {
  return { kind, aggregateId: taskId, payload: { taskId, ...patch } };
}
