#!/usr/bin/env node
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const dist = pathToFileURL(join(process.cwd(), 'dist') + '/');
const { Store } = await import(new URL('store.js', dist));
const { EventSink } = await import(new URL('event-sink.js', dist));
const { drainOnce, startEffectWorker, MAX_EFFECT_ATTEMPTS } = await import(new URL('effect-worker.js', dist));

const home = mkdtempSync(join(tmpdir(), 'quorum-effect-'));
const store = new Store(join(home, 'hub.db'));
const sink = new EventSink(store);

const createdEvent = (id) => ({
  kind: 'delegate.created', aggregateId: id, payload: {
    id, threadId: id, childThreadId: 'thr_' + id, fromAgent: 'human', toAgent: 'worker',
    role: 'general', isolation: 'shared', status: 'queued',
    createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
  },
});

sink.commit(
  { commandId: 'cmd_e1', kind: 'delegate_task', aggregateId: 'task_e1', payload: {} },
  [createdEvent('task_e1')],
  { effects: [{ kind: 'wake.run', payload: { taskId: 'task_e1' } }] },
);

let calls = 0;
const ok = await drainOnce(sink, { 'wake.run': () => { calls++; } });
assert.equal(ok.done, 1);
assert.equal(calls, 1);
assert.equal(sink.listPendingEffects().length, 0);
console.log('PASS 成功执行后标记完成且不再待执行');

sink.commit(
  { commandId: 'cmd_e2', kind: 'delegate_task', aggregateId: 'task_e2', payload: {} },
  [createdEvent('task_e2')],
  { effects: [{ kind: 'wake.run', payload: { taskId: 'task_e2' } }] },
);
const bad = await drainOnce(sink, { 'wake.run': () => { throw new Error('boom'); } });
assert.equal(bad.failed, 1);
assert.equal(sink.listPendingEffects().length, 1);
assert.equal(sink.listPendingEffects()[0].attempts, 1);
console.log('PASS 失败累计 attempts 且保留在 outbox');

for (let i = 1; i < MAX_EFFECT_ATTEMPTS; i++) {
  await drainOnce(sink, { 'wake.run': () => { throw new Error('boom'); } });
}
const pending = sink.listPendingEffects();
assert.equal(pending[0].attempts, MAX_EFFECT_ATTEMPTS);
const dead = await drainOnce(sink, { 'wake.run': () => { throw new Error('boom'); } });
assert.equal(dead.attempted, 0);
assert.equal(dead.deadLettered, 1);
assert.equal(sink.listPendingEffects().length, 1, 'outbox 行永不删除');
console.log('PASS 超过重试上限进入死信但行保留');

sink.commit(
  { commandId: 'cmd_e3', kind: 'quorum.review', aggregateId: 'q1', payload: {} },
  [{ kind: 'quorum.action', aggregateId: 'q1', payload: { action: 'note', detail: '' } }],
  { effects: [{ kind: 'quorum.action', payload: { action: 'note' } }] },
);
const skip = await drainOnce(sink, {});
assert.equal(skip.attempted, 0);
assert.equal(sink.listPendingEffects().length, 2);
console.log('PASS 无 handler 的意图跳过而非失败');

sink.commit(
  { commandId: 'cmd_e4', kind: 'delegate_task', aggregateId: 'task_e4', payload: {} },
  [createdEvent('task_e4')],
  { effects: [{ kind: 'wake.run', payload: { taskId: 'task_e4' } }] },
);
let release;
const gate = new Promise((resolve) => { release = resolve; });
let sharedCalls = 0;
const worker = startEffectWorker(sink, {
  'quorum.action': () => {},
  'wake.run': async () => { sharedCalls++; await gate; },
}, { intervalMs: 10_000, batch: 10 });
const firstDrain = worker.drainNow();
const secondDrain = worker.drainNow();
assert.equal(firstDrain, secondDrain);
await new Promise((resolve) => setImmediate(resolve));
assert.equal(sharedCalls, 1);
let stopped = false;
const stopping = worker.stop().then(() => { stopped = true; });
await Promise.resolve();
assert.equal(stopped, false);
release();
await stopping;
await firstDrain;
assert.equal(sharedCalls, 1);
console.log('PASS 所有 drain 共用 in-flight Promise 且 stop 等待');

const starvationHome = mkdtempSync(join(tmpdir(), 'quorum-effect-starvation-'));
try {
  const starvationStore = new Store(join(starvationHome, 'hub.db'));
  const starvationSink = new EventSink(starvationStore);
  const insert = starvationStore.db.prepare('INSERT INTO effect_outbox (id, event_seq, kind, payload_json, attempts, created_at) VALUES (?, 0, ?, ?, ?, ?)');
  for (let i = 0; i < 10; i++) {
    insert.run('eff_starve_' + i, i % 2 === 0 ? 'wake.run' : 'unknown.kind', '{}', i % 2 === 0 ? MAX_EFFECT_ATTEMPTS : 0, new Date(Date.now() + i).toISOString());
  }
  insert.run('eff_starve_valid', 'wake.run', '{}', 0, new Date(Date.now() + 1000).toISOString());
  // 批次上限：在终态/未知行之后放入 batch+1 条可执行效果，验证 LIMIT 真的生效。
  for (let i = 0; i < 10; i++) {
    insert.run('eff_batch_' + i, 'wake.run', '{}', 0, new Date(Date.now() + 2000 + i).toISOString());
  }
  let starvationCalls = 0;
  const starvation = await drainOnce(starvationSink, { 'wake.run': () => { starvationCalls++; } }, 10);
  assert.equal(starvationCalls, 10, 'batch=10 一次只应处理 10 条');
  assert.equal(starvation.done, 10);
  assert.equal(starvationSink.listRunnableEffects(50).length, 1, '第 11 条应留到下一次 drain');
  assert.equal(starvationSink.listPendingEffects().length, 11);
  console.log('PASS 终态/未知意图不占批次，且 batch=10 只处理 10 条留 1 条待下次');
  starvationStore.close();
} finally {
  rmSync(starvationHome, { recursive: true, force: true });
}

store.close();
rmSync(home, { recursive: true, force: true });
console.log('effect-worker-test: all passed');
