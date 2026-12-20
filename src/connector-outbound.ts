/**
 * 连接器出站回帖：把线程里的答复/提问签名 POST 回原平台。
 *
 * 设计边界：
 * - 只回投「入站请求显式带了 reply_ref 的线程」；普通线程不外发，避免把内部对话推给第三方。
 * - 与入站同一套 HMAC（timestamp + raw body），接收方可用同一 secret 校验。
 * - 失败不抛给调用方：写入 connector_outbox 后由重试逻辑兜底，绝不阻塞回合收尾。
 * - 只在 http(s) 上投递；DNS/超时都算失败并记录。
 */
import { createHmac } from 'node:crypto';
import type { Store } from './store.js';
import type { ConnectorConfig, Message } from './types.js';

export const OUTBOUND_TIMEOUT_MS = 8000;
export const MAX_OUTBOUND_ATTEMPTS = 5;

export interface OutboundPayload {
  connectorId: string;
  replyRef: string;
  threadId: string;
  kind: 'answer' | 'question' | 'note';
  text: string;
  agentId: string;
  createdAt: string;
}

function ensureTables(store: Store): void {
  store.db.exec(`CREATE TABLE IF NOT EXISTS connector_reply_refs (
    thread_id TEXT PRIMARY KEY,
    connector_id TEXT NOT NULL,
    reply_ref TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS connector_outbox (
    id TEXT PRIMARY KEY,
    connector_id TEXT NOT NULL,
    thread_id TEXT NOT NULL,
    payload_json TEXT NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    done_at TEXT,
    last_error TEXT,
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_connector_outbox_pending ON connector_outbox(done_at, created_at);`);
}

/** 记录「这条线程的答复要回到哪个连接器 / 哪个引用」；绑定后不可改绑。 */
export function bindReplyRef(
  store: Store,
  threadId: string,
  connectorId: string,
  replyRef: string,
  since = new Date().toISOString(),
): boolean {
  ensureTables(store);
  const info = store.db.prepare('INSERT OR IGNORE INTO connector_reply_refs (thread_id, connector_id, reply_ref, created_at) VALUES (?, ?, ?, ?)')
    .run(threadId, connectorId, replyRef, since);
  if (Number(info.changes) > 0) return true;
  const existing = getReplyRef(store, threadId);
  if (existing && existing.connectorId !== connectorId) throw new Error('线程已绑定到另一个连接器: ' + threadId);
  return false;
}

export function getReplyRef(store: Store, threadId: string): { connectorId: string; replyRef: string; createdAt: string } | null {
  ensureTables(store);
  const r = store.db.prepare('SELECT connector_id, reply_ref, created_at FROM connector_reply_refs WHERE thread_id = ?').get(threadId) as { connector_id: string; reply_ref: string; created_at: string } | undefined;
  return r ? { connectorId: String(r.connector_id), replyRef: String(r.reply_ref), createdAt: String(r.created_at) } : null;
}

/** 签名出站请求体，接收方用同一 secret 校验。 */
export function signOutbound(secret: string, rawBody: string, nowMs = Date.now()): Record<string, string> {
  const ts = String(Math.floor(nowMs / 1000));
  const sig = createHmac('sha256', secret).update(ts + '.' + rawBody).digest('hex');
  return {
    'Content-Type': 'application/json',
    'X-Quorum-Timestamp': ts,
    'X-Quorum-Signature': 'sha256=' + sig,
    'X-Quorum-Event': 'connector.reply',
  };
}

function enqueue(store: Store, payload: OutboundPayload): string {
  ensureTables(store);
  const id = 'cout_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  store.db.prepare('INSERT INTO connector_outbox (id, connector_id, thread_id, payload_json, attempts, created_at) VALUES (?, ?, ?, ?, 0, ?)')
    .run(id, payload.connectorId, payload.threadId, JSON.stringify(payload), new Date().toISOString());
  return id;
}

export interface DeliverResult {
  attempted: number;
  delivered: number;
  failed: number;
}

/** 真正投递一条；失败累计 attempts，超过上限进死信（行保留）。 */
async function deliver(store: Store, connectors: ConnectorConfig[], row: { id: string; connectorId: string; payload: OutboundPayload; attempts: number }): Promise<boolean> {
  const connector = connectors.find((c) => c.id === row.connectorId);
  if (!connector?.replyUrl) {
    store.db.prepare('UPDATE connector_outbox SET attempts = attempts + 1, last_error = ? WHERE id = ?').run('连接器未配置 replyUrl', row.id);
    return false;
  }
  const raw = JSON.stringify(row.payload);
  const headers = signOutbound(connector.secret, raw);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), OUTBOUND_TIMEOUT_MS);
  try {
    const res = await fetch(connector.replyUrl, { method: 'POST', headers, body: raw, signal: controller.signal });
    if (!res.ok) {
      store.db.prepare('UPDATE connector_outbox SET attempts = attempts + 1, last_error = ? WHERE id = ?').run('HTTP ' + res.status, row.id);
      return false;
    }
    store.db.prepare('UPDATE connector_outbox SET done_at = ?, last_error = NULL WHERE id = ?').run(new Date().toISOString(), row.id);
    return true;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    store.db.prepare('UPDATE connector_outbox SET attempts = attempts + 1, last_error = ? WHERE id = ?').run(msg.slice(0, 300), row.id);
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/** 排空待投递回帖；batch 默认 10。 */
export async function flushOutbound(store: Store, connectors: ConnectorConfig[], batch = 10): Promise<DeliverResult> {
  ensureTables(store);
  const rows = store.db.prepare('SELECT * FROM connector_outbox WHERE done_at IS NULL AND attempts < ? ORDER BY created_at ASC LIMIT ?')
    .all(MAX_OUTBOUND_ATTEMPTS, batch) as Array<Record<string, unknown>>;
  const out: DeliverResult = { attempted: 0, delivered: 0, failed: 0 };
  for (const r of rows) {
    out.attempted++;
    const ok = await deliver(store, connectors, {
      id: String(r.id), connectorId: String(r.connector_id),
      payload: JSON.parse(String(r.payload_json)) as OutboundPayload, attempts: Number(r.attempts),
    });
    if (ok) out.delivered++; else out.failed++;
  }
  return out;
}

/**
 * 绑定 reply_ref 时补扫线程里已有的消息：ask 可能等回合结束才返回，
 * 那样答案在绑定之前就已落库，钩子当时看不到绑定。
 */
export function enqueueExistingReplies(store: Store, connectors: ConnectorConfig[], threadId: string): number {
  const binding = getReplyRef(store, threadId);
  if (!binding) return 0;
  let n = 0;
  for (const m of store.listMessages(threadId)) {
    // 只补发本次入站之后产生的答复；不能把线程历史泄露给新 reply_ref。
    if (m.createdAt < binding.createdAt) continue;
    if (enqueueMessageReply(store, connectors, m)) n++;
  }
  return n;
}

/**
 * 消息落库后的出站钩子：只有绑定了 reply_ref 的线程才外发。
 * 返回是否入队（便于测试与日志）。
 */
export function enqueueMessageReply(store: Store, connectors: ConnectorConfig[], m: Message): boolean {
  if (m.source && m.source !== 'hub') return false; // 账本/同步回采不向第三方连接器重复外发
  const ref = getReplyRef(store, m.threadId);
  if (!ref) return false;
  const connector = connectors.find((c) => c.id === ref.connectorId);
  if (!connector?.replyUrl) return false;
  // 只回投 agent 的答复；question（入站用户自己的提问）与 note 都不回，避免回声。
  if (m.type !== 'answer') return false;
  const kind: OutboundPayload['kind'] = 'answer';
  enqueue(store, {
    connectorId: ref.connectorId, replyRef: ref.replyRef, threadId: m.threadId,
    kind, text: m.text, agentId: m.from, createdAt: m.createdAt,
  });
  return true;
}
