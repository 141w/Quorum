/**
 * 投影重建：把 decision_events 重放成可读的 delegations / threads 行。
 *
 * 投影是可丢弃的：删掉投影行后调用 rebuildProjections() 能还原同样的委派状态与任务图。
 * 事件日志本身永不重建，它才是事实源。
 */
import type { Delegation, Message, MessageSource, Thread } from './types.js';
import type { Store } from './store.js';
import type { EventSink } from './event-sink.js';

export interface RebuildResult {
  replayed: number;
  delegations: number;
  threads: number;
  messages: number;
  quorumActions: number;
  fromSeq: number;
}

/** 从事件 payload 还原 Delegation 行（delegate.created 存的是整行快照）。 */
function toDelegation(payload: Record<string, unknown>): Delegation {
  return {
    id: String(payload.id),
    threadId: String(payload.threadId),
    childThreadId: String(payload.childThreadId),
    parentThreadId: payload.parentThreadId == null ? null : String(payload.parentThreadId),
    fromAgent: String(payload.fromAgent),
    toAgent: String(payload.toAgent),
    role: String(payload.role) as Delegation['role'],
    isolation: String(payload.isolation) as Delegation['isolation'],
    status: String(payload.status) as Delegation['status'],
    clientRequestId: payload.clientRequestId == null ? null : String(payload.clientRequestId),
    sessionId: payload.sessionId == null ? null : String(payload.sessionId),
    outputJson: payload.outputJson == null ? null : String(payload.outputJson),
    outputError: payload.outputError == null ? null : String(payload.outputError),
    worktreePath: payload.worktreePath == null ? null : String(payload.worktreePath),
    worktreeBase: payload.worktreeBase == null ? null : String(payload.worktreeBase),
    pendingQuestionJson: payload.pendingQuestionJson == null ? null : String(payload.pendingQuestionJson),
    host: payload.host == null ? null : String(payload.host),
    outputSchemaJson: payload.outputSchemaJson == null ? null : String(payload.outputSchemaJson),
    tokensUsed: Number(payload.tokensUsed ?? 0),
    createdAt: String(payload.createdAt),
    updatedAt: String(payload.updatedAt),
  };
}

/**
 * 重放事件。默认不删除现有投影行（upsert 语义），传 reset=true 只清空委派投影，保留线程元数据。
 * 不碰 messages / events 审计表：那些不是决策投影。
 */
export function rebuildProjections(store: Store, sink: EventSink, opts: { fromSeq?: number; reset?: boolean } = {}): RebuildResult {
  const fromSeq = opts.fromSeq ?? 0;
  if (opts.reset) store.db.exec('DELETE FROM delegations');
  const events: ReturnType<EventSink['listDecisionEvents']> = [];
  let cursor = fromSeq;
  while (true) {
    const page = sink.listDecisionEvents(cursor, 1000);
    if (page.length === 0) break;
    events.push(...page);
    const next = page[page.length - 1].seq;
    if (next <= cursor) throw new Error('事件重放游标未推进: ' + cursor);
    cursor = next;
    if (page.length < 1000) break;
  }
  let delegations = 0;
  let threads = 0;
  const seen = new Set<string>();

  for (const e of events) {
    if (e.kind === 'delegate.created') {
      const d = toDelegation(e.payload);
      if (store.getDelegation(d.id)) {
        store.updateDelegation(d.id, {
          status: d.status, sessionId: d.sessionId, worktreePath: d.worktreePath,
          host: d.host, tokensUsed: d.tokensUsed, updatedAt: d.updatedAt,
          outputJson: d.outputJson, outputError: d.outputError,
          pendingQuestionJson: d.pendingQuestionJson, outputSchemaJson: d.outputSchemaJson,
        });
      } else {
        store.insertDelegation(d);
      }
      delegations++;
      seen.add(d.id);
      continue;
    }
    if (e.kind === 'delegate.assigned' || e.kind === 'delegate.completed' || e.kind === 'delegate.failed') {
      const taskId = String(e.payload.taskId ?? e.aggregateId);
      if (!store.getDelegation(taskId)) continue;
      const status = e.kind === 'delegate.completed' ? 'completed' : e.kind === 'delegate.failed' ? 'failed' : 'running';
      store.updateDelegation(taskId, {
        status: (e.payload.status as Delegation['status']) ?? status,
        sessionId: e.payload.sessionId === undefined ? undefined : (e.payload.sessionId == null ? null : String(e.payload.sessionId)),
        tokensUsed: e.payload.tokensUsed === undefined ? undefined : Number(e.payload.tokensUsed),
        outputJson: e.payload.outputJson === undefined ? undefined : (e.payload.outputJson == null ? null : String(e.payload.outputJson)),
        outputError: e.payload.outputError === undefined ? undefined : (e.payload.outputError == null ? null : String(e.payload.outputError)),
        pendingQuestionJson: e.payload.pendingQuestionJson === undefined ? undefined : (e.payload.pendingQuestionJson == null ? null : String(e.payload.pendingQuestionJson)),
        outputSchemaJson: e.payload.outputSchemaJson === undefined ? undefined : (e.payload.outputSchemaJson == null ? null : String(e.payload.outputSchemaJson)),
        updatedAt: String(e.payload.updatedAt ?? e.createdAt),
      });
      continue;
    }
  }

  // 线程消息投影：按 id upsert，重放不会产生重复消息。
  // 重建期间禁用消息埋点，否则「重放消息 → 触发 thread.message → 再写事件」会自我增殖。
  const prevHook = store.onMessageInserted;
  store.onMessageInserted = null;
  let messages = 0;
  try {
    store.transaction(() => {
      for (const e of events) {
        if (e.kind !== 'thread.message') continue;
        const p = e.payload;
        const id = String(p.id ?? '');
        const threadId = String(p.threadId ?? '');
        if (!id || !threadId) continue;
        // 幂等：消息 id 是主键，重放已存在的消息直接跳过（不覆盖人工修改）。
        const exists = store.db.prepare('SELECT 1 FROM messages WHERE id = ?').get(id);
        if (exists) continue;
        store.insertMessage({
          id, threadId, from: String(p.from ?? ''), to: Array.isArray(p.to) ? (p.to as string[]) : [],
          type: String(p.type ?? 'note') as Message['type'],
          text: String(p.text ?? ''),
          context: (p.context ?? null) as Message['context'],
          hop: Number(p.hop ?? 1), status: String(p.status ?? 'answered') as Message['status'],
          externalId: p.externalId == null ? undefined : String(p.externalId),
          source: p.source == null ? undefined : String(p.source) as MessageSource,
          createdAt: String(p.createdAt ?? e.createdAt),
        });
        messages++;
      }
    });
  } finally {
    store.onMessageInserted = prevHook;
  }

  // 群主动作投影：按事件 seq 幂等 upsert，重建后可查询历史动作。
  let actions = 0;
  for (const e of events) {
    if (e.kind !== 'quorum.action') continue;
    store.db.prepare('INSERT OR REPLACE INTO quorum_actions (event_seq, action, detail, thread_id, payload_json, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(e.seq, String(e.payload.action ?? 'unknown'), String(e.payload.detail ?? ''),
        e.payload.threadId == null ? null : String(e.payload.threadId), JSON.stringify(e.payload), e.createdAt);
    actions++;
  }

  // 线程投影：委派子线程若缺失则补一条最小可读行，保证 task_status 能查到线程。
  for (const id of seen) {
    const d = store.getDelegation(id);
    if (!d) continue;
    const status: Thread['status'] = d.status === 'queued' ? 'submitted' : d.status === 'running' ? 'working' : d.status;
    if (store.getThread(d.childThreadId)) {
      if (opts.reset) store.updateThread(d.childThreadId, { status });
      continue;
    }
    const t: Thread = {
      id: d.childThreadId, fromAgent: d.fromAgent, toAgent: d.toAgent,
      title: d.id, status, hop: 1, tokensUsed: d.tokensUsed ?? 0,
      resolution: '', createdAt: d.createdAt, updatedAt: d.updatedAt,
      parentThreadId: d.parentThreadId ?? undefined,
    };
    store.insertThread(t);
    threads++;
  }

  return { replayed: events.length, delegations, threads, messages, quorumActions: actions, fromSeq };
}
