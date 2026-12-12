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

console.log('event-kernel-test: all passed');
