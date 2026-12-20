#!/usr/bin/env node
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const runScript = (script, args, env = {}) => spawnSync(process.execPath, [script, ...args], {
  encoding: 'utf8',
  env: { ...process.env, ...env },
});
const run = (args, env = {}) => runScript('evals/tool-use/run.mjs', args, env);

const rec = run([]);
assert.equal(rec.status, 0, rec.stdout + rec.stderr);
assert.match(rec.stdout, /3\/3|PASS pending-answer/);
console.log('PASS recorded 模式 3 个用例通过');

const live = run(['--live', '--cmd', 'node scripts/fixtures/fake-eval-model.mjs']);
assert.equal(live.status, 0, live.stdout + live.stderr);
assert.match(live.stdout, /tool-use eval \(live\): 3\/3/);
console.log('PASS live 模式走真实子进程并 3/3 通过');

const guard = run(['--live'], { QUORUM_EVAL_CMD: '' });
assert.equal(guard.status, 2, guard.stdout + guard.stderr);
assert.match(guard.stderr, /QUORUM_EVAL_CMD/);
console.log('PASS live 无命令时拒绝执行（不误花模型费用）');

const t = run(['--self-test']);
assert.equal(t.status, 1, t.stdout + t.stderr);
console.log('PASS self-test 正确识别错误输出');

const temp = mkdtempSync(join(tmpdir(), 'quorum-eval-live-'));
try {
  const evalDir = join(temp, 'evals', 'tool-use');
  mkdirSync(evalDir, { recursive: true });
  const runner = join(evalDir, 'run.mjs');
  copyFileSync('evals/tool-use/run.mjs', runner);
  const casesPath = join(evalDir, 'cases.jsonl');

  const invalidCases = [
    { id: 'missing-arguments', output: { tool: 'ask_agent' } },
    { id: 'null-arguments', output: { tool: 'ask_agent', arguments: null } },
    { id: 'array-arguments', output: { tool: 'ask_agent', arguments: [] } },
  ];
  writeFileSync(casesPath, invalidCases.map((c) => JSON.stringify({
    id: c.id,
    prompt: 'x',
    expectedTool: 'ask_agent',
    recordedOutput: JSON.stringify(c.output),
  })).join('\n') + '\n');
  const invalid = runScript(runner, []);
  assert.equal(invalid.status, 1, invalid.stdout + invalid.stderr);
  for (const c of invalidCases) assert.match(invalid.stdout, new RegExp('FAIL ' + c.id));
  console.log('PASS arguments 缺失、null 或数组时不计通过');

  const closeStdin = join(temp, 'close-stdin.cjs');
  writeFileSync(closeStdin, [
    "process.stdin.on('error', () => {});",
    'process.stdin.destroy();',
    'setTimeout(() => process.exit(0), 50);',
  ].join('\n'));
  const epipe = run(['--live', '--cmd', process.execPath + ' "' + closeStdin + '"']);
  assert.equal(epipe.status, 1, epipe.stdout + epipe.stderr);
  assert.match(epipe.stdout, /FAIL ask-continue/);
  assert.match(epipe.stdout, /FAIL delegate-remote/);
  assert.match(epipe.stdout, /FAIL pending-answer/);
  assert.doesNotMatch(epipe.stderr, /Unhandled|EPIPE/);
  console.log('PASS stdin 提前关闭时逐用例失败而不是崩溃');

  writeFileSync(casesPath, JSON.stringify({
    id: 'timeout-case',
    prompt: 'x',
    expectedTool: 'ask_agent',
  }) + '\n');
  writeFileSync(runner, readFileSync(runner, 'utf8').replace('120_000', '1000'));
  const pidFile = join(temp, 'child.pid');
  const spawnChild = join(temp, 'spawn-child.cjs');
  writeFileSync(spawnChild, [
    "const { spawn } = require('node:child_process');",
    "const { writeFileSync } = require('node:fs');",
    "const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });",
    'writeFileSync(process.argv[2], String(child.pid));',
    'setInterval(() => {}, 1000);',
  ].join('\n'));
  const timedOut = runScript(runner, ['--live', '--cmd', process.execPath + ' "' + spawnChild + '" "' + pidFile + '"']);
  assert.equal(timedOut.status, 1, timedOut.stdout + timedOut.stderr);
  assert.match(timedOut.stdout, /FAIL timeout-case — 模型命令超时/);
  const childPid = Number(readFileSync(pidFile, 'utf8'));
  let alive = true;
  for (let i = 0; i < 40; i++) {
    try { process.kill(childPid, 0); }
    catch { alive = false; break; }
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25);
  }
  assert.equal(alive, false, 'timeout left descendant running');
  console.log('PASS timeout 杀掉整个子进程树');
} finally {
  rmSync(temp, { recursive: true, force: true });
}

console.log('eval-live-test: all passed');
