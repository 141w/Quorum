/**
 * 会话级动态 Bearer 令牌（NEXT_PLAN Phase 4，借鉴 T3 Code McpSessionRegistry）。
 *
 * 与「每 Agent 一个静态 token」并存：静态 token 继续可用（已安装的 MCP 配置不失效），
 * 会话 token 额外绑定 (sub, parentThread, capabilities, exp)，服务端据此识别
 * 「谁、在哪个父线程、权限天花板是什么」，并支持空闲过期与短 TTL。
 *
 * 形态：qs1.<base64url(payload)>.<base64url(hmacSHA256(secret, header.payload))>
 * secret 落 <home>/session-secret（0600），重启后旧会话令牌全部失效（可接受：TTL 本身很短）。
 */
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { chmodSync, existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

export type Cap = 'read' | 'orchestrate' | 'submit' | 'write';

export const ALL_CAPS: Cap[] = ['read', 'orchestrate', 'submit', 'write'];

export interface SessionClaims {
  /** 签发对象（Agent id） */
  sub: string;
  /** 绑定的父线程；null 表示不限定 */
  thread: string | null;
  caps: Cap[];
  /** 签发时间（epoch 秒） */
  iat: number;
  /** 过期时间（epoch 秒） */
  exp: number;
  /** 令牌唯一 id，便于审计 */
  jti: string;
}

export interface IssueResult {
  token: string;
  expiresAt: string;
  capabilities: Cap[];
}

const TOKEN_PREFIX = 'qs1';
const DEFAULT_TTL_S = 900;
const MAX_TTL_S = 3600;

/** 进程内瞬时吊销集：只存哈希，不存 token 明文；重启后 secret 变化，旧 token 自然失效。 */
const revokedTokenHashes = new Set<string>();
/** secret 文件不可用时按 home 缓存，避免同进程刚签发的令牌立即失效。 */
const fallbackSecrets = new Map<string, Buffer>();

export function isCap(v: unknown): v is Cap {
  return typeof v === 'string' && (ALL_CAPS as string[]).includes(v);
}

/** 读取（不存在则创建）HMAC secret。创建失败时退到进程内随机值：会话令牌随重启失效，不致命。 */
export function sessionSecret(home: string): Buffer {
  const p = join(home, 'session-secret');
  try {
    if (existsSync(p)) {
      const raw = readFileSync(p, 'utf8').trim();
      if (raw.length >= 32) return Buffer.from(raw, 'utf8');
    }
    mkdirSync(home, { recursive: true });
    const fresh = randomBytes(32).toString('hex');
    writeFileSync(p, fresh + '\n', { mode: 0o600 });
    try { chmodSync(p, 0o600); } catch { /* 文件系统不支持 */ }
    return Buffer.from(fresh, 'utf8');
  } catch {
    const cached = fallbackSecrets.get(home);
    if (cached) return Buffer.from(cached);
    const secret = randomBytes(32);
    fallbackSecrets.set(home, secret);
    return Buffer.from(secret);
  }
}

function b64url(buf: Buffer): string {
  return buf.toString('base64url');
}

function sign(secret: Buffer, data: string): string {
  return b64url(createHmac('sha256', secret).update(data).digest());
}

/** 低层：对任意 claims 签名（不校验 TTL）。测试与工具链用来构造「已过期」等边界令牌。 */
export function signClaims(home: string, claims: SessionClaims): string {
  const payload = b64url(Buffer.from(JSON.stringify(claims), 'utf8'));
  const data = TOKEN_PREFIX + '.' + payload;
  return data + '.' + sign(sessionSecret(home), data);
}

export function issueSession(
  home: string,
  input: { sub: string; thread?: string | null; capabilities?: Cap[]; ttlS?: number },
): IssueResult {
  const caps = (input.capabilities ?? ['read']).filter(isCap);
  const ttl = Math.max(60, Math.min(MAX_TTL_S, Math.round(input.ttlS ?? DEFAULT_TTL_S)));
  const now = Math.floor(Date.now() / 1000);
  const claims: SessionClaims = {
    sub: input.sub,
    thread: input.thread ?? null,
    caps: caps.length ? caps : ['read'],
    iat: now,
    exp: now + ttl,
    jti: randomBytes(8).toString('hex'),
  };
  const token = signClaims(home, claims);
  return { token, expiresAt: new Date(claims.exp * 1000).toISOString(), capabilities: claims.caps };
}

/** 立即吊销：只保存 sha256(token)，不打印/记录 token 本身。 */
export function revokeSession(token: string): void {
  if (!token) return;
  revokedTokenHashes.add(createHash('sha256').update(token, 'utf8').digest('hex'));
}

/** 验签 + 验期 + 吊销检查。任何一步不满足都返回 null（调用方按未授权处理）。 */
export function verifySession(home: string, token: string): SessionClaims | null {
  if (!token.startsWith(TOKEN_PREFIX + '.')) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const data = parts[0] + '.' + parts[1];
  const expected = sign(sessionSecret(home), data);
  const got = Buffer.from(parts[2]);
  const want = Buffer.from(expected);
  if (got.length !== want.length || !timingSafeEqual(got, want)) return null;
  if (revokedTokenHashes.has(createHash('sha256').update(token, 'utf8').digest('hex'))) return null;
  let claims: SessionClaims;
  try {
    const parsed = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    claims = parsed as SessionClaims;
  } catch {
    return null;
  }
  if (typeof claims.sub !== 'string' ||
      (claims.thread !== null && typeof claims.thread !== 'string') ||
      !Array.isArray(claims.caps) || !claims.caps.every(isCap) ||
      typeof claims.iat !== 'number' || !Number.isFinite(claims.iat) ||
      typeof claims.exp !== 'number' || !Number.isFinite(claims.exp) ||
      typeof claims.jti !== 'string') return null;
  if (claims.exp * 1000 <= Date.now()) return null;
  return claims;
}

/** 是否看起来像会话令牌（用于错误信息分流，不做信任判断） */
export function looksLikeSessionToken(token: string): boolean {
  return token.startsWith(TOKEN_PREFIX + '.');
}
