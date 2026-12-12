#!/usr/bin/env node
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const dist = pathToFileURL(join(process.cwd(), 'dist') + '/');
const { Store } = await import(new URL('store.js', dist));
const { createApproval, peekApproval, redeemApproval, revokeApprovals } = await import(new URL('approvals.js', dist));

const home = mkdtempSync(join(tmpdir(), 'quorum-approval-'));
const store = new Store(join(home, 'hub.db'));

const ap = createApproval(store, 'task_1', { question: '继续吗？' });
assert.match(ap.token, /^apv1\.[0-9a-f]+$/);
assert.equal(peekApproval(store, ap.token).status, 'pending');
console.log('PASS 创建后状态 pending');

const r = redeemApproval(store, ap.token, '继续', 'phone');
assert.equal(r.taskId, 'task_1');
assert.equal(peekApproval(store, ap.token).status, 'answered');
assert.equal(peekApproval(store, ap.token).answeredBy, 'phone');
console.log('PASS 首次回答生效并记录回答者');

assert.throws(() => redeemApproval(store, ap.token, '再来'), (e) => e.code === 'approval_used');
console.log('PASS 第二次回答被拒绝（首答生效）');

const ap2 = createApproval(store, 'task_2', { q: 1 });
assert.equal(revokeApprovals(store, 'task_2'), 1);
assert.throws(() => redeemApproval(store, ap2.token, 'x'), (e) => e.code === 'approval_revoked');
console.log('PASS 吊销后不能回答');

const ap3 = createApproval(store, 'task_3', { q: 3 });
store.db.prepare("UPDATE approvals SET expires_at = ? WHERE task_id = 'task_3'").run('2020-01-01T00:00:00.000Z');
assert.equal(peekApproval(store, ap3.token).status, 'expired');
assert.throws(() => redeemApproval(store, ap3.token, 'x'), (e) => e.code === 'approval_expired');
console.log('PASS 过期后不能回答');

assert.throws(() => peekApproval(store, 'apv1.nope'), (e) => e.code === 'approval_not_found');
console.log('PASS 未知令牌 404');

const ap4 = createApproval(store, 'task_4', { q: 4 });
const ap5 = createApproval(store, 'task_4', { q: 4 });
assert.throws(() => redeemApproval(store, ap4.token, 'x'), (e) => e.code === 'approval_revoked');
assert.equal(peekApproval(store, ap5.token).status, 'pending');
console.log('PASS 同一任务新建令牌会吊销旧令牌');

store.close();
rmSync(home, { recursive: true, force: true });
console.log('approval-test: all passed');
