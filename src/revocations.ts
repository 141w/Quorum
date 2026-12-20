import { createPrivateKey, createPublicKey, sign, verify } from 'node:crypto';

export interface RevocationPayload {
  schemaVersion: 1;
  plugins: unknown[];
  keys: unknown[];
}

export interface RevocationSignature {
  algorithm: 'ed25519';
  keyId?: string;
  value: string;
}

const REVOCATION_DOMAIN = 'quorum.revocations.v1\0';

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value !== null && typeof value === 'object') {
    const source = value as Record<string, unknown>;
    const copy: Record<string, unknown> = {};
    for (const key of Object.keys(source).sort()) {
      if (source[key] !== undefined) copy[key] = canonicalize(source[key]);
    }
    return copy;
  }
  return value;
}

export function canonicalRevocations(payload: RevocationPayload): string {
  if (!payload || payload.schemaVersion !== 1) throw new Error('不支持的吊销列表 schemaVersion');
  if (!Array.isArray(payload.plugins) || !Array.isArray(payload.keys)) throw new Error('吊销列表 plugins/keys 必须是数组');
  return REVOCATION_DOMAIN + JSON.stringify(canonicalize({ schemaVersion: 1, plugins: payload.plugins, keys: payload.keys }));
}

export function signRevocations(payload: RevocationPayload, privateKeyPem: string): RevocationSignature {
  const value = sign(null, Buffer.from(canonicalRevocations(payload)), createPrivateKey(privateKeyPem)).toString('base64');
  return { algorithm: 'ed25519', value };
}

export function verifyRevocations(payload: RevocationPayload, signature: RevocationSignature, publicKeyPem: string): boolean {
  if (!signature || signature.algorithm !== 'ed25519') return false;
  try {
    return verify(null, Buffer.from(canonicalRevocations(payload)), createPublicKey(publicKeyPem), Buffer.from(signature.value, 'base64'));
  } catch { return false; }
}
