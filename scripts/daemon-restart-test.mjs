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

const POSIX = process.platform !== 'win32';
const isAlive = (pid) => {
  if (!Number.isInteger(pid) || pid === 0) return false;
  try { process.kill(pid, 0); return true; } catch { return false; }
};
// 进程组只在 POSIX 上有意义：Windows 上 groupAlive 恒为 false，不能拿来当就绪/存在断言。
const groupAlive = (pid) => POSIX ? isAlive(-pid) : false;
const workerMarker = join(home, 'sessions', 'kill-worker.started');
const workerPid = () => {
  try {
    const pid = Number(readFileSync(workerMarker, 'utf8').trim());
    return Number.isInteger(pid) && pid > 0 ? pid : 0;
  } catch { return 0; }
};
// Windows 上 supervisor 存活不等于 worker 已启动：必须以 fixture 写的启动标记为准。
const workerStarted = () => {
  const pid = workerPid();
  return pid > 0 && pid !== process.pid && isAlive(pid);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 断言失败时也要清理：遗留的 supervisor/进程组会污染后续运行，临时目录也会堆积。
async function cleanup() {
  try {
    const wpid = workerPid();
    if (wpid > 0) { try { process.kill(wpid, 'SIGKILL'); } catch {} }
    const daemon = new SessionDaemon(home);
    for (const rec of daemon.listRunning()) {
      daemon.kill(rec.id);
      const deadline = Date.now() + 2000;
      while (Date.now() < deadline && (isAlive(rec.supervisorPid) || groupAlive(rec.supervisorPid))) await sleep(50);
    }
  } catch (err) {
    console.error('清理会话失败: ' + String(err instanceof Error ? err.message : err));
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}

try {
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
  await sleep(100);
  assert.equal(d1.listRunning().some((record) => record.id === id), true);
  assert.equal(existsSync(join(home, 'sessions', id + '.exit.json')), false);
  const d2 = new SessionDaemon(home);
  const again = await d2.wait(id, 5);
  const first = await firstWait;
  assert.equal(first.exitCode, 0, JSON.stringify(first));
  assert.equal(first.timedOut, false);
  assert.equal((first.stdout.match(/echo:hello-daemon/g) || []).length, 1, JSON.stringify(first.stdout));
  // 第二个等待者必须拿到完整结果：只看 stdout 标记的话，超时或异常退出也能通过。
  assert.equal(again.timedOut, false, JSON.stringify(again));
  assert.equal(again.exitCode, 0, JSON.stringify(again));
  assert.equal(again.exitCode, first.exitCode, '两个等待者必须看到同一个退出码');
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
  if (POSIX) assert.throws(() => process.kill(-timeoutRecord.supervisorPid, 0));
  console.log('PASS 超时杀掉会话且不再列出');

  const killRec = d1.start({
    threadId: 'thr_k', agentId: 'fake', command: process.execPath, args: [worker, '5000'], cwd: ROOT,
    env: { ...process.env, QUORUM_DAEMON_WORKER_MARKER: workerMarker },
    prompt: 'killme', timeoutS: 10,
  });
  const killId = killRec.id;
  // 轮询 supervisor/worker/进程组就绪，避免 200ms 固定 sleep 在慢 runner 上杀到未启动的子进程；
  // Windows 无进程组，必须等 worker 自己写出启动标记且进程存活后才发 kill。
  const ready = () => isAlive(killRec.supervisorPid) && workerStarted() && (!POSIX || groupAlive(killRec.supervisorPid));
  for (let i = 0; i < 60 && !ready(); i++) {
    await sleep(50);
  }
  assert.equal(isAlive(killRec.supervisorPid), true, 'kill 前 supervisor 应已运行');
  assert.equal(workerStarted(), true, 'kill 前 worker 应已启动并存活（Windows 不能只探 supervisor PID）');
  // Windows 没有进程组：只验证 supervisor PID，别让 POSIX 专属断言卡住 Windows 验证链。
  if (POSIX) assert.equal(groupAlive(killRec.supervisorPid), true, 'kill 前 worker 进程组应已运行');
  d1.kill(killId);
  const killed = await d1.wait(killId, 3);
  assert.equal(killed.timedOut, false);
  assert.equal(d1.listRunning().some((x) => x.id === killId), false);
  for (let i = 0; i < 40 && (isAlive(killRec.supervisorPid) || groupAlive(killRec.supervisorPid)); i++) {
    await sleep(50);
  }
  assert.throws(() => process.kill(killRec.supervisorPid, 0), 'supervisor PID 必须消失');
  if (POSIX) assert.throws(() => process.kill(-killRec.supervisorPid, 0), 'supervisor 进程组必须消失');
  if (existsSync(killRec.exitPath)) {
    const killExit = JSON.parse(readFileSync(killRec.exitPath, 'utf8'));
    assert.equal(killExit.signal, 'SIGKILL');
  }
  assert.equal(d1.readRecord(killId)?.status, 'killed');
  console.log('PASS kill 终止 supervisor 与进程组并留下 killed 记录');
} finally {
  await cleanup();
}

console.log('daemon-restart-test: all passed');
