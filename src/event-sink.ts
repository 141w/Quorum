/**
 * 事务化决策落库：事件日志 + 投影 + 回执 + outbox 在一个 SQLite 事务里提交。
 *
 * 不变量：
 * - 同一 commandId 只产生一条回执；重复提交返回原回执（replayed），不再追加事件。
 * - 事件只追加，永不更新/删除。
 * - 投影（delegations/threads）可在事务内更新；投影失败必须连事件与回执一起回滚。
 * - outbox 先记意图，副作用由 effect-worker 重放，保证「已提交但未执行」不丢。
 */
import type { DatabaseSync } from 'node:sqlite';
import type { Store } from './store.js';
import {
  assertDecisionEvents,
  type CommandReceipt,
  type DecisionCommand,
  type DecisionEvent,
  type DecisionEventKind,
  type EffectIntent,
} from './event-kernel.js';

export interface CommitResult {
  receipt: CommandReceipt;
  /** 本次真正追加的事件序号；重放时为空数组。 */
  seqs: number[];
}

export interface CommitOptions {
  /** 事务内的投影更新（可选）。抛错则整体回滚。 */
  project?: () => void;
  effects?: EffectIntent[];
}

export class EventSink {
  constructor(private readonly store: Store) {
    const db = store.db;
    db.exec(`
      CREATE TABLE IF NOT EXISTS command_receipts (
        command_id TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        aggregate_id TEXT NOT NULL,
        status TEXT NOT NULL,
        result_ref TEXT,
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS decision_events (
        seq INTEGER PRIMARY KEY AUTOINCREMENT,
        kind TEXT NOT NULL,
        aggregate_id TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_decision_events_agg ON decision_events(aggregate_id, seq);
      CREATE TABLE IF NOT EXISTS effect_outbox (
        id TEXT PRIMARY KEY,
        event_seq INTEGER NOT NULL,
        kind TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        attempts INTEGER NOT NULL DEFAULT 0,
        done_at TEXT,
        last_error TEXT,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_effect_outbox_pending ON effect_outbox(done_at, created_at);
      CREATE TABLE IF NOT EXISTS quorum_actions (
        event_seq INTEGER PRIMARY KEY,
        action TEXT NOT NULL,
        detail TEXT NOT NULL,
        thread_id TEXT,
        payload_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_quorum_actions_thread ON quorum_actions(thread_id);
    `);
  }

  private db(): DatabaseSync { return this.store.db; }

  getReceipt(commandId: string): CommandReceipt | null {
    const r = this.db().prepare('SELECT * FROM command_receipts WHERE command_id = ?').get(commandId) as Record<string, unknown> | undefined;
    if (!r) return null;
    return {
      commandId: String(r.command_id),
      status: String(r.status) as CommandReceipt['status'],
      resultRef: r.result_ref == null ? null : String(r.result_ref),
      createdAt: String(r.created_at),
    };
  }

  /**
   * 提交一次决策。幂等：commandId 已存在时直接返回原回执，不追加事件、不跑投影、不写 outbox。
   */
  commit(command: DecisionCommand, events: DecisionEvent[], opts: CommitOptions = {}): CommitResult {
    const existing = this.getReceipt(command.commandId);
    if (existing) return { receipt: { ...existing, status: 'replayed' }, seqs: [] };

    assertDecisionEvents(events);
    const db = this.db();
    const now = new Date().toISOString();
    const seqs: number[] = [];

    db.exec('BEGIN IMMEDIATE');
    try {
      for (const e of events) {
        const info = db.prepare('INSERT INTO decision_events (kind, aggregate_id, payload_json, created_at) VALUES (?, ?, ?, ?)')
          .run(e.kind, e.aggregateId, JSON.stringify(e.payload), now);
        seqs.push(Number(info.lastInsertRowid));
      }
      opts.project?.();
      const resultRef = command.aggregateId || null;
      db.prepare('INSERT INTO command_receipts (command_id, kind, aggregate_id, status, result_ref, created_at) VALUES (?, ?, ?, ?, ?, ?)')
        .run(command.commandId, command.kind, command.aggregateId, 'accepted', resultRef, now);
      for (let i = 0; i < (opts.effects?.length ?? 0); i++) {
        const eff = opts.effects![i];
        db.prepare('INSERT INTO effect_outbox (id, event_seq, kind, payload_json, attempts, created_at) VALUES (?, ?, ?, ?, 0, ?)')
          .run('eff_' + seqs[seqs.length - 1] + '_' + i, seqs[seqs.length - 1], eff.kind, JSON.stringify(eff.payload), now);
      }
      db.exec('COMMIT');
      return {
        receipt: { commandId: command.commandId, status: 'accepted', resultRef, createdAt: now },
        seqs,
      };
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }

  listDecisionEvents(sinceSeq = 0, limit = 1000): Array<{ seq: number; kind: DecisionEventKind; aggregateId: string; payload: Record<string, unknown>; createdAt: string }> {
    const rows = this.db().prepare('SELECT * FROM decision_events WHERE seq > ? ORDER BY seq ASC LIMIT ?').all(sinceSeq, limit) as Record<string, unknown>[];
    return rows.map((r) => ({
      seq: Number(r.seq),
      kind: String(r.kind) as DecisionEventKind,
      aggregateId: String(r.aggregate_id),
      payload: JSON.parse(String(r.payload_json)) as Record<string, unknown>,
      createdAt: String(r.created_at),
    }));
  }

  countDecisionEvents(): number {
    const r = this.db().prepare('SELECT COUNT(*) AS n FROM decision_events').get() as { n: number };
    return Number(r.n);
  }

  /** 群主动作投影（由 quorum.action 事件派生，可随事件重建）。 */
  listQuorumActions(limit = 100): Array<{ eventSeq: number; action: string; detail: string; threadId: string | null; payload: Record<string, unknown>; createdAt: string }> {
    const rows = this.db().prepare('SELECT * FROM quorum_actions ORDER BY event_seq DESC LIMIT ?').all(limit) as Record<string, unknown>[];
    return rows.map((r) => ({
      eventSeq: Number(r.event_seq), action: String(r.action), detail: String(r.detail),
      threadId: r.thread_id == null ? null : String(r.thread_id),
      payload: JSON.parse(String(r.payload_json)) as Record<string, unknown>,
      createdAt: String(r.created_at),
    }));
  }

  listPendingEffects(limit = 50): Array<{ id: string; eventSeq: number; kind: string; payload: Record<string, unknown>; attempts: number }> {
    const rows = this.db().prepare('SELECT * FROM effect_outbox WHERE done_at IS NULL ORDER BY created_at ASC LIMIT ?').all(limit) as Record<string, unknown>[];
    return rows.map((r) => ({
      id: String(r.id), eventSeq: Number(r.event_seq), kind: String(r.kind),
      payload: JSON.parse(String(r.payload_json)) as Record<string, unknown>, attempts: Number(r.attempts),
    }));
  }

  markEffectDone(id: string): void {
    this.db().prepare('UPDATE effect_outbox SET done_at = ? WHERE id = ?').run(new Date().toISOString(), id);
  }

  /** 回合真正开始执行时，把该任务的 wake.run 意图标记完成（避免崩溃恢复时重复补跑）。 */
  completeWakeEffectForTask(taskId: string): number {
    const rows = this.db().prepare("SELECT id, payload_json FROM effect_outbox WHERE done_at IS NULL AND kind = 'wake.run'").all() as Array<{ id: string; payload_json: string }>;
    let n = 0;
    for (const r of rows) {
      try {
        const p = JSON.parse(r.payload_json) as { taskId?: string };
        if (p.taskId !== taskId) continue;
        this.markEffectDone(r.id);
        n++;
      } catch { /* 坏载荷跳过 */ }
    }
    return n;
  }

  markEffectFailed(id: string, error: string): void {
    this.db().prepare('UPDATE effect_outbox SET attempts = attempts + 1, last_error = ? WHERE id = ?').run(error.slice(0, 500), id);
  }
}
