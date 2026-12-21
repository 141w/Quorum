#!/usr/bin/env node
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SessionDaemon } from '../dist/session-daemon.js';

const ROOT = process.cwd();
const home = mkdtempSync(join(tmpdir(), 'quorum-daemon-'));
const worker = join(ROOT, 'scripts/fixtures/daemon-worker.mjs');
const starter = join(ROOT, 'scripts/fixtures/daemon-starter.mjs');

const boot = spawnSync(process.execPath, [starter, home, worker, '1500', 'hello-daemon'], { encoding: 'utf8' });
assert.equal(boot.status, 0, boot.stderr);
const id = boot.stdout.trim();
assert.match(id, /^sess_/);
console.log('PASS 旧进程启动会话后退出');

const d1 = new SessionDaemon(home);
const running = d1.listRunning();
assert.equal(running.length, 1, JSON.stringify(running.map((r) => r.id)));
assert.equal(running[0].id, id);
console.log('PASS 新进程能发现仍在运行的会话');

const firstWait = d1.wait(id, 10);
await new Promise((r) => setTimeout(r, 100));
assert.equal(d1.listRunning().some((record) => record.id === id), true);
assert.equal(existsSync(join(home, 'sessions', id + '.exit.json')), false);
const d2 = new SessionDaemon(home);
const again = await d2.wait(id, 5);
const first = await firstWait;
assert.equal(first.exitCode, 0, JSON.stringify(first));
assert.equal(first.timedOut, false);
assert.equal((first.stdout.match(/echo:hello-daemon/g) || []).length, 1, JSON.stringify(first.stdout));
assert.equal((again.stdout.match(/echo:hello-daemon/g) || []).length, 1, JSON.stringify(again.stdout));
console.log('PASS 运行中的会话被新进程重连且输出不重复');

const longId = d1.start({ threadId: 'thr_t', agentId: 'fake', command: process.execPath, args: [worker, '5000'], cwd: ROOT, env: process.env, prompt: 'slow', timeoutS: 10 }).id;
const slow = await d1.wait(longId, 0.6);
assert.equal(slow.timedOut, true);
assert.equal(d1.listRunning().some((x) => x.id === longId), false);
const timeoutRecord = d1.readRecord(longId);
const timeoutExit = JSON.parse(readFileSync(timeoutRecord.exitPath, 'utf8'));
assert.equal(timeoutExit.timedOut, true);
assert.equal(timeoutExit.signal, 'SIGKILL');
assert.throws(() => process.kill(timeoutRecord.supervisorPid, 0));
assert.throws(() => process.kill(-timeoutRecord.supervisorPid, 0));
console.log('PASS 超时杀掉会话且不再列出');

const isAlive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const groupAlive = (pid) => process.platform === 'win32' ? false : isAlive(-pid);
const killRec = d1.start({ threadId: 'thr_k', agentId: 'fake', command: process.execPath, args: [worker, '5000'], cwd: ROOT, env: process.env, prompt: 'killme', timeoutS: 10 });
const killId = killRec.id;
// 轮询 supervisor/进程组就绪，避免 200ms 固定 sleep 在慢 runner 上杀到未启动的子进程。
for (let i = 0; i < 60 && !(isAlive(killRec.supervisorPid) && groupAlive(killRec.supervisorPid)); i++) {
  await new Promise((r) => setTimeout(r, 50));
}
assert.equal(groupAlive(killRec.supervisorPid), true, 'kill 前 worker 进程组应已运行');
d1.kill(killId);
const killed = await d1.wait(killId, 3);
assert.equal(killed.timedOut, false);
assert.equal(d1.listRunning().some((x) => x.id === killId), false);
for (let i = 0; i < 40 && (isAlive(killRec.supervisorPid) || groupAlive(killRec.supervisorPid)); i++) {
  await new Promise((r) => setTimeout(r, 50));
}
assert.throws(() => process.kill(killRec.supervisorPid, 0), 'supervisor PID 必须消失');
if (process.platform !== 'win32') assert.throws(() => process.kill(-killRec.supervisorPid, 0), 'supervisor 进程组必须消失');
if (existsSync(killRec.exitPath)) {
  const killExit = JSON.parse(readFileSync(killRec.exitPath, 'utf8'));
  assert.equal(killExit.signal, 'SIGKILL');
}
assert.equal(d1.readRecord(killId)?.status, 'killed');
console.log('PASS kill 终止 supervisor 与进程组并留下 killed 记录');

rmSync(home, { recursive: true, force: true });
console.log('daemon-restart-test: all passed');
