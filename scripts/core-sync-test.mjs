#!/usr/bin/env node
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import { existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

// 不依赖预先存在的 dist：缺失或源码更新时先编译，避免空 checkout 直接跑 target 失败或测试旧 JS。
const root = process.cwd();
const distUrl = pathToFileURL(join(root, 'dist') + '/');
const distAudit = join(root, 'dist', 'audit.js');
const srcInputs = ['audit.ts', 'revocations.ts', 'session-extract.ts', 'util.ts', 'types.ts'];
const needsBuild = !existsSync(distAudit) || srcInputs.some((f) => {
  const p = join(root, 'src', f);
  return existsSync(p) && statSync(p).mtimeMs > statSync(distAudit).mtimeMs;
});
if (needsBuild) {
  const tsc = join(root, 'node_modules', 'typescript', 'bin', 'tsc');
  const built = spawnSync(process.execPath, [tsc, '-p', 'tsconfig.json'], { stdio: 'inherit' });
  if (built.status !== 0) throw new Error('core-sync-test: build failed');
}
const { auditBatchPayload, auditEventId, signAuditBatch, verifyAuditBatch, withAuditIds } = await import(new URL('audit.js', distUrl));
const { canonicalRevocations, signRevocations, verifyRevocations } = await import(new URL('revocations.js', distUrl));
const { buildHeadlessResumeArgs } = await import(new URL('session-extract.js', distUrl));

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
// 契约：canonical payload 删除每条事件的 signature；批次签名是唯一可信的签名，
// 逐事件 signature 值永远被忽略（不是"signature 字段不参与安全校验"的普遍规则）。
assert.equal(verifyAuditBatch([{ ...auditEvents[0], signature: { algorithm: 'ed25519', value: 'malicious' } }], auditSignature, publicPem), true);
assert.equal(auditBatchPayload(auditEvents).startsWith('quorum.audit.batch.v1\0'), true);
console.log('PASS audit 批次规范化、剔除逐事件 signature（批次签名唯一可信）与 domain separation');

// 内容敏感性：字段篡改必须同时改变 ID/payload，并让原签名失效。
const eventTampers = [
  ['at', '2026-12-21T00:00:00.000Z'],
  ['event', 'plugin.uninstall'],
  ['keyId', 'another-key'],
  ['fingerprint', 'forged'],
  ['previousFingerprint', 'forged-prev'],
  ['detail', { z: 999, a: { y: 2, b: 3 } }],
];
for (const [field, value] of eventTampers) {
  const changed = { ...auditEvents[0], [field]: value };
  assert.notEqual(auditEventId(changed), auditEvents[0].id, field + ' 篡改必须改变事件 ID');
  assert.equal(verifyAuditBatch([changed], auditSignature, publicPem), false, field + ' 篡改必须被批次签名拒绝');
}
assert.equal(verifyAuditBatch([...auditEvents, { ...auditEvents[0], id: 'injected' }], auditSignature, publicPem), false, '增加批次成员必须被拒绝');
assert.equal(verifyAuditBatch([], auditSignature, publicPem), false, '删除批次成员必须被拒绝');
console.log('PASS audit 字段/成员篡改改变 ID 且原签名失效');

const revocationA = { schemaVersion: 1, plugins: [{ id: 'demo', meta: { b: 2, a: 1 } }], keys: [{ keyId: 'key-1' }] };
const revocationB = { keys: [{ keyId: 'key-1' }], plugins: [{ meta: { a: 1, b: 2 }, id: 'demo' }], schemaVersion: 1 };
assert.equal(canonicalRevocations(revocationA), canonicalRevocations(revocationB));
const revocationSignature = signRevocations(revocationA, privatePem);
assert.equal(verifyRevocations(revocationB, revocationSignature, publicPem), true);
assert.equal(canonicalRevocations(revocationA).startsWith('quorum.revocations.v1\0'), true);
assert.throws(() => signRevocations({ ...revocationA, schemaVersion: 2 }, privatePem), /schemaVersion/);
assert.equal(verifyRevocations({ ...revocationA, schemaVersion: 2 }, revocationSignature, publicPem), false);
const revokedTampers = [
  { ...revocationA, plugins: [{ id: 'evil', meta: { b: 2, a: 1 } }] },
  { ...revocationA, keys: [{ keyId: 'evil' }] },
  { ...revocationA, plugins: [] },
  { ...revocationA, keys: [] },
];
for (const bad of revokedTampers) {
  assert.notEqual(canonicalRevocations(bad), canonicalRevocations(revocationA));
  assert.equal(verifyRevocations(bad, revocationSignature, publicPem), false);
}
console.log('PASS revocations 规范化、domain separation、schemaVersion 与内容篡改检测');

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
// 常规形态：真实 model 值必须保留，真实 --json 只出现一次。
assert.deepEqual(
  buildHeadlessResumeArgs(codex(['exec', '--model', 'gpt-5', '--json']), 'session-new'),
  ['exec', 'resume', '--json', '--model', 'gpt-5', 'session-new'],
);
// 边界形态：option/value 对出现在参数尾部时，值必须保留且会话 ID 追加在其后。
assert.deepEqual(
  buildHeadlessResumeArgs(codex(['exec', '--model', 'gpt-5']), 'session-new'),
  ['exec', 'resume', '--json', '--model', 'gpt-5', 'session-new'],
);
console.log('PASS Codex resume 保留 option/value 对并移除旧子命令/会话/重复 --json');

console.log('core-sync-test: all passed');
