#!/usr/bin/env node
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const dist = pathToFileURL(join(process.cwd(), 'dist') + '/');
const { Store } = await import(new URL('store.js', dist));
const { createApproval, peekApproval, redeemApproval, revokeApprovals } = await import(new URL('approvals.js', dist));

const now = new Date().toISOString();
const delegation = (id, status = 'running') => ({
  id, threadId: id, childThreadId: id + '-child', parentThreadId: null,
  fromAgent: 'human', toAgent: 'worker', role: 'general', isolation: 'shared', status,
  clientRequestId: null, sessionId: null, outputJson: null, outputError: null,
  worktreePath: null, pendingQuestionJson: JSON.stringify({ question: '继续吗？' }),
  outputSchemaJson: null, host: null, worktreeBase: null, tokensUsed: 0,
  createdAt: now, updatedAt: now,
});

const home = mkdtempSync(join(tmpdir(), 'quorum-approval-'));
const store = new Store(join(home, 'hub.db'));

// 任何断言失败都要关掉 SQLite 句柄并删除临时目录，否则本地/CI 失败会堆积残留。
try {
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

const apExpiryRace = createApproval(store, 'task_expiry_race', { q: 1 });
const expires = Date.now() + 60_000;
store.db.prepare("UPDATE approvals SET expires_at = ? WHERE task_id = 'task_expiry_race'").run(new Date(expires).toISOString());
const RealDate = Date;
let clock = expires - 1;
let ticksUntilAdvance = 0;
globalThis.Date = class extends RealDate {
  constructor(...args) {
    if (args.length) super(...args);
    else {
      // 固定时钟：只有显式放行后才推进，避免额外 peek 意外消耗刻度。
      if (ticksUntilAdvance > 0 && --ticksUntilAdvance === 0) clock = expires + 1;
      super(clock);
    }
  }
  static now() { return clock; }
};
try {
  clock = expires - 1;
  assert.equal(peekApproval(store, apExpiryRace.token).status, 'pending');
  // 第 1 次 new Date() 是 redeem 的预检（仍 pending），第 2 次是带 expires_at > now 的 UPDATE。
  ticksUntilAdvance = 2;
  assert.throws(() => redeemApproval(store, apExpiryRace.token, 'x'), (e) => e.code === 'approval_expired');
  assert.equal(peekApproval(store, apExpiryRace.token).status, 'expired');
} finally {
  globalThis.Date = RealDate;
}
console.log('PASS 预检 pending 后跨过期边界，原子 UPDATE 拒绝 redemption');

store.insertDelegation(delegation('task_atomic'));
const apAtomic = createApproval(store, 'task_atomic', { question: '继续吗？' });
assert.equal(store.getDelegation('task_atomic').pendingQuestionJson !== null, true);
redeemApproval(store, apAtomic.token, '继续', 'phone');
assert.equal(store.getDelegation('task_atomic').pendingQuestionJson, null);
assert.throws(() => createApproval(store, 'task_atomic', { question: '继续吗？' }), (e) => e.code === 'no_pending_question');
console.log('PASS token 回答与 pending 清理原子提交，清空后不能签发新 token');

store.insertDelegation(delegation('task_rollback'));
const apRollback = createApproval(store, 'task_rollback', { question: '继续吗？' });
assert.throws(() => store.transaction(() => {
  redeemApproval(store, apRollback.token, '继续', 'phone');
  const inside = peekApproval(store, apRollback.token);
  assert.equal(inside.status, 'answered');
  assert.equal(inside.answeredBy, 'phone');
  assert.equal(store.getDelegation('task_rollback').pendingQuestionJson, null);
  throw new Error('force rollback');
}), /force rollback/);
assert.equal(peekApproval(store, apRollback.token).status, 'pending');
assert.equal(store.getDelegation('task_rollback').pendingQuestionJson !== null, true);
console.log('PASS token 与 pending 的原子更新随事务一起回滚');

store.insertDelegation(delegation('task_cancel'));
const apCancel = createApproval(store, 'task_cancel', { question: '继续吗？' });
store.updateDelegation('task_cancel', { status: 'canceled' });
assert.equal(peekApproval(store, apCancel.token).status, 'revoked');
assert.throws(() => redeemApproval(store, apCancel.token, 'x'), (e) => e.code === 'approval_revoked');
console.log('PASS 任务取消立即撤销审批 token');

} finally {
  store.close();
  rmSync(home, { recursive: true, force: true });
}
console.log('approval-test: all passed');
