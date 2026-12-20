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

const killId = d1.start({ threadId: 'thr_k', agentId: 'fake', command: process.execPath, args: [worker, '5000'], cwd: ROOT, env: process.env, prompt: 'killme', timeoutS: 10 }).id;
await new Promise((r) => setTimeout(r, 200));
d1.kill(killId);
const killed = await d1.wait(killId, 3);
assert.equal(killed.timedOut, false);
assert.equal(d1.listRunning().some((x) => x.id === killId), false);
console.log('PASS kill 终止会话');

rmSync(home, { recursive: true, force: true });
console.log('daemon-restart-test: all passed');
