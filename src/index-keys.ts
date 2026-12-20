/**
 * 索引签名公钥信任库：$AGENT_HUB_HOME/plugin-index-keys.json（0600）。
 * keyId 由用户指定；公钥可以是 PEM 或 base64 DER。
 */
import { createHash, createPublicKey } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, appendFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export interface IndexKey {
  keyId: string;
  publicKey: string;
  fingerprint: string;
  addedAt: string;
  expiresAt?: string;
  revoked?: boolean;
  revokedAt?: string;
  revokedReason?: string;
}

interface KeyFile {
  version: number;
  keys: IndexKey[];
}

export function indexKeysPath(home: string): string {
  return join(home, 'plugin-index-keys.json');
}

export function fingerprint(publicKey: string): string {
  const key = publicKey.includes('BEGIN PUBLIC KEY')
    ? createPublicKey(publicKey)
    : createPublicKey({ key: Buffer.from(publicKey, 'base64'), format: 'der', type: 'spki' });
  const der = key.export({ format: 'der', type: 'spki' });
  return createHash('sha256').update(der).digest('hex');
}

export function keyUsable(key: IndexKey, now = Date.now()): boolean {
  if (key.revoked) return false;
  if (key.expiresAt !== undefined) {
    const ts = Date.parse(key.expiresAt);
    if (!Number.isFinite(ts) || ts <= now) return false;
  }
  return true;
}

/** 只返回仍可用的 keyId→公钥；过期/吊销的密钥不参与验签。 */
export function usableKeyMap(home: string): Map<string, string> {
  return new Map(loadIndexKeys(home).filter((k) => keyUsable(k)).map((k) => [k.keyId, k.publicKey]));
}

export function revokeIndexKey(home: string, keyId: string, reason?: string): IndexKey {
  const keys = loadIndexKeys(home);
  const key = keys.find((k) => k.keyId === keyId);
  if (!key) throw new Error('keyId 不在信任库: ' + keyId);
  key.revoked = true;
  key.revokedAt = new Date().toISOString();
  key.revokedReason = reason ?? '';
  saveIndexKeys(home, keys);
  appendIndexAudit(home, { event: 'remove', keyId, fingerprint: key.fingerprint });
  return key;
}

export function loadIndexKeys(home: string): IndexKey[] {
  const path = indexKeysPath(home);
  if (!existsSync(path)) return [];
  try {
    const raw = JSON.parse(readFileSync(path, 'utf8')) as KeyFile;
    return Array.isArray(raw.keys) ? raw.keys : [];
  } catch { return []; }
}

export function saveIndexKeys(home: string, keys: IndexKey[]): void {
  mkdirSync(home, { recursive: true });
  const path = indexKeysPath(home);
  writeFileSync(path, JSON.stringify({ version: 1, keys }, null, 2) + '\n', { mode: 0o600 });
  chmodSync(path, 0o600);
}

export interface IndexKeyAudit {
  at: string;
  event: 'add' | 'replace' | 'remove' | 'rotate';
  keyId: string;
  fingerprint?: string;
  previousFingerprint?: string;
}

export function indexAuditPath(home: string): string {
  return join(home, 'plugin-index-keys-audit.jsonl');
}

export function appendIndexAudit(home: string, entry: Omit<IndexKeyAudit, 'at'>): void {
  mkdirSync(home, { recursive: true });
  const path = indexAuditPath(home);
  appendFileSync(path, JSON.stringify({ at: new Date().toISOString(), ...entry }) + '\n', { mode: 0o600 });
  chmodSync(path, 0o600);
}

export function loadIndexAudit(home: string): IndexKeyAudit[] {
  const path = indexAuditPath(home);
  if (!existsSync(path)) return [];
  const out: IndexKeyAudit[] = [];
  for (const line of readFileSync(path, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    try { out.push(JSON.parse(line) as IndexKeyAudit); } catch { /* 跳过坏行 */ }
  }
  return out;
}

export function rotateIndexKey(home: string, oldKeyId: string, newKeyId: string, publicKey: string): IndexKey {
  if (!/^[a-zA-Z0-9._-]+$/.test(newKeyId)) throw new Error('keyId 非法: ' + newKeyId);
  const keys = loadIndexKeys(home);
  const old = keys.find((k) => k.keyId === oldKeyId);
  if (!old) throw new Error('旧 keyId 不在信任库: ' + oldKeyId);
  let fp = '';
  try { fp = fingerprint(publicKey); } catch { throw new Error('公钥不是有效的 PEM/DER'); }
  const nextKey: IndexKey = { keyId: newKeyId, publicKey, fingerprint: fp, addedAt: new Date().toISOString() };
  const next = keys.filter((k) => k.keyId !== oldKeyId && k.keyId !== newKeyId);
  next.push(nextKey);
  saveIndexKeys(home, next);
  appendIndexAudit(home, { event: 'rotate', keyId: newKeyId, fingerprint: fp, previousFingerprint: old.fingerprint });
  return nextKey;
}

export function addIndexKey(home: string, keyId: string, publicKey: string, options: { expiresAt?: string } = {}): IndexKey {
  if (!/^[a-zA-Z0-9._-]+$/.test(keyId)) throw new Error('keyId 非法: ' + keyId);
  if (options.expiresAt !== undefined && !Number.isFinite(Date.parse(options.expiresAt))) {
    throw new Error('expiresAt 必须是合法日期: ' + options.expiresAt);
  }
  let fp = '';
  try { fp = fingerprint(publicKey); } catch { throw new Error('公钥不是有效的 PEM/DER'); }
  const all = loadIndexKeys(home);
  const existing = all.find((k) => k.keyId === keyId);
  const keys = all.filter((k) => k.keyId !== keyId);
  const key: IndexKey = { keyId, publicKey, fingerprint: fp, addedAt: new Date().toISOString(), ...(options.expiresAt ? { expiresAt: options.expiresAt } : {}) };
  keys.push(key);
  saveIndexKeys(home, keys);
  appendIndexAudit(home, { event: existing ? 'replace' : 'add', keyId, fingerprint: fp, previousFingerprint: existing?.fingerprint });
  return key;
}

export function removeIndexKey(home: string, keyId: string): boolean {
  const keys = loadIndexKeys(home);
  const next = keys.filter((k) => k.keyId !== keyId);
  if (next.length === keys.length) return false;
  saveIndexKeys(home, next);
  const removed = keys.find((k) => k.keyId === keyId);
  appendIndexAudit(home, { event: 'remove', keyId, fingerprint: removed?.fingerprint });
  return true;
}

/** keyId 缺省时返回唯一/第一个密钥；调用方可用它做"签名 keyId 不匹配"检查。 */
export function resolveIndexKey(home: string, keyId?: string): IndexKey | undefined {
  const keys = loadIndexKeys(home);
  if (!keyId) return keys.length === 1 ? keys[0] : undefined;
  return keys.find((k) => k.keyId === keyId);
}
