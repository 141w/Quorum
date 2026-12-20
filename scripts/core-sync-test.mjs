#!/usr/bin/env node
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { auditBatchPayload, auditEventId, signAuditBatch, verifyAuditBatch, withAuditIds } from '../dist/audit.js';
import { canonicalRevocations, signRevocations, verifyRevocations } from '../dist/revocations.js';
import { buildHeadlessResumeArgs } from '../dist/session-extract.js';

const { privateKey, publicKey } = generateKeyPairSync('ed25519');
const privatePem = privateKey.export({ format: 'pem', type: 'pkcs8' }).toString();
const publicPem = publicKey.export({ format: 'pem', type: 'spki' }).toString();

const eventA = { at: '2026-12-20T00:00:00.000Z', event: 'plugin.install', detail: { z: 1, a: { y: 2, b: 3 } } };
const eventB = { detail: { a: { b: 3, y: 2 }, z: 1 }, event: 'plugin.install', at: '2026-12-20T00:00:00.000Z' };
assert.equal(auditEventId(eventA), auditEventId(eventB));
console.log('PASS audit 事件 ID 递归规范化嵌套 key 顺序');

const auditEvents = withAuditIds([eventA]);
const auditSignature = signAuditBatch(auditEvents, privatePem);
assert.equal(verifyAuditBatch(withAuditIds([eventB]), auditSignature, publicPem), true);
assert.equal(verifyAuditBatch([{ ...auditEvents[0], signature: { algorithm: 'ed25519', value: 'malicious' } }], auditSignature, publicPem), true);
assert.equal(auditBatchPayload(auditEvents).startsWith('quorum.audit.batch.v1\0'), true);
console.log('PASS audit 批次递归规范化、剔除 signature 并带 domain separation');

const revocationA = { schemaVersion: 1, plugins: [{ id: 'demo', meta: { b: 2, a: 1 } }], keys: [{ keyId: 'key-1' }] };
const revocationB = { keys: [{ keyId: 'key-1' }], plugins: [{ meta: { a: 1, b: 2 }, id: 'demo' }], schemaVersion: 1 };
assert.equal(canonicalRevocations(revocationA), canonicalRevocations(revocationB));
const revocationSignature = signRevocations(revocationA, privatePem);
assert.equal(verifyRevocations(revocationB, revocationSignature, publicPem), true);
assert.equal(canonicalRevocations(revocationA).startsWith('quorum.revocations.v1\0'), true);
assert.throws(() => signRevocations({ ...revocationA, schemaVersion: 2 }, privatePem), /schemaVersion/);
assert.equal(verifyRevocations({ ...revocationA, schemaVersion: 2 }, revocationSignature, publicPem), false);
console.log('PASS revocations 递归规范化、domain separation 与 schemaVersion 校验');

assert.equal(verifyAuditBatch(auditEvents, revocationSignature, publicPem), false);
assert.equal(verifyRevocations(revocationA, auditSignature, publicPem), false);
console.log('PASS audit 与 revocation 签名不可跨协议复用');

const codex = (args) => ({ runtime: 'codex', wake: { command: 'codex', args } });
assert.deepEqual(
  buildHeadlessResumeArgs(codex(['exec', '--full-auto']), 'session-new'),
  ['exec', 'resume', '--json', '--full-auto', 'session-new'],
);
assert.deepEqual(
  buildHeadlessResumeArgs(codex(['exec', 'resume', 'session-old', '--json', '--model', 'resume', '--cd', 'exec', '--config', 'x=--json']), 'session-new'),
  ['exec', 'resume', '--json', '--model', 'resume', '--cd', 'exec', '--config', 'x=--json', 'session-new'],
);
assert.deepEqual(
  buildHeadlessResumeArgs(codex(['exec', '--model', '--json', '--oss']), 'session-new'),
  ['exec', 'resume', '--json', '--model', '--json', '--oss', 'session-new'],
);
console.log('PASS Codex resume 保留 option/value 对并移除旧子命令/会话/重复 --json');

console.log('core-sync-test: all passed');
