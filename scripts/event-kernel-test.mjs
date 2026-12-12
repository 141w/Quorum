#!/usr/bin/env node
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { join } from 'node:path';

const dist = pathToFileURL(join(process.cwd(), 'dist') + '/');
const k = await import(new URL('event-kernel.js', dist));

assert.equal(k.decisionCommandId('delegate_task', 'task_1', 'req-1'), k.decisionCommandId('delegate_task', 'task_1', 'req-1'));
assert.notEqual(k.decisionCommandId('delegate_task', 'task_1', 'req-1'), k.decisionCommandId('delegate_task', 'task_1', 'req-2'));
console.log('PASS commandId 稳定且区分业务键');

assert.throws(() => k.assertDecisionEvents([]), /至少/);
assert.throws(() => k.assertDecisionEvents([{ kind: 'nope', aggregateId: 'a', payload: {} }]), /未知事件类型/);
assert.throws(() => k.assertDecisionEvents([{ kind: 'delegate.created', aggregateId: '', payload: {} }]), /aggregateId/);
assert.throws(() => k.assertDecisionEvents([{ kind: 'delegate.created', aggregateId: 'a', payload: [] }]), /payload/);
k.assertDecisionEvents([{ kind: 'delegate.created', aggregateId: 'a', payload: {} }]);
console.log('PASS 事件形状校验拒绝脏事件');

const d = {
  id: 'task_1', threadId: 'task_1', childThreadId: 'thr_1', parentThreadId: 'thr_parent',
  fromAgent: 'human', toAgent: 'worker', role: 'general', isolation: 'shared', status: 'queued',
  clientRequestId: 'req-1', sessionId: null, outputJson: null, outputError: null, worktreePath: null,
  pendingQuestionJson: null, host: 'local', worktreeBase: null, tokensUsed: 0,
  createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
};
const created = k.delegateCreatedEvent(d);
assert.equal(created.kind, 'delegate.created');
assert.equal(created.aggregateId, 'task_1');
assert.equal(created.payload.host, 'local');
assert.equal(created.payload.pendingQuestionJson, undefined);
console.log('PASS delegateCreatedEvent 快照字段完整且不含易变字段');

const st = k.delegateStatusEvent('delegate.completed', 'task_1', { status: 'completed', updatedAt: '2026-01-02T00:00:00.000Z' });
assert.equal(st.kind, 'delegate.completed');
assert.equal(st.payload.taskId, 'task_1');
console.log('PASS delegateStatusEvent 载荷正确');

const qa = k.quorumActionEvent({ type: 'note', detail: '已在线程贴条', threadId: 'thr_q1', extra: { message_id: 'msg_1' } });
assert.equal(qa.kind, 'quorum.action');
assert.equal(qa.aggregateId, 'thr_q1');
assert.equal(qa.payload.action, 'note');
assert.equal(qa.payload.message_id, 'msg_1');
const qa2 = k.quorumActionEvent({ type: 'escalate', detail: '已升级给人' });
assert.equal(qa2.aggregateId, 'quorum:escalate');
console.log('PASS quorumActionEvent 载荷与聚合 id 正确');

const tm = k.threadMessageEvent({
  id: 'msg_t1', threadId: 'thr_t1', from: 'human', to: ['worker'], type: 'question',
  text: 'hi', hop: 1, createdAt: '2026-01-01T00:00:00.000Z',
});
assert.equal(tm.kind, 'thread.message');
assert.equal(tm.aggregateId, 'thr_t1');
assert.equal(tm.payload.type, 'question');
assert.deepEqual(tm.payload.to, ['worker']);
console.log('PASS threadMessageEvent 载荷正确');

console.log('event-kernel-test: all passed');
