/**
 * 审计事件签名与内容 ID。Ed25519 覆盖事件批的 canonical JSON。
 */
import { createHash, createPrivateKey, createPublicKey, sign, verify } from 'node:crypto';

export interface AuditEvent {
  at?: string;
  event?: string;
  keyId?: string;
  fingerprint?: string;
  previousFingerprint?: string;
  id?: string;
}

export interface AuditSignature {
  algorithm: 'ed25519';
  value: string;
}

/** 稳定事件 ID：排除 id 字段后做 SHA-256。 */
export function auditEventId(event: AuditEvent): string {
  const source = event as Record<string, unknown>;
  const copy: Record<string, unknown> = {};
  for (const key of Object.keys(source).sort()) {
    if (key !== 'id') copy[key] = source[key];
  }
  return createHash('sha256').update(JSON.stringify(copy)).digest('hex');
}

export function auditBatchPayload(events: AuditEvent[]): string {
  return JSON.stringify(events.map((event) => {
    const source = event as Record<string, unknown>;
    const copy: Record<string, unknown> = {};
    for (const key of Object.keys(source).sort()) {
      if (key !== 'signature') copy[key] = source[key];
    }
    return copy;
  }));
}

export function signAuditBatch(events: AuditEvent[], privateKeyPem: string): AuditSignature {
  const key = createPrivateKey(privateKeyPem);
  const value = sign(null, Buffer.from(auditBatchPayload(events)), key).toString('base64');
  return { algorithm: 'ed25519', value };
}

export function verifyAuditBatch(events: AuditEvent[], signature: AuditSignature, publicKeyPem: string): boolean {
  if (signature.algorithm !== 'ed25519') return false;
  try {
    return verify(null, Buffer.from(auditBatchPayload(events)), createPublicKey(publicKeyPem), Buffer.from(signature.value, 'base64'));
  } catch { return false; }
}

export function withAuditIds(events: AuditEvent[]): AuditEvent[] {
  return events.map((event) => ({ ...event, id: event.id ?? auditEventId(event) }));
}
