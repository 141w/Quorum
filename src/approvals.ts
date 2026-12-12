/**
 * 审批令牌：把 pending_request 的问题变成一个短期、一次性、可审计的答案入口。
 *
 * 用途：移动端/外部审批页不需要持有 Agent token，只拿这个短期令牌回答问题。
 * 边界：
 * - token 只存 sha256，不存明文；默认 15 分钟过期。
 * - 首答生效：UPDATE ... WHERE status='pending'，并发下只有一个成功。
 * - 同一任务新建令牌会吊销旧令牌；任务被代答/取消时也吊销。
 */
import { createHash, randomBytes } from 'node:crypto';
import type { Store } from './store.js';
import { HubError } from './router.js';

const DEFAULT_TTL_S = 900;

export interface Approval {
  token: string;
  taskId: string;
  question: unknown;
  expiresAt: string;
}

function ensureTable(store: Store): void {
  store.db.exec(`CREATE TABLE IF NOT EXISTS approvals (
    token_hash TEXT PRIMARY KEY,
    task_id TEXT NOT NULL,
    question_json TEXT,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    status TEXT NOT NULL,
    answered_by TEXT,
    answer TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_approvals_task ON approvals(task_id, status);`);
}

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function revokeApprovals(store: Store, taskId: string): number {
  ensureTable(store);
  const info = store.db.prepare("UPDATE approvals SET status = 'revoked' WHERE task_id = ? AND status = 'pending'").run(taskId);
  return Number(info.changes);
}

export function createApproval(store: Store, taskId: string, question: unknown, ttlS = DEFAULT_TTL_S): Approval {
  ensureTable(store);
  revokeApprovals(store, taskId);
  const token = 'apv1.' + randomBytes(24).toString('hex');
  const now = Date.now();
  const expiresAt = new Date(now + Math.max(60, ttlS) * 1000).toISOString();
  store.db.prepare('INSERT INTO approvals (token_hash, task_id, question_json, created_at, expires_at, status) VALUES (?, ?, ?, ?, ?, ?)')
    .run(hashToken(token), taskId, question == null ? null : JSON.stringify(question), new Date(now).toISOString(), expiresAt, 'pending');
  return { token, taskId, question, expiresAt };
}

export interface ApprovalView {
  status: 'pending' | 'answered' | 'revoked' | 'expired';
  taskId: string;
  question: unknown;
  expiresAt: string;
  answeredBy: string | null;
  answer: string | null;
}

export function peekApproval(store: Store, token: string): ApprovalView {
  ensureTable(store);
  const row = store.db.prepare('SELECT * FROM approvals WHERE token_hash = ?').get(hashToken(token)) as Record<string, unknown> | undefined;
  if (!row) throw new HubError('审批令牌不存在', 'approval_not_found', 404);
  let status = String(row.status) as ApprovalView['status'];
  if (status === 'pending' && String(row.expires_at) <= new Date().toISOString()) status = 'expired';
  return {
    status, taskId: String(row.task_id),
    question: row.question_json == null ? null : JSON.parse(String(row.question_json)),
    expiresAt: String(row.expires_at),
    answeredBy: row.answered_by == null ? null : String(row.answered_by),
    answer: row.answer == null ? null : String(row.answer),
  };
}

export function redeemApproval(store: Store, token: string, answer: string, answeredBy = 'approval'): { taskId: string; question: unknown } {
  const body = String(answer ?? '').trim();
  if (!body) throw new HubError('answer 不能为空', 'empty_answer', 400);
  const view = peekApproval(store, token);
  if (view.status === 'answered') throw new HubError('审批已被回答', 'approval_used', 409);
  if (view.status === 'revoked') throw new HubError('审批已吊销', 'approval_revoked', 410);
  if (view.status === 'expired') throw new HubError('审批已过期', 'approval_expired', 410);
  const info = store.db.prepare("UPDATE approvals SET status = 'answered', answered_by = ?, answer = ? WHERE token_hash = ? AND status = 'pending'")
    .run(answeredBy, body.slice(0, 20000), hashToken(token));
  if (Number(info.changes) === 0) throw new HubError('审批已被回答', 'approval_used', 409);
  return { taskId: view.taskId, question: view.question };
}
