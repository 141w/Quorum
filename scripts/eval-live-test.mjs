#!/usr/bin/env node
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

const run = (args) => spawnSync(process.execPath, ['evals/tool-use/run.mjs', ...args], { encoding: 'utf8' });

const rec = run([]);
assert.equal(rec.status, 0, rec.stdout + rec.stderr);
assert.match(rec.stdout, /3\/3|PASS pending-answer/);
console.log('PASS recorded 模式 3 个用例通过');

const live = run(['--live', '--cmd', 'node scripts/fixtures/fake-eval-model.mjs']);
assert.equal(live.status, 0, live.stdout + live.stderr);
assert.match(live.stdout, /tool-use eval \(live\): 3\/3/);
console.log('PASS live 模式走真实子进程并 3/3 通过');

const guard = run(['--live']);
assert.equal(guard.status, 2, guard.stdout + guard.stderr);
assert.match(guard.stderr, /QUORUM_EVAL_CMD/);
console.log('PASS live 无命令时拒绝执行（不误花模型费用）');

const t = run(['--self-test']);
assert.equal(t.status, 1, t.stdout + t.stderr);
console.log('PASS self-test 正确识别错误输出');

console.log('eval-live-test: all passed');
