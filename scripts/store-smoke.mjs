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

  console.log('1) 老库（无新列）打开不炸并自动迁移');
  // 先按老 schema 建库：只用 threads/messages/events/group_messages 四张表
  const { DatabaseSync } = await import('node:sqlite');
  const old = new DatabaseSync(join(HOME, 'hub.db'));
  old.exec(`
    CREATE TABLE threads (id TEXT PRIMARY KEY, from_agent TEXT, to_agent TEXT, title TEXT, status TEXT, hop INTEGER, tokens_used INTEGER, resolution TEXT, created_at TEXT, updated_at TEXT);
    CREATE TABLE messages (id TEXT PRIMARY KEY, thread_id TEXT, sender TEXT, recipients TEXT, type TEXT, text TEXT, context_json TEXT, hop INTEGER, status TEXT, created_at TEXT);
    CREATE TABLE events (seq INTEGER PRIMARY KEY AUTOINCREMENT, ts TEXT, kind TEXT, thread_id TEXT, agent_id TEXT, detail_json TEXT);
    CREATE TABLE group_messages (id TEXT PRIMARY KEY, sender TEXT, text TEXT, created_at TEXT);
    INSERT INTO threads VALUES ('thr_old','a','b','老线程','completed',1,10,'ok','2026-01-01T00:00:00Z','2026-01-01T00:00:00Z');
  `);
  old.close();

  const store = new Store(join(HOME, 'hub.db'));
  const oldThread = store.getThread('thr_old');
  check('老线程可读', oldThread !== null && oldThread.id === 'thr_old');
  check('老线程 sessionId 为 undefined（未写列）', oldThread.sessionId === undefined, oldThread.sessionId);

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
  check('列表含 1 条', store.listDelegations().length === 1);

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

  store.close();
  console.log(failures === 0 ? '\nstore-smoke: 全部通过' : '\nstore-smoke: ' + failures + ' 项失败');
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err) => { console.error(err); process.exit(1); });
