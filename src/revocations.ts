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

export function canonicalRevocations(payload: RevocationPayload): string {
  return JSON.stringify({ schemaVersion: 1, plugins: payload.plugins, keys: payload.keys });
}

export function signRevocations(payload: RevocationPayload, privateKeyPem: string): RevocationSignature {
  const value = sign(null, Buffer.from(canonicalRevocations(payload)), createPrivateKey(privateKeyPem)).toString('base64');
  return { algorithm: 'ed25519', value };
}

export function verifyRevocations(payload: RevocationPayload, signature: RevocationSignature, publicKeyPem: string): boolean {
  if (signature.algorithm !== 'ed25519') return false;
  try {
    return verify(null, Buffer.from(canonicalRevocations(payload)), createPublicKey(publicKeyPem), Buffer.from(signature.value, 'base64'));
  } catch { return false; }
}
