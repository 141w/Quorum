/**
 * 决策事件归档：把窗口外的 decision_events 导出成 JSONL 再从主库删除，控制日志无限增长。
 *
 * 设计边界：
 * - 默认 dry-run；只有显式 apply 才落盘并删除。
 * - 保留 command_receipts：幂等键不能随事件一起删，否则旧请求重放会重复执行。
 * - 保留 effect_outbox：未完成的副作用不能丢，pending 行继续由 worker 重试。
 * - 先写文件并 flush，再删库；写失败则不删。
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { Store } from './store.js';
import type { EventSink } from './event-sink.js';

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

export function archiveDecisionEvents(store: Store, sink: EventSink, opts: ArchiveOptions): ArchiveResult {
  const cutoff = resolveCutoff(opts);
  if (Date.parse(cutoff) > Date.now()) throw new Error('归档截止时间不能晚于现在');
  const rows = store.db.prepare('SELECT * FROM decision_events WHERE created_at <= ? ORDER BY seq ASC').all(cutoff) as Record<string, unknown>[];
  const file = opts.out ?? join(opts.home, 'archives', 'decision-events-' + cutoff.replace(/[:.]/g, '-') + '.jsonl');
  if (!opts.apply) return { cutoff, events: rows.length, file: null, applied: false };
  if (rows.length === 0) return { cutoff, events: 0, file: null, applied: true };

  mkdirSync(dirname(file), { recursive: true });
  // 先同步写盘：writeFileSync 保证失败时直接抛错，不会进入删除阶段。
  const lines = rows.map((r) => JSON.stringify({
    seq: Number(r.seq), kind: String(r.kind), aggregateId: String(r.aggregate_id),
    payload: JSON.parse(String(r.payload_json)), createdAt: String(r.created_at),
  })).join('\n') + '\n';
  writeFileSync(file, lines, { flag: 'wx' });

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

/** 校验归档文件可读且是合法 JSONL（供 verify/doctor 使用）。 */
export function verifyArchiveFile(file: string): { lines: number } {
  if (!existsSync(file)) throw new Error('归档文件不存在: ' + file);
  const text = readFileSync(file, 'utf8').trim();
  if (!text) return { lines: 0 };
  const lines = text.split('\n');
  for (const line of lines) JSON.parse(line);
  return { lines: lines.length };
}
