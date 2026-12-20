#!/usr/bin/env node
/** 任务执行图测试：派生边、root 过滤、调用方隔离、环与悬空 parent 终止。 */
import assert from 'node:assert/strict';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const dist = join(here, '..', 'dist');
const { Orchestrator } = await import('file://' + join(dist, 'orchestration.js'));

const d = (id, childThreadId, parentThreadId, from = 'a', to = 'b') => ({
  id, threadId: id, childThreadId, parentThreadId,
  fromAgent: from, toAgent: to, role: 'general', isolation: 'shared',
  status: 'completed', clientRequestId: null, sessionId: null,
  outputJson: null, outputError: null, worktreePath: null,
  pendingQuestionJson: null, createdAt: '2026-01-01', updatedAt: '2026-01-01',
});

let storeData = [];
const store = {
  listDelegations: () => storeData,
  getDelegation: (id) => storeData.find(x => x.id === id) ?? null,
  getThread: (id) => storeData.find((x) => x.childThreadId === id)
    ? { id, sessionId: null }
    : null,
  listMessages: () => [],
};
const orch = new Orchestrator({ home: '/tmp', getConfig: () => ({}), store, router: {}, waker: {}, emit: () => {} });

let failures = 0;
function check(name, fn) {
  try { fn(); console.log('  PASS ' + name); }
  catch (e) { console.log('  FAIL ' + name + ' — ' + e.message); failures++; }
}

check('全图返回 4 tasks / 2 edges', () => {
  storeData = [
    d('task-root', 'thr-root', null),
    d('task-child', 'thr-child', 'thr-root'),
    d('task-grand', 'thr-grand', 'thr-child'),
    d('task-other', 'thr-other', null),
  ];
  const g = orch.taskGraph();
  assert.equal(g.tasks.length, 4);
  assert.equal(g.edges.length, 2);
  assert.deepEqual(g.edges.find(e => e.to === 'task-child'), { from: 'task-root', to: 'task-child', type: 'delegated' });
});

check('root 过滤只保留根链', () => {
  const g = orch.taskGraph(undefined, 'task-root');
  assert.equal(g.tasks.some(t => t.taskId === 'task-other'), false);
  assert.equal(g.tasks.some(t => t.taskId === 'task-grand'), true);
});

check('callerId 过滤只返回自己参与的任务', () => {
  storeData = [
    d('mine', 'thr-mine', null, 'me', 'other'),
    d('theirs', 'thr-theirs', null, 'x', 'y'),
  ];
  const g = orch.taskGraph('me');
  assert.equal(g.tasks.length, 1);
  assert.equal(g.tasks[0].taskId, 'mine');
});

check('callerId 拒绝无关任务详情', () => {
  storeData = [
    d('mine', 'thr-mine', null, 'me', 'other'),
    d('theirs', 'thr-theirs', null, 'x', 'y'),
  ];
  assert.equal(orch.taskStatus('theirs', 'me'), null);
  assert.equal(orch.taskStatus('mine', 'me')?.taskId, 'mine');
});

check('未知 root 返回空图', () => {
  storeData = [d('task-root', 'thr-root', null)];
  const g = orch.taskGraph(undefined, 'nope');
  assert.equal(g.tasks.length, 0);
  assert.equal(g.edges.length, 0);
});

check('环路 parentThreadId 不死循环', () => {
  storeData = [
    d('t1', 'thr1', 'thr2'),
    d('t2', 'thr2', 'thr1'),
  ];
  const g = orch.taskGraph(undefined, 't1');
  assert.equal(g.tasks.length, 2); // 两者都可达
});

check('悬空 parentThreadId 不产生越界边', () => {
  storeData = [
    d('t1', 'thr1', null),
    d('t2', 'thr2', 'thr-missing'),
  ];
  const g = orch.taskGraph();
  assert.equal(g.edges.length, 0);
});

check('graph.parent 解析为 task id 而非 thread id', () => {
  storeData = [
    d('task-root', 'thr-root', null),
    d('task-child', 'thr-child', 'thr-root'),
  ];
  const st = orch.taskStatus('task-child');
  assert.equal(st.graph.parent, 'task-root');
  assert.deepEqual(st.graph.children, []);
});

if (failures) { console.error(failures + ' 项失败'); process.exit(1); }
console.log('task-graph-test: 全部通过');
