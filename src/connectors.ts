/**
 * Bot / Webhook 连接器入口。
 *
 * 目标：让外部平台（Slack/GitHub/Linear 或自建服务）用共享密钥签名后触发 Agent，
 * 而不是把 Agent token 发给第三方。安全边界：
 * - HMAC 覆盖 timestamp + 原始 body，签名用 timingSafeEqual 比较。
 * - timestamp 偏移超过 5 分钟拒绝；同一 (connector, signature) 在窗口内只接受一次。
 * - connector 只能以预先配置的 Agent 身份执行 ask/delegate，不能提升权限。
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
import type { ConnectorConfig } from './types.js';

export const CONNECTOR_SKEW_S = 300;

/** 重放防护存储：默认进程内；Hub 用 SQLite 持久化，重启后仍能拒绝重放。 */
export interface ReplayGuard {
  has(key: string, nowMs: number): boolean;
  add(key: string, expiresAtMs: number): void;
}

const memoryReplay = new Map<string, number>();
export function pruneMemoryReplay(nowMs = Date.now()): number {
  let removed = 0;
  for (const [key, expiresAt] of memoryReplay) {
    if (expiresAt <= nowMs) { memoryReplay.delete(key); removed++; }
  }
  return removed;
}

// 唯一签名不会再次查询，不能只依赖 has() 顺手删除；定期清理避免进程内缓存无限增长。
setInterval(() => { pruneMemoryReplay(); }, 60_000).unref?.();

const memoryGuard: ReplayGuard = {
  has(key, nowMs) {
    const exp = memoryReplay.get(key);
    if (exp === undefined) return false;
    if (exp <= nowMs) { memoryReplay.delete(key); return false; }
    return true;
  },
  add(key, expiresAtMs) { memoryReplay.set(key, expiresAtMs); },
};

export interface ConnectorAuthResult {
  ok: boolean;
  status: number;
  error?: string;
}

/** 校验签名与时间窗。错误信息不区分“签名错”和“密钥错”，避免探测。 */
export function verifyConnectorRequest(
  connector: ConnectorConfig,
  headers: Record<string, string | string[] | undefined>,
  rawBody: string,
  nowMs = Date.now(),
  guard: ReplayGuard = memoryGuard,
): ConnectorAuthResult {
  const sigHeader = String(headers['x-quorum-signature'] ?? '');
  const tsHeader = String(headers['x-quorum-timestamp'] ?? '');
  if (!sigHeader || !tsHeader) return { ok: false, status: 401, error: '缺少签名头' };
  if (!sigHeader.startsWith('sha256=')) return { ok: false, status: 401, error: '签名格式错误' };
  const ts = Number(tsHeader);
  if (!Number.isFinite(ts)) return { ok: false, status: 401, error: '时间戳格式错误' };
  const nowS = Math.floor(nowMs / 1000);
  if (Math.abs(nowS - ts) > CONNECTOR_SKEW_S) return { ok: false, status: 401, error: '时间戳超出允许窗口' };

  const expected = createHmac('sha256', connector.secret).update(tsHeader + '.' + rawBody).digest('hex');
  const got = sigHeader.slice('sha256='.length);
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(got, 'utf8');
  if (a.length !== b.length || !timingSafeEqual(a, b)) return { ok: false, status: 401, error: '签名不匹配' };

  const replayKey = connector.id + ':' + got;
  if (guard.has(replayKey, nowMs)) return { ok: false, status: 409, error: '重放请求' };
  // 请求可能带有未来时间戳；重放记录必须覆盖签名时间窗的最后一秒。
  guard.add(replayKey, (ts + CONNECTOR_SKEW_S) * 1000 + 1);
  return { ok: true, status: 200 };
}

/** 生成签名头（测试与连接器客户端复用，避免两边算法漂移）。 */
export function signConnectorBody(secret: string, rawBody: string, nowMs = Date.now()): { 'x-quorum-timestamp': string; 'x-quorum-signature': string } {
  const ts = String(Math.floor(nowMs / 1000));
  const sig = createHmac('sha256', secret).update(ts + '.' + rawBody).digest('hex');
  return { 'x-quorum-timestamp': ts, 'x-quorum-signature': 'sha256=' + sig };
}
