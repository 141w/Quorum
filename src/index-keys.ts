/**
 * 索引签名公钥信任库：$AGENT_HUB_HOME/plugin-index-keys.json（0600）。
 * keyId 由用户指定；公钥可以是 PEM 或 base64 DER。
 */
import { createHash, createPublicKey } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export interface IndexKey {
  keyId: string;
  publicKey: string;
  fingerprint: string;
  addedAt: string;
}

interface KeyFile {
  version: number;
  keys: IndexKey[];
}

export function indexKeysPath(home: string): string {
  return join(home, 'plugin-index-keys.json');
}

export function fingerprint(publicKey: string): string {
  const der = createPublicKey(publicKey).export({ format: 'der', type: 'spki' });
  return createHash('sha256').update(der).digest('hex');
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

export function addIndexKey(home: string, keyId: string, publicKey: string): IndexKey {
  if (!/^[a-zA-Z0-9._-]+$/.test(keyId)) throw new Error('keyId 非法: ' + keyId);
  let fp = '';
  try { fp = fingerprint(publicKey); } catch { throw new Error('公钥不是有效的 PEM/DER'); }
  const keys = loadIndexKeys(home).filter((k) => k.keyId !== keyId);
  const key: IndexKey = { keyId, publicKey, fingerprint: fp, addedAt: new Date().toISOString() };
  keys.push(key);
  saveIndexKeys(home, keys);
  return key;
}

export function removeIndexKey(home: string, keyId: string): boolean {
  const keys = loadIndexKeys(home);
  const next = keys.filter((k) => k.keyId !== keyId);
  if (next.length === keys.length) return false;
  saveIndexKeys(home, next);
  return true;
}

/** keyId 缺省时返回唯一/第一个密钥；调用方可用它做"签名 keyId 不匹配"检查。 */
export function resolveIndexKey(home: string, keyId?: string): IndexKey | undefined {
  const keys = loadIndexKeys(home);
  if (!keyId) return keys.length === 1 ? keys[0] : undefined;
  return keys.find((k) => k.keyId === keyId);
}
