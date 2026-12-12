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
const store = new Store(join(home, 'hub.db'));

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

const rateCfg = defaultConfig(home);
rateCfg.agents = [from, target];
rateCfg.limits.ratePerMin = 1;
rateCfg.limits.budgetTokens = 100000;
const rateO = new Orchestrator(makeDeps(rateCfg));
await rateO.delegate(from, { to: 'worker', task: 'first', mode: 'async' });
await assert.rejects(
  () => rateO.delegate(from, { to: 'worker', task: 'second', mode: 'async' }),
  (e) => e?.code === 'rate_limit',
);
console.log('PASS delegate rate limit rejects second call');

const validCfg = defaultConfig(home);
validCfg.agents = [from, target];
validCfg.limits.ratePerMin = 1;
validCfg.limits.budgetTokens = 100000;
const validO = new Orchestrator(makeDeps(validCfg));
await assert.rejects(() => validO.delegate(from, { to: 'ghost', task: 'bad', mode: 'async' }), /找不到目标 Agent/);
await validO.delegate(from, { to: 'worker', task: 'valid', mode: 'async' });
console.log('PASS invalid delegate does not consume rate quota');

const budgetCfg = defaultConfig(home);
budgetCfg.agents = [from, target];
budgetCfg.limits.ratePerMin = 100;
budgetCfg.limits.budgetTokens = 10;
const budgetStore = new Store(join(mkdtempSync(join(tmpdir(), 'quorum-budget-')), 'hub.db'));
budgetStore.insertDelegation({
  id: 'task_old', threadId: 'task_old', childThreadId: 'thr_old', parentThreadId: null,
  fromAgent: 'human', toAgent: 'worker', role: 'general', isolation: 'shared', status: 'completed',
  clientRequestId: null, sessionId: null, outputJson: null, outputError: null, worktreePath: null,
  pendingQuestionJson: null, tokensUsed: 999, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
});
const budgetO = new Orchestrator(makeDeps(budgetCfg, budgetStore));
await assert.rejects(
  () => budgetO.delegate(from, { to: 'worker', task: 'oversize', mode: 'async' }),
  (e) => e?.code === 'delegate_budget_limit',
);
console.log('PASS delegate budget limit rejects oversized cumulative usage');

rmSync(home, { recursive: true, force: true });
console.log('delegate-limits-test: all passed');
