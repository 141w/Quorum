#!/usr/bin/env node
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const dist = pathToFileURL(join(process.cwd(), 'dist') + '/');
const { Store } = await import(new URL('store.js', dist));
const { EventSink } = await import(new URL('event-sink.js', dist));
const { archiveDecisionEvents, replayArchiveFile, verifyArchiveFile } = await import(new URL('event-archive.js', dist));
const { delegateCreatedEvent, delegateStatusEvent } = await import(new URL('event-kernel.js', dist));
const { rebuildProjections } = await import(new URL('projection.js', dist));

const home = mkdtempSync(join(tmpdir(), 'quorum-archive-'));
const store = new Store(join(home, 'hub.db'));
const sink = new EventSink(store);

const delegationEvent = (id) => delegateCreatedEvent({
  id, threadId: id, childThreadId: 'thr_' + id, parentThreadId: null,
  fromAgent: 'human', toAgent: 'worker', role: 'general', isolation: 'shared', status: 'queued',
  clientRequestId: 'req_' + id, sessionId: null, outputJson: null, outputError: null, worktreePath: null,
  pendingQuestionJson: null, host: null, worktreeBase: null, outputSchemaJson: null, tokensUsed: 0,
  createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
});

for (let i = 1; i <= 3; i++) {
  sink.commit(
    { commandId: 'cmd_a' + i, kind: 'delegate_task', aggregateId: 'task_a' + i, payload: {} },
    [delegationEvent('task_a' + i)],
  );
}
// 人为把前两条改成 10 天前，第三条保持现在。
store.db.exec("UPDATE decision_events SET created_at = '2020-01-01T00:00:00.000Z' WHERE seq <= 2");
assert.equal(sink.countDecisionEvents(), 3);

const dry = archiveDecisionEvents(store, sink, { home, keepDays: 7 });
assert.equal(dry.events, 2);
assert.equal(dry.file, null);
assert.equal(sink.countDecisionEvents(), 3);
console.log('PASS dry-run 只报告不删除');

assert.throws(() => archiveDecisionEvents(store, sink, { home, keepDays: 0 }), /keep-days/);
assert.throws(() => archiveDecisionEvents(store, sink, { home, before: 'not-a-date' }), /before/);
console.log('PASS 非法保留参数被拒绝');

const out = join(home, 'archives', 'old.jsonl');
const applied = archiveDecisionEvents(store, sink, { home, keepDays: 7, out, apply: true });
assert.equal(applied.events, 2);
assert.equal(applied.applied, true);
assert.equal(existsSync(out), true);
const lines = readFileSync(out, 'utf8').trim().split('\n');
assert.equal(lines.length, 2);
assert.equal(JSON.parse(lines[0]).kind, 'delegate.created');
assert.equal(sink.countDecisionEvents(), 1);
console.log('PASS apply 写 JSONL 并删除窗口外事件');

assert.equal(sink.getReceipt('cmd_a1')?.commandId, 'cmd_a1', '回执必须保留以维持幂等');
console.log('PASS 归档保留 command_receipts');

const again = archiveDecisionEvents(store, sink, { home, keepDays: 7, out: join(home, 'archives', 'again.jsonl'), apply: true });
assert.equal(again.events, 0);
console.log('PASS 再次归档无事件可归档');

assert.equal(verifyArchiveFile(out).lines, 2);
const replayed = replayArchiveFile(store, sink, out);
assert.equal(replayed.events, 2);
assert.equal(replayed.inserted, 2);
assert.equal(sink.countDecisionEvents(), 3);
const replayedAgain = replayArchiveFile(store, sink, out);
assert.equal(replayedAgain.inserted, 0);
assert.equal(sink.countDecisionEvents(), 3);
console.log('PASS 归档可幂等回放到决策日志');

const boundaryHome = mkdtempSync(join(tmpdir(), 'quorum-archive-boundary-'));
let boundaryStore;
try {
  boundaryStore = new Store(join(boundaryHome, 'hub.db'));
  const boundarySink = new EventSink(boundaryStore);
  const insert = boundaryStore.db.prepare('INSERT INTO decision_events (seq, kind, aggregate_id, payload_json, created_at) VALUES (?, ?, ?, ?, ?)');
  for (let i = 1; i <= 1001; i++) {
    const id = 'task_boundary_' + i;
    const event = delegateCreatedEvent({
      id, threadId: id, childThreadId: 'thr_' + id, parentThreadId: null,
      fromAgent: 'human', toAgent: 'worker', role: 'general', isolation: 'shared', status: 'queued',
      clientRequestId: 'req_' + id, sessionId: null, outputJson: null, outputError: null, worktreePath: null,
      pendingQuestionJson: null, host: null, worktreeBase: null, outputSchemaJson: null, tokensUsed: 0,
      createdAt: '2020-01-01T00:00:00.000Z', updatedAt: '2020-01-01T00:00:00.000Z',
    });
    insert.run(i, event.kind, event.aggregateId, JSON.stringify(event.payload), '2020-01-01T00:00:00.000Z');
  }
  const boundaryArchive = join(boundaryHome, 'archives', 'boundary.jsonl');
  assert.equal(archiveDecisionEvents(boundaryStore, boundarySink, { home: boundaryHome, keepDays: 7, out: boundaryArchive, apply: true }).events, 1001);
  assert.equal(replayArchiveFile(boundaryStore, boundarySink, boundaryArchive).inserted, 1001);
  boundarySink.commit(
    { commandId: 'cmd_boundary_live', kind: 'delegate_task', aggregateId: 'task_boundary_1', payload: {} },
    [delegateStatusEvent('delegate.completed', 'task_boundary_1', { status: 'completed', tokensUsed: 7, updatedAt: '2026-01-01T00:00:00.000Z' })],
  );
  assert.equal(rebuildProjections(boundaryStore, boundarySink, { reset: true }).replayed, 1002);
  boundaryStore.updateDelegation('task_boundary_1', { status: 'queued' });
  boundaryStore.db.exec("DELETE FROM delegations WHERE id = 'task_boundary_2'");
  const boundaryRebuild = rebuildProjections(boundaryStore, boundarySink, { reset: true });
  assert.equal(boundaryRebuild.replayed, 1002);
  assert.equal(boundaryRebuild.delegations, 1001);
  assert.equal(boundaryStore.getDelegation('task_boundary_1').status, 'completed');
  assert.equal(boundaryStore.getDelegation('task_boundary_2').status, 'queued');
  console.log('PASS 归档基线加实时事件可跨 1000 条分页重建投影');
} finally {
  boundaryStore?.close();
  rmSync(boundaryHome, { recursive: true, force: true });
}

store.close();
rmSync(home, { recursive: true, force: true });
console.log('event-archive-test: all passed');
