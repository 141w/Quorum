#!/usr/bin/env node
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const dist = pathToFileURL(join(process.cwd(), 'dist') + '/');
const { Store } = await import(new URL('store.js', dist));
const { EventSink } = await import(new URL('event-sink.js', dist));

const home = mkdtempSync(join(tmpdir(), 'quorum-eventsink-'));
const store = new Store(join(home, 'hub.db'));
const sink = new EventSink(store);

const createdEvent = (id) => ({
  kind: 'delegate.created', aggregateId: id, payload: {
    id, threadId: id, childThreadId: 'thr_' + id, fromAgent: 'human', toAgent: 'worker',
    role: 'general', isolation: 'shared', status: 'queued',
    createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
  },
});

const cmd = { commandId: 'cmd_test_1', kind: 'delegate_task', aggregateId: 'task_1', payload: {} };
const ev = [createdEvent('task_1')];

const first = sink.commit(cmd, ev);
assert.equal(first.receipt.status, 'accepted');
assert.equal(first.seqs.length, 1);
console.log('PASS 首次提交返回 accepted 且追加事件');

const again = sink.commit(cmd, ev);
assert.equal(again.receipt.status, 'replayed');
assert.equal(again.seqs.length, 0);
assert.equal(sink.countDecisionEvents(), 1);
console.log('PASS 重复 commandId 返回原回执且不重复追加');

assert.throws(() => sink.commit(
  { ...cmd, aggregateId: 'task_other' },
  [createdEvent('task_other')],
), /commandId 冲突/);
assert.equal(sink.countDecisionEvents(), 1);
console.log('PASS 复用 commandId 提交不同请求时拒绝冲突');

const orderedCmd = { commandId: 'cmd_ordered', kind: 'x', aggregateId: 'task_ordered', payload: { b: 2, a: 1 } };
sink.commit(orderedCmd, [createdEvent('task_ordered')]);
const orderedReplay = sink.commit({ ...orderedCmd, payload: { a: 1, b: 2 } }, [createdEvent('task_ordered')]);
assert.equal(orderedReplay.receipt.status, 'replayed');
console.log('PASS fingerprint 不受对象键顺序影响');

const badCmd = { commandId: 'cmd_test_2', kind: 'delegate_task', aggregateId: 'task_2', payload: {} };
assert.throws(() => sink.commit(badCmd, [createdEvent('task_2')], {
  project: () => { throw new Error('projection boom'); },
}), /projection boom/);
assert.equal(sink.getReceipt('cmd_test_2'), null);
assert.equal(sink.countDecisionEvents(), 2);
console.log('PASS 投影失败回滚事件与回执');

const effCmd = { commandId: 'cmd_test_3', kind: 'delegate_task', aggregateId: 'task_3', payload: {} };
const withEff = sink.commit(effCmd, [createdEvent('task_3')], {
  effects: [{ kind: 'wake.run', payload: { taskId: 'task_3' } }],
});
assert.equal(withEff.seqs.length, 1);
const pending = sink.listPendingEffects();
assert.equal(pending.length, 1);
assert.equal(pending[0].kind, 'wake.run');
sink.markEffectFailed(pending[0].id, 'boom');
assert.equal(sink.listPendingEffects()[0].attempts, 1);
sink.markEffectDone(pending[0].id);
assert.equal(sink.listPendingEffects().length, 0);
console.log('PASS outbox 记录意图、累计失败次数、标记完成');

assert.throws(() => sink.commit({ commandId: 'cmd_test_4', kind: 'x', aggregateId: 'a', payload: {} }, []), /至少/);
console.log('PASS 空事件被拒绝');

store.close();
rmSync(home, { recursive: true, force: true });
console.log('event-sink-test: all passed');
