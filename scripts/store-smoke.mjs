#!/usr/bin/env node
/**
 * 存储冒烟：老库无新列可开、delegations CRUD、幂等唯一索引、thread session_id。
 * 运行：node scripts/store-smoke.mjs
 */
import { rmSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url)).replace(/\/$/, '');
const HOME = join(ROOT, '.store-smoke-home');

let failures = 0;
function check(name, cond, extra) {
  console.log((cond ? '  PASS ' : '  FAIL ') + name);
  if (!cond) { failures++; if (extra !== undefined) console.log('        -> ' + JSON.stringify(extra).slice(0, 300)); }
}

async function main() {
  rmSync(HOME, { recursive: true, force: true });
  mkdirSync(HOME, { recursive: true });
  const { Store } = await import(join(ROOT, 'dist', 'store.js'));
  const { EventSink } = await import(join(ROOT, 'dist', 'event-sink.js'));
  const { delegateCreatedEvent, decisionCommandId, threadMessageEvent } = await import(join(ROOT, 'dist', 'event-kernel.js'));

  console.log('1) 老库（无新列）打开不炸并自动迁移');
  // 先按老 schema 建库：只用 threads/messages/events/group_messages 四张表
  const { DatabaseSync } = await import('node:sqlite');
  const old = new DatabaseSync(join(HOME, 'hub.db'));
  old.exec(`
    CREATE TABLE threads (id TEXT PRIMARY KEY, from_agent TEXT, to_agent TEXT, title TEXT, status TEXT, hop INTEGER, tokens_used INTEGER, resolution TEXT, created_at TEXT, updated_at TEXT);
    CREATE TABLE messages (id TEXT PRIMARY KEY, thread_id TEXT, sender TEXT, recipients TEXT, type TEXT, text TEXT, context_json TEXT, hop INTEGER, status TEXT, created_at TEXT);
    CREATE TABLE events (seq INTEGER PRIMARY KEY AUTOINCREMENT, ts TEXT, kind TEXT, thread_id TEXT, agent_id TEXT, detail_json TEXT);
    CREATE TABLE group_messages (id TEXT PRIMARY KEY, sender TEXT, text TEXT, created_at TEXT);
    CREATE TABLE delegations (id TEXT PRIMARY KEY, thread_id TEXT NOT NULL, child_thread_id TEXT NOT NULL, parent_thread_id TEXT, from_agent TEXT NOT NULL, to_agent TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'general', isolation TEXT NOT NULL DEFAULT 'shared', status TEXT NOT NULL DEFAULT 'queued', client_request_id TEXT, session_id TEXT, output_json TEXT, output_error TEXT, worktree_path TEXT, pending_question_json TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
    INSERT INTO threads VALUES ('thr_old','a','b','老线程','completed',1,10,'ok','2026-01-01T00:00:00Z','2026-01-01T00:00:00Z');
    INSERT INTO delegations VALUES ('task_old','task_old','thr_old',NULL,'a','b','general','shared','queued','req-old',NULL,NULL,NULL,NULL,NULL,'2026-01-01T00:00:00Z','2026-01-01T00:00:00Z');
  `);
  old.close();

  const store = new Store(join(HOME, 'hub.db'));
  const oldThread = store.getThread('thr_old');
  check('老线程可读', oldThread !== null && oldThread.id === 'thr_old');
  check('老线程 sessionId 为 undefined（未写列）', oldThread.sessionId === undefined, oldThread.sessionId);
  const oldDelegation = store.getDelegation('task_old');
  check('老委派可读且新列使用默认值', oldDelegation?.id === 'task_old' && oldDelegation.outputSchemaJson === null && oldDelegation.host === null && oldDelegation.worktreeBase === null && oldDelegation.tokensUsed === 0, oldDelegation);
  const delegationColumns = store.db.prepare('PRAGMA table_info(delegations)').all().map((row) => row.name);
  check('老 delegations 表自动补齐新增列', ['output_schema_json', 'host', 'worktree_base', 'tokens_used'].every((column) => delegationColumns.includes(column)), delegationColumns);

  console.log('2) thread 新列可写可读');
  const t = { id: 'thr_new', fromAgent: 'a', toAgent: 'b', title: '新线程', status: 'working', hop: 1, tokensUsed: 0, resolution: '', createdAt: '2026-01-02T00:00:00Z', updatedAt: '2026-01-02T00:00:00Z', sessionId: 'sess_123', parentThreadId: 'thr_old' };
  store.insertThread(t);
  const got = store.getThread('thr_new');
  check('sessionId 落库', got.sessionId === 'sess_123', got.sessionId);
  check('parentThreadId 落库', got.parentThreadId === 'thr_old', got.parentThreadId);
  store.updateThread('thr_new', { sessionId: 'sess_456' });
  check('updateThread 可改 sessionId', store.getThread('thr_new').sessionId === 'sess_456');

  console.log('3) delegations CRUD 与幂等');
  const d = {
    id: 'task_1', threadId: 'thr_d1', childThreadId: 'thr_c1', parentThreadId: 'thr_new',
    fromAgent: 'a', toAgent: 'b', role: 'implementation', isolation: 'worktree', status: 'queued',
    clientRequestId: 'req-1', sessionId: null, outputJson: null, outputError: null,
    worktreePath: null, pendingQuestionJson: null, createdAt: '2026-01-03T00:00:00Z', updatedAt: '2026-01-03T00:00:00Z',
  };
  store.insertDelegation(d);
  check('getDelegation 命中', store.getDelegation('task_1')?.role === 'implementation');
  check('getDelegationByRequestId 命中', store.getDelegationByRequestId('a', 'req-1')?.id === 'task_1');
  check('不同发起方不串单', store.getDelegationByRequestId('z', 'req-1') === null);
  store.updateDelegation('task_1', { status: 'completed', outputJson: '{"findings":[]}', worktreePath: '/tmp/wt' });
  const d2 = store.getDelegation('task_1');
  check('updateDelegation 生效', d2.status === 'completed' && d2.outputJson === '{"findings":[]}' && d2.worktreePath === '/tmp/wt');
  let dupRejected = false;
  try {
    store.insertDelegation({ ...d, id: 'task_2' });
  } catch { dupRejected = true; }
  check('同一 (fromAgent, clientRequestId) 唯一索引拒绝重复', dupRejected);

  console.log('4) listDelegations');
  check('列表含新旧 2 条', store.listDelegations().length === 2);

  console.log('5) transaction 提交与回滚');
  const committed = store.transaction(() => {
    store.updateThread('thr_new', { sessionId: 'sess_committed' });
    return 'committed';
  });
  check('transaction 返回回调结果并提交', committed === 'committed' && store.getThread('thr_new').sessionId === 'sess_committed');
  let rolledBack = false;
  try {
    store.transaction(() => {
      store.updateThread('thr_new', { sessionId: 'sess_rolled_back' });
      throw new Error('rollback');
    });
  } catch { rolledBack = true; }
  check('transaction 异常时回滚', rolledBack && store.getThread('thr_new').sessionId === 'sess_committed');

  console.log('6) message observer 在最外层提交后执行');
  const sink = new EventSink(store);
  const observed = [];
  store.onMessageInserted = (message) => {
    observed.push(message.id);
    sink.commit(
      { commandId: decisionCommandId('thread.message', message.threadId, message.id), kind: 'thread.message', aggregateId: message.threadId, payload: { id: message.id } },
      [threadMessageEvent(message)],
    );
  };
  const committedMessage = { id: 'msg_commit', threadId: 'thr_new', from: 'a', to: ['b'], type: 'note', text: 'commit', context: null, hop: 1, status: 'answered', createdAt: '2026-01-04T00:00:00Z' };
  store.transaction(() => {
    store.insertMessage(committedMessage);
    check('事务内 observer 未执行', observed.length === 0, observed);
  });
  check('外层提交后 observer 执行且事件落库', observed.length === 1 && sink.countDecisionEvents() === 1, observed);
  const nestedMessage = { ...committedMessage, id: 'msg_nested', text: 'nested' };
  store.transaction(() => {
    store.transaction(() => store.insertMessage(nestedMessage));
    check('嵌套事务内 observer 仍未执行', observed.length === 1, observed);
  });
  check('嵌套事务统一在最外层提交后执行', observed.length === 2 && sink.countDecisionEvents() === 2, observed);
  const rolledBackMessage = { ...committedMessage, id: 'msg_rollback', text: 'rollback' };
  let observerRolledBack = false;
  try {
    store.transaction(() => {
      store.insertMessage(rolledBackMessage);
      throw new Error('rollback observer');
    });
  } catch { observerRolledBack = true; }
  check('回滚丢弃 observer 且不写事件', observerRolledBack && observed.length === 2 && sink.countDecisionEvents() === 2, observed);
  const nestedRollback = { ...committedMessage, id: 'msg_nested_rollback', text: 'nested rollback' };
  let nestedRolledBack = false;
  try {
    store.transaction(() => {
      store.insertMessage(nestedRollback);
      store.transaction(() => { throw new Error('nested rollback'); });
    });
  } catch { nestedRolledBack = true; }
  check('嵌套回滚丢弃后续 observer 与消息', nestedRolledBack && observed.length === 2 && store.listMessages('thr_new').every((message) => message.id !== 'msg_nested_rollback'), observed);
  store.onMessageInserted = null;

  console.log('7) deleteThread 级联决策事件与回执');
  store.insertThread({ id: 'thr_delete', fromAgent: 'a', toAgent: 'b', title: 'delete', status: 'completed', hop: 1, tokensUsed: 0, resolution: '', createdAt: '2026-01-05T00:00:00Z', updatedAt: '2026-01-05T00:00:00Z' });
  const deleteDelegation = { ...d, id: 'task_delete', threadId: 'task_delete', childThreadId: 'thr_delete', clientRequestId: 'req-delete' };
  store.insertDelegation(deleteDelegation);
  sink.commit(
    { commandId: decisionCommandId('delegate_task', 'task_delete', 'req-delete'), kind: 'delegate_task', aggregateId: 'task_delete', payload: {} },
    [delegateCreatedEvent(deleteDelegation)],
  );
  sink.commit(
    { commandId: decisionCommandId('thread.message', 'thr_delete', 'msg_delete'), kind: 'thread.message', aggregateId: 'thr_delete', payload: { id: 'msg_delete' } },
    [threadMessageEvent({ ...committedMessage, id: 'msg_delete', threadId: 'thr_delete', text: 'delete' })],
  );
  check('删除前决策事件存在', sink.countDecisionEvents() === 4);
  check('deleteThread 返回 true', store.deleteThread('thr_delete') === true);
  check('决策事件与回执已级联删除', sink.countDecisionEvents() === 2 && sink.getReceipt(decisionCommandId('delegate_task', 'task_delete', 'req-delete')) === null);
  check('派生任务已删除', store.getDelegation('task_delete') === null);

  store.close();
  console.log(failures === 0 ? '\nstore-smoke: 全部通过' : '\nstore-smoke: ' + failures + ' 项失败');
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err) => { console.error(err); process.exit(1); });
