/**
 * 决策事件归档：把窗口外的 decision_events 导出成 JSONL 再从主库删除，控制日志无限增长。
 *
 * 设计边界：
 * - 默认 dry-run；只有显式 apply 才落盘并删除。
 * - 保留 command_receipts：幂等键不能随事件一起删，否则旧请求重放会重复执行。
 * - 保留 effect_outbox：未完成的副作用不能丢，pending 行继续由 worker 重试。
 * - 先写文件并 flush，再删库；写失败则不删。
 */
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { Store } from './store.js';
import type { EventSink } from './event-sink.js';
import { assertDecisionEvents, type DecisionEventKind } from './event-kernel.js';

export interface ArchiveOptions {
  /** 保留最近多少天（>=1）。与 before 二选一。 */
  keepDays?: number;
  /** 归档该时间点及之前的事件（ISO）。 */
  before?: string;
  /** 归档文件路径；默认 <home>/archives/decision-events-<cutoff>.jsonl */
  out?: string;
  /** true 才真正写盘并删除；默认 dry-run。 */
  apply?: boolean;
  home: string;
}

export interface ArchiveResult {
  cutoff: string;
  events: number;
  file: string | null;
  applied: boolean;
}

export interface ArchivedDecisionEvent {
  seq: number;
  kind: DecisionEventKind;
  aggregateId: string;
  payload: Record<string, unknown>;
  createdAt: string;
}

export interface ArchiveReplayResult {
  file: string;
  events: number;
  inserted: number;
}

function resolveCutoff(opts: ArchiveOptions): string {
  if (opts.before) {
    const t = Date.parse(opts.before);
    if (!Number.isFinite(t)) throw new Error('--before 不是合法时间: ' + opts.before);
    return new Date(t).toISOString();
  }
  const days = opts.keepDays ?? 30;
  if (!Number.isFinite(days) || days < 1) throw new Error('--keep-days 必须 >= 1');
  return new Date(Date.now() - days * 86_400_000).toISOString();
}

function readArchiveFile(file: string): ArchivedDecisionEvent[] {
  if (!existsSync(file)) throw new Error('归档文件不存在: ' + file);
  const text = readFileSync(file, 'utf8').trim();
  if (!text) return [];
  const rows: ArchivedDecisionEvent[] = [];
  for (const line of text.split('\n')) {
    const row = JSON.parse(line) as Record<string, unknown>;
    if (!row || typeof row !== 'object' || Array.isArray(row)) throw new Error('归档包含无效事件: ' + file);
    const seq = Number(row.seq);
    if (!Number.isSafeInteger(seq) || seq <= 0) throw new Error('归档事件 seq 无效: ' + file);
    if (typeof row.kind !== 'string' || typeof row.aggregateId !== 'string' || !row.aggregateId) {
      throw new Error('归档事件缺少 kind/aggregateId: ' + file);
    }
    if (!row.payload || typeof row.payload !== 'object' || Array.isArray(row.payload)) {
      throw new Error('归档事件 payload 无效: ' + file);
    }
    if (typeof row.createdAt !== 'string' || !row.createdAt) throw new Error('归档事件缺少 createdAt: ' + file);
    rows.push({
      seq, kind: row.kind as DecisionEventKind, aggregateId: row.aggregateId,
      payload: row.payload as Record<string, unknown>, createdAt: row.createdAt,
    });
  }
  if (rows.length > 0) assertDecisionEvents(rows.map(({ kind, aggregateId, payload }) => ({ kind, aggregateId, payload })));
  return rows;
}

function writeArchiveFile(file: string, lines: string): void {
  const fd = openSync(file, 'wx');
  try {
    writeFileSync(fd, lines, 'utf8');
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  // Windows 不允许像 POSIX 一样打开目录句柄；文件 fsync 后跳过目录 fsync。
  if (process.platform !== 'win32') {
    const dirFd = openSync(dirname(file), 'r');
    try { fsyncSync(dirFd); } finally { closeSync(dirFd); }
  }
}

export function archiveDecisionEvents(store: Store, sink: EventSink, opts: ArchiveOptions): ArchiveResult {
  const cutoff = resolveCutoff(opts);
  if (Date.parse(cutoff) > Date.now()) throw new Error('归档截止时间不能晚于现在');
  const rows = store.db.prepare('SELECT * FROM decision_events WHERE created_at <= ? ORDER BY seq ASC').all(cutoff) as Record<string, unknown>[];
  const file = opts.out ?? join(opts.home, 'archives', 'decision-events-' + cutoff.replace(/[:.]/g, '-') + '.jsonl');
  if (!opts.apply) return { cutoff, events: rows.length, file: null, applied: false };
  if (rows.length === 0) return { cutoff, events: 0, file: null, applied: true };

  mkdirSync(dirname(file), { recursive: true });
  // 先写盘并 fsync 文件与目录；任何失败都不会进入删除阶段。
  const lines = rows.map((r) => JSON.stringify({
    seq: Number(r.seq), kind: String(r.kind), aggregateId: String(r.aggregate_id),
    payload: JSON.parse(String(r.payload_json)), createdAt: String(r.created_at),
  })).join('\n') + '\n';
  writeArchiveFile(file, lines);

  const del = store.db.prepare('DELETE FROM decision_events WHERE seq = ?');
  store.db.exec('BEGIN IMMEDIATE');
  try {
    for (const r of rows) del.run(Number(r.seq));
    store.db.exec('COMMIT');
  } catch (err) {
    store.db.exec('ROLLBACK');
    throw err;
  }
  // 归档后清掉对应动作投影：它们可由剩余事件重建，避免指向已删除事件。
  store.db.prepare('DELETE FROM quorum_actions WHERE event_seq <= ?').run(Number(rows[rows.length - 1].seq));
  return { cutoff, events: rows.length, file, applied: true };
}

/** 把 JSONL 归档重新写入决策日志；同 seq 同内容幂等，冲突则拒绝。 */
export function replayArchiveFile(store: Store, sink: EventSink, file: string): ArchiveReplayResult {
  const rows = readArchiveFile(file);
  let inserted = 0;
  store.db.exec('BEGIN IMMEDIATE');
  try {
    const existingQuery = store.db.prepare('SELECT * FROM decision_events WHERE seq = ?');
    const insert = store.db.prepare('INSERT INTO decision_events (seq, kind, aggregate_id, payload_json, created_at) VALUES (?, ?, ?, ?, ?)');
    for (const row of rows) {
      const existing = existingQuery.get(row.seq) as Record<string, unknown> | undefined;
      if (existing) {
        const same = String(existing.kind) === row.kind
          && String(existing.aggregate_id) === row.aggregateId
          && String(existing.created_at) === row.createdAt
          && JSON.stringify(JSON.parse(String(existing.payload_json))) === JSON.stringify(row.payload);
        if (!same) throw new Error('归档事件序号冲突: ' + row.seq);
        continue;
      }
      insert.run(row.seq, row.kind, row.aggregateId, JSON.stringify(row.payload), row.createdAt);
      inserted++;
    }
    store.db.exec('COMMIT');
  } catch (err) {
    store.db.exec('ROLLBACK');
    throw err;
  }
  return { file, events: rows.length, inserted };
}

/** 校验归档文件可读且是合法 JSONL（供 verify/doctor 使用）。 */
export function verifyArchiveFile(file: string): { lines: number } {
  return { lines: readArchiveFile(file).length };
}
