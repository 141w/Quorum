#!/usr/bin/env node
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const dist = pathToFileURL(join(process.cwd(), 'dist') + '/');
const { Store } = await import(new URL('store.js', dist));
const { EventSink } = await import(new URL('event-sink.js', dist));
const { rebuildProjections } = await import(new URL('projection.js', dist));
const k = await import(new URL('event-kernel.js', dist));

const home = mkdtempSync(join(tmpdir(), 'quorum-projection-'));
const store = new Store(join(home, 'hub.db'));
const sink = new EventSink(store);

const d = {
  id: 'task_p1', threadId: 'task_p1', childThreadId: 'thr_p1', parentThreadId: null,
  fromAgent: 'human', toAgent: 'worker', role: 'general', isolation: 'shared', status: 'queued',
  clientRequestId: 'req-p1', sessionId: null, outputJson: null, outputError: null, worktreePath: null,
  pendingQuestionJson: '{"question":"continue?"}', host: 'local', worktreeBase: null, tokensUsed: 0,
  outputSchemaJson: '{"type":"object"}',
  createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
};
sink.commit(
  { commandId: 'cmd_p1', kind: 'delegate_task', aggregateId: 'task_p1', payload: {} },
  [k.delegateCreatedEvent(d)],
);
sink.commit(
  { commandId: 'cmd_p2', kind: 'delegate_task', aggregateId: 'task_p1', payload: {} },
  [k.delegateStatusEvent('delegate.completed', 'task_p1', { status: 'completed', tokensUsed: 42, updatedAt: '2026-01-02T00:00:00.000Z' })],
);

assert.equal(store.getDelegation('task_p1'), null, '事件写入不应自动投影');
console.log('PASS 事件写入不隐式建投影行');

store.insertThread({ id: 'thr_p1', fromAgent: 'human', toAgent: 'worker', title: 'stale', status: 'failed', hop: 1, tokensUsed: 0, resolution: '', createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' });
sink.commit(
  { commandId: 'cmd_msg_roundtrip', kind: 'thread.message', aggregateId: 'thr_p1', payload: {} },
  [k.threadMessageEvent({ id: 'msg_roundtrip', threadId: 'thr_p1', from: 'human', to: ['worker'], type: 'question', text: 'roundtrip', hop: 1, status: 'pending', externalId: 'ext_roundtrip', source: 'mcp-sync', createdAt: '2026-01-03T00:00:00.000Z' })],
);

let hookCalls = 0;
store.onMessageInserted = () => { hookCalls++; };
const r1 = rebuildProjections(store, sink, { reset: true });
assert.equal(hookCalls, 0, '重建期间不得触发消息埋点');
assert.equal(typeof store.onMessageInserted, 'function', '重建后必须恢复埋点');
console.log('PASS 重建期间抑制消息埋点且结束后恢复');
assert.equal(r1.replayed, 3);
assert.equal(r1.delegations, 1);
assert.equal(store.listMessages('thr_p1').some((message) => message.id === 'msg_roundtrip'), true);
assert.equal(store.getThread('thr_p1').status, 'completed');
console.log('PASS reset 恢复既有线程状态并重放消息');
const got = store.getDelegation('task_p1');
assert.equal(got.status, 'completed');
assert.equal(got.tokensUsed, 42);
assert.equal(got.pendingQuestionJson, d.pendingQuestionJson);
assert.equal(got.outputSchemaJson, d.outputSchemaJson);
assert.equal(store.getThread('thr_p1') !== null, true);
console.log('PASS 重放后委派状态与线程投影被还原');

store.updateThread('thr_p1', { sessionId: 'sess_keep', parentThreadId: 'thr_parent', workspaceId: 'ws_keep' });
rebuildProjections(store, sink, { reset: true });
const keptThread = store.getThread('thr_p1');
assert.equal(keptThread.sessionId, 'sess_keep');
assert.equal(keptThread.parentThreadId, 'thr_parent');
assert.equal(keptThread.workspaceId, 'ws_keep');
console.log('PASS reset 保留线程元数据');

rebuildProjections(store, sink, { reset: true });
const roundtrip = store.listMessages('thr_p1').find((message) => message.id === 'msg_roundtrip');
assert.equal(roundtrip.status, 'pending');
assert.equal(roundtrip.externalId, 'ext_roundtrip');
assert.equal(roundtrip.source, 'mcp-sync');
console.log('PASS 消息重放保留 status/externalId/source');

store.db.exec('DELETE FROM delegations; DELETE FROM threads;');
assert.equal(store.getDelegation('task_p1'), null);
const r2 = rebuildProjections(store, sink, { reset: false });
assert.equal(store.getDelegation('task_p1').status, 'completed');
assert.equal(r2.replayed, 3);
console.log('PASS 删除投影后可重建出同样结果');

const r3 = rebuildProjections(store, sink, { fromSeq: 9999 });
assert.equal(r3.replayed, 0);
assert.equal(store.getDelegation('task_p1').status, 'completed');
console.log('PASS fromSeq 之后无事件时不破坏现有投影');

const qaCmd = { commandId: 'cmd_qa1', kind: 'quorum.action', aggregateId: 'thr_q1', payload: {} };
sink.commit(qaCmd, [k.quorumActionEvent({ type: 'note', detail: '已在线程贴条', threadId: 'thr_q1' })]);
const ra = rebuildProjections(store, sink, { reset: false });
assert.equal(ra.quorumActions, 1, JSON.stringify(ra));
const acts = sink.listQuorumActions(10);
assert.equal(acts.length, 1);
assert.equal(acts.some((x) => x.action === 'note' && x.threadId === 'thr_q1'), true, JSON.stringify(acts));
console.log('PASS quorum.action 纳入投影并可查询');
const againA = rebuildProjections(store, sink, { reset: false });
assert.equal(sink.listQuorumActions(10).length, 1, '重复重建不得重复动作');
console.log('PASS 重复重建群主动作不重复');

const fromSeq = sink.listDecisionEvents().at(-1)?.seq ?? 0;
sink.commit(
  { commandId: 'cmd_msg_atomic', kind: 'thread.message', aggregateId: 'thr_atomic', payload: {} },
  [
    k.threadMessageEvent({ id: 'msg_atomic_1', threadId: 'thr_atomic', from: 'human', to: ['worker'], type: 'note', text: 'one', hop: 1, status: 'answered', createdAt: '2026-01-04T00:00:00.000Z' }),
    k.threadMessageEvent({ id: 'msg_atomic_2', threadId: 'thr_atomic', from: 'human', to: ['worker'], type: 'note', text: 'two', hop: 1, status: 'answered', createdAt: '2026-01-04T00:00:01.000Z' }),
  ],
);
const realInsertMessage = store.insertMessage.bind(store);
let insertCalls = 0;
store.insertMessage = (message) => {
  insertCalls++;
  if (insertCalls === 2) throw new Error('message replay boom');
  realInsertMessage(message);
};
const hook = () => {};
store.onMessageInserted = hook;
assert.throws(() => rebuildProjections(store, sink, { fromSeq }), /message replay boom/);
assert.equal(store.onMessageInserted, hook);
assert.equal(store.listMessages('thr_atomic').length, 0);
store.insertMessage = realInsertMessage;
console.log('PASS 消息重放失败时事务回滚并恢复 hook');

store.close();
rmSync(home, { recursive: true, force: true });
console.log('projection-test: all passed');
