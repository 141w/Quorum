#!/usr/bin/env node
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const dist = pathToFileURL(join(process.cwd(), 'dist') + '/');
const { Orchestrator } = await import(new URL('orchestration.js', dist));
const { Store } = await import(new URL('store.js', dist));
const { defaultConfig, makeAgent } = await import(new URL('config.js', dist));

const home = mkdtempSync(join(tmpdir(), 'quorum-delegate-limits-'));
const budgetHome = mkdtempSync(join(tmpdir(), 'quorum-budget-'));
const store = new Store(join(home, 'hub.db'));
const budgetStore = new Store(join(budgetHome, 'hub.db'));

function makeDeps(cfg, targetStore = store) {
  const fakeWaker = {
    activeCount: () => 0,
    run: async () => ({ ok: true, text: 'ok', timedOut: false, exitCode: 0, elapsedMs: 1, stderrTail: '', tokensEstimated: 12, rawStdout: '' }),
    stopThread: () => 0,
    abortAll: () => ({ killed: 0, threads: 0 }),
  };
  return { home, getConfig: () => cfg, store: targetStore, router: {}, waker: fakeWaker, emit: () => {} };
}

const from = makeAgent({ id: 'human', runtime: 'human', role: 'human', wakeMode: 'manual' });
const target = makeAgent({
  id: 'worker', runtime: 'generic', wakeMode: 'consult',
  wake: { command: 'node', args: ['-e', ''], stdinPrompt: true, parse: 'raw' },
});
const seeded = (id, tokensUsed) => ({
  id, threadId: id, childThreadId: 'thr_' + id, parentThreadId: null,
  fromAgent: 'human', toAgent: 'worker', role: 'general', isolation: 'shared', status: 'completed',
  clientRequestId: null, sessionId: null, outputJson: null, outputError: null, worktreePath: null,
  pendingQuestionJson: null, tokensUsed, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
});

try {
  const rateCfg = defaultConfig(home);
  rateCfg.agents = [from, target];
  rateCfg.limits.ratePerMin = 1;
  rateCfg.limits.budgetTokens = 100000;
  const rateO = new Orchestrator(makeDeps(rateCfg));
  // 限流是滚动一分钟窗口，不是永久封锁：把 Date.now 推进到窗口之外，
  // 若限流器只会拒绝而不会放行，这条断言就会失败。
  const realNow = Date.now;
  let clockOffsetMs = 0;
  Date.now = () => realNow() + clockOffsetMs;
  try {
    await rateO.delegate(from, { to: 'worker', task: 'first', mode: 'async' });
    await assert.rejects(
      () => rateO.delegate(from, { to: 'worker', task: 'second', mode: 'async' }),
      (e) => e?.code === 'rate_limit',
    );
    clockOffsetMs = 61_000;
    const afterWindow = await rateO.delegate(from, { to: 'worker', task: 'after-window', mode: 'async' });
    assert.equal(typeof afterWindow.taskId, 'string');
  } finally {
    Date.now = realNow;
  }
  console.log('PASS delegate rate limit rejects second call and reopens after the one-minute window');

  const validCfg = defaultConfig(home);
  validCfg.agents = [from, target];
  validCfg.limits.ratePerMin = 1;
  validCfg.limits.budgetTokens = 100000;
  const validO = new Orchestrator(makeDeps(validCfg));
  // 断言稳定机器码而不是中文措辞：文案/本地化改动不应让这条行为断言失效。
  await assert.rejects(
    () => validO.delegate(from, { to: 'ghost', task: 'bad', mode: 'async' }),
    (e) => e?.code === 'agent_not_found',
  );
  await validO.delegate(from, { to: 'worker', task: 'valid', mode: 'async' });
  console.log('PASS invalid delegate does not consume rate quota');

  const budgetCfg = defaultConfig(home);
  budgetCfg.agents = [from, target];
  budgetCfg.limits.ratePerMin = 100;
  budgetCfg.limits.budgetTokens = 10;
  budgetStore.insertDelegation(seeded('task_old', 999));
  const budgetO = new Orchestrator(makeDeps(budgetCfg, budgetStore));
  await assert.rejects(
    () => budgetO.delegate(from, { to: 'worker', task: 'oversize', mode: 'async' }),
    (e) => e?.code === 'delegate_budget_limit',
  );
  console.log('PASS delegate budget limit rejects oversized cumulative usage');

  // 预算失败仍会写入 delegateWindow 时间戳；确认它不会吃掉后续合法委派的 rate 配额。
  const windowHome = mkdtempSync(join(tmpdir(), 'quorum-budget-window-'));
  const windowStore = new Store(join(windowHome, 'hub.db'));
  try {
    windowStore.insertDelegation(seeded('task_seeded', 8));
    const windowCfg = defaultConfig(home);
    windowCfg.agents = [from, target];
    windowCfg.limits.ratePerMin = 2;
    // estimateTokens('ok' + 'null') = 4，8 + 4 = 12 < 13；长任务仍超预算。
    windowCfg.limits.budgetTokens = 13;
    const windowO = new Orchestrator(makeDeps(windowCfg, windowStore));
    await assert.rejects(
      () => windowO.delegate(from, { to: 'worker', task: 'x'.repeat(40), mode: 'async' }),
      (e) => e?.code === 'delegate_budget_limit',
    );
    await windowO.delegate(from, { to: 'worker', task: 'ok', mode: 'async' });
  } finally {
    windowStore.close();
    rmSync(windowHome, { recursive: true, force: true });
  }
  console.log('PASS 预算超限留下的时间戳不阻塞后续合法委派');
} finally {
  store.close();
  budgetStore.close();
  rmSync(home, { recursive: true, force: true });
  rmSync(budgetHome, { recursive: true, force: true });
}
console.log('delegate-limits-test: all passed');
