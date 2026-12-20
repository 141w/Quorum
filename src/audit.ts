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

const AUDIT_DOMAIN = 'quorum.audit.batch.v1\0';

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

function normalizedEvent(event: AuditEvent): Record<string, unknown> {
  const copy = { ...(event as Record<string, unknown>) };
  delete copy.signature;
  return canonicalize(copy) as Record<string, unknown>;
}

/** 稳定事件 ID：排除 id 字段后做 SHA-256。 */
export function auditEventId(event: AuditEvent): string {
  const copy = normalizedEvent(event);
  delete copy.id;
  return createHash('sha256').update(JSON.stringify(copy)).digest('hex');
}

export function auditBatchPayload(events: AuditEvent[]): string {
  return AUDIT_DOMAIN + JSON.stringify(events.map(normalizedEvent));
}

export function signAuditBatch(events: AuditEvent[], privateKeyPem: string): AuditSignature {
  const key = createPrivateKey(privateKeyPem);
  const value = sign(null, Buffer.from(auditBatchPayload(events)), key).toString('base64');
  return { algorithm: 'ed25519', value };
}

export function verifyAuditBatch(events: AuditEvent[], signature: AuditSignature, publicKeyPem: string): boolean {
  if (!signature || signature.algorithm !== 'ed25519') return false;
  try {
    return verify(null, Buffer.from(auditBatchPayload(events)), createPublicKey(publicKeyPem), Buffer.from(signature.value, 'base64'));
  } catch { return false; }
}

export function withAuditIds(events: AuditEvent[]): AuditEvent[] {
  return events.map((event) => ({ ...normalizedEvent(event), id: event.id ?? auditEventId(event) } as AuditEvent));
}
