/**
 * 连接器出站回帖：把线程里的答复/提问签名 POST 回原平台。
 *
 * 设计边界：
 * - 只回投「入站请求显式带了 reply_ref 的线程」；普通线程不外发，避免把内部对话推给第三方。
 * - 与入站同一套 HMAC（timestamp + raw body），接收方可用同一 secret 校验。
 * - 失败不抛给调用方：写入 connector_outbox 后由重试逻辑兜底，绝不阻塞回合收尾。
 * - 只在 http(s) 上投递；DNS/超时都算失败并记录。
 */
import { createHash, createHmac, randomUUID } from 'node:crypto';
import type { Store } from './store.js';
import type { ConnectorConfig, Message } from './types.js';

export const OUTBOUND_TIMEOUT_MS = 8000;
export const MAX_OUTBOUND_ATTEMPTS = 5;
export const OUTBOUND_LEASE_MS = 30_000;
export const OUTBOUND_RETENTION_MS = 24 * 60 * 60 * 1000;
const OUTBOUND_CONCURRENCY = 4;
const readyStores = new WeakSet<Store>();
const activeFlushes = new WeakMap<Store, Promise<DeliverResult>>();

export interface OutboundPayload {
  connectorId: string;
  replyRef: string;
  threadId: string;
  kind: 'answer' | 'question' | 'note';
  text: string;
  agentId: string;
  createdAt: string;
}

interface OutboxRow {
  id: string;
  connector_id: string;
  payload_json: string;
  attempts: number;
  claim_token: string | null;
}

class ReplyRefConflictError extends Error {}

function warn(message: string, err: unknown): void {
  console.warn('[agent-hub] 连接器出站失败: ' + message + ': ' + String(err instanceof Error ? err.message : err));
}

function ensureTables(store: Store): void {
  if (readyStores.has(store)) return;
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
    created_at TEXT NOT NULL,
    claimed_at TEXT,
    claim_token TEXT,
    dead_lettered_at TEXT
  );`);
  store.db.exec('CREATE INDEX IF NOT EXISTS idx_connector_outbox_pending ON connector_outbox(done_at, created_at);');
  const columns = new Set((store.db.prepare('PRAGMA table_info(connector_outbox)').all() as Array<{ name: string }>).map((r) => r.name));
  for (const [name, ddl] of [['claimed_at', 'TEXT'], ['claim_token', 'TEXT'], ['dead_lettered_at', 'TEXT']] as const) {
    if (columns.has(name)) continue;
    try { store.db.exec('ALTER TABLE connector_outbox ADD COLUMN ' + name + ' ' + ddl); }
    catch (err) { if (!/duplicate column/i.test(String(err))) throw err; }
  }
  const now = new Date().toISOString();
  store.db.prepare("UPDATE connector_outbox SET done_at = ?, dead_lettered_at = ?, payload_json = '' WHERE done_at IS NULL AND attempts >= ?")
    .run(now, now, MAX_OUTBOUND_ATTEMPTS);
  readyStores.add(store);
}

/** 记录「这条线程的答复要回到哪个连接器 / 哪个引用」；绑定后不可改绑。 */
export function bindReplyRef(
  store: Store,
  threadId: string,
  connectorId: string,
  replyRef: string,
  since = new Date().toISOString(),
): boolean {
  try {
    ensureTables(store);
    const info = store.db.prepare('INSERT OR IGNORE INTO connector_reply_refs (thread_id, connector_id, reply_ref, created_at) VALUES (?, ?, ?, ?)')
      .run(threadId, connectorId, replyRef, since);
    if (Number(info.changes) > 0) return true;
    const existing = getReplyRef(store, threadId);
    if (existing && existing.connectorId !== connectorId) throw new ReplyRefConflictError('线程已绑定到另一个连接器: ' + threadId);
    return false;
  } catch (err) {
    if (err instanceof ReplyRefConflictError) throw err;
    warn('reply_ref 绑定失败', err);
    return false;
  }
}

export function getReplyRef(store: Store, threadId: string): { connectorId: string; replyRef: string; createdAt: string } | null {
  try {
    ensureTables(store);
    const r = store.db.prepare('SELECT connector_id, reply_ref, created_at FROM connector_reply_refs WHERE thread_id = ?').get(threadId) as { connector_id: string; reply_ref: string; created_at: string } | undefined;
    return r ? { connectorId: String(r.connector_id), replyRef: String(r.reply_ref), createdAt: String(r.created_at) } : null;
  } catch (err) {
    warn('reply_ref 读取失败', err);
    return null;
  }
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

function enqueue(store: Store, payload: OutboundPayload, id: string): boolean {
  ensureTables(store);
  const info = store.db.prepare('INSERT OR IGNORE INTO connector_outbox (id, connector_id, thread_id, payload_json, attempts, created_at) VALUES (?, ?, ?, ?, 0, ?)')
    .run(id, payload.connectorId, payload.threadId, JSON.stringify(payload), new Date().toISOString());
  return Number(info.changes) > 0;
}

export interface DeliverResult {
  attempted: number;
  delivered: number;
  failed: number;
}

function failAttempt(store: Store, row: OutboxRow, err: unknown): false {
  const message = String(err instanceof Error ? err.message : err).slice(0, 300);
  const now = new Date().toISOString();
  store.db.prepare(`UPDATE connector_outbox SET
    attempts = attempts + 1, last_error = ?, claimed_at = NULL, claim_token = NULL,
    done_at = CASE WHEN attempts + 1 >= ? THEN ? ELSE NULL END,
    dead_lettered_at = CASE WHEN attempts + 1 >= ? THEN ? ELSE NULL END,
    payload_json = CASE WHEN attempts + 1 >= ? THEN '' ELSE payload_json END
    WHERE id = ? AND claim_token = ?`)
    .run(message, MAX_OUTBOUND_ATTEMPTS, now, MAX_OUTBOUND_ATTEMPTS, now, MAX_OUTBOUND_ATTEMPTS, row.id, row.claim_token);
  return false;
}

/** 真正投递一条；失败累计 attempts，超过上限进死信并抹掉载荷。 */
async function deliver(store: Store, connectors: ConnectorConfig[], row: OutboxRow): Promise<boolean> {
  let timer: NodeJS.Timeout | undefined;
  try {
    const connector = connectors.find((c) => c.id === row.connector_id);
    if (!connector?.replyUrl) return failAttempt(store, row, '连接器未配置 replyUrl');
    const payload = JSON.parse(row.payload_json) as OutboundPayload;
    const raw = JSON.stringify(payload);
    const headers = { ...signOutbound(connector.secret, raw), 'Idempotency-Key': row.id };
    const controller = new AbortController();
    timer = setTimeout(() => controller.abort(), OUTBOUND_TIMEOUT_MS);
    const res = await fetch(connector.replyUrl, { method: 'POST', headers, body: raw, signal: controller.signal });
    if (!res.ok) return failAttempt(store, row, 'HTTP ' + res.status);
    store.db.prepare('UPDATE connector_outbox SET done_at = ?, last_error = NULL, claimed_at = NULL, claim_token = NULL WHERE id = ? AND claim_token = ?')
      .run(new Date().toISOString(), row.id, row.claim_token);
    return true;
  } catch (err) {
    return failAttempt(store, row, err);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function claimRows(store: Store, batch: number): OutboxRow[] {
  const now = new Date().toISOString();
  const leaseCutoff = new Date(Date.now() - OUTBOUND_LEASE_MS).toISOString();
  const token = randomUUID();
  return store.db.prepare(`UPDATE connector_outbox SET claimed_at = ?, claim_token = ?
    WHERE id IN (
      SELECT id FROM connector_outbox
      WHERE done_at IS NULL AND attempts < ? AND (claimed_at IS NULL OR claimed_at <= ?)
      ORDER BY created_at ASC LIMIT ?
    ) AND done_at IS NULL AND attempts < ? AND (claimed_at IS NULL OR claimed_at <= ?)
    RETURNING *`).all(now, token, MAX_OUTBOUND_ATTEMPTS, leaseCutoff, batch, MAX_OUTBOUND_ATTEMPTS, leaseCutoff) as unknown as OutboxRow[];
}

async function drainOutbound(store: Store, connectors: ConnectorConfig[], batch: number): Promise<DeliverResult> {
  const out: DeliverResult = { attempted: 0, delivered: 0, failed: 0 };
  try {
    ensureTables(store);
    const cutoff = new Date(Date.now() - OUTBOUND_RETENTION_MS).toISOString();
    store.db.prepare('DELETE FROM connector_outbox WHERE done_at IS NOT NULL AND done_at < ?').run(cutoff);
    const rows = claimRows(store, Math.max(1, Math.min(500, Math.floor(batch) || 10)));
    let next = 0;
    const worker = async (): Promise<void> => {
      while (next < rows.length) {
        const row = rows[next++];
        out.attempted++;
        try {
          if (await deliver(store, connectors, row)) out.delivered++;
          else out.failed++;
        } catch (err) {
          out.failed++;
          warn('投递状态写入失败', err);
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(OUTBOUND_CONCURRENCY, rows.length) }, () => worker()));
  } catch (err) {
    warn('排空失败', err);
  }
  return out;
}

/** 排空待投递回帖；同一 Store 的并发调用共享同一批，避免重复 drain。 */
export function flushOutbound(store: Store, connectors: ConnectorConfig[], batch = 10): Promise<DeliverResult> {
  const running = activeFlushes.get(store);
  if (running) return running;
  const promise = drainOutbound(store, connectors, batch)
    .catch((err) => { warn('flush 异常', err); return { attempted: 0, delivered: 0, failed: 0 }; })
    .finally(() => { if (activeFlushes.get(store) === promise) activeFlushes.delete(store); });
  activeFlushes.set(store, promise);
  return promise;
}

/**
 * 绑定 reply_ref 时补扫线程里已有的消息：ask 可能等回合结束才返回，
 * 那样答案在绑定之前就已落库，钩子当时看不到绑定。
 */
export function enqueueExistingReplies(store: Store, connectors: ConnectorConfig[], threadId: string): number {
  try {
    const binding = getReplyRef(store, threadId);
    if (!binding) return 0;
    let n = 0;
    for (const m of store.listMessages(threadId)) {
      // 只补发本次入站之后产生的答复；不能把线程历史泄露给新 reply_ref。
      if (m.createdAt < binding.createdAt) continue;
      if (enqueueMessageReply(store, connectors, m)) n++;
    }
    return n;
  } catch (err) {
    warn('历史答复补发失败', err);
    return 0;
  }
}

/**
 * 消息落库后的出站钩子：只有绑定了 reply_ref 的线程才外发。
 * 返回是否入队（便于测试与日志）。
 */
export function enqueueMessageReply(store: Store, connectors: ConnectorConfig[], m: Message): boolean {
  try {
    if (m.source && m.source !== 'hub') return false; // 账本/同步回采不向第三方连接器重复外发
    const ref = getReplyRef(store, m.threadId);
    if (!ref) return false;
    const connector = connectors.find((c) => c.id === ref.connectorId);
    if (!connector?.replyUrl) return false;
    // 只回投 agent 的答复；question（入站用户自己的提问）与 note 都不回，避免回声。
    if (m.type !== 'answer') return false;
    const kind: OutboundPayload['kind'] = 'answer';
    const id = 'cout_' + createHash('sha256').update(m.threadId + '\0' + m.id).digest('hex');
    return enqueue(store, {
      connectorId: ref.connectorId, replyRef: ref.replyRef, threadId: m.threadId,
      kind, text: m.text, agentId: m.from, createdAt: m.createdAt,
    }, id);
  } catch (err) {
    warn('答复入队失败', err);
    return false;
  }
}
