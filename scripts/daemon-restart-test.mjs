#!/usr/bin/env node
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SessionDaemon } from '../dist/session-daemon.js';

const ROOT = process.cwd();
const home = mkdtempSync(join(tmpdir(), 'quorum-daemon-'));
const worker = join(ROOT, 'scripts/fixtures/daemon-worker.mjs');
const starter = join(ROOT, 'scripts/fixtures/daemon-starter.mjs');

const boot = spawnSync(process.execPath, [starter, home, worker, '700', 'hello-daemon'], { encoding: 'utf8' });
assert.equal(boot.status, 0, boot.stderr);
const id = boot.stdout.trim();
assert.match(id, /^sess_/);
console.log('PASS 旧进程启动会话后退出');

const d1 = new SessionDaemon(home);
const running = d1.listRunning();
assert.equal(running.length, 1, JSON.stringify(running.map((r) => r.id)));
assert.equal(running[0].id, id);
console.log('PASS 新进程能发现仍在运行的会话');

const r = await d1.wait(id, 10);
assert.equal(r.exitCode, 0, JSON.stringify(r));
assert.equal(r.timedOut, false);
assert.equal((r.stdout.match(/echo:hello-daemon/g) || []).length, 1, JSON.stringify(r.stdout));
console.log('PASS 重连后输出完整且不重复');

const d2 = new SessionDaemon(home);
const again = await d2.wait(id, 5);
assert.equal((again.stdout.match(/echo:hello-daemon/g) || []).length, 1);
console.log('PASS 再次重连仍不重复消费输出');

const longId = d1.start({ threadId: 'thr_t', agentId: 'fake', command: process.execPath, args: [worker, '5000'], cwd: ROOT, env: process.env, prompt: 'slow', timeoutS: 10 }).id;
const slow = await d1.wait(longId, 0.6);
assert.equal(slow.timedOut, true);
assert.equal(d1.listRunning().some((x) => x.id === longId), false);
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
