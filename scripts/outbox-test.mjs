#!/usr/bin/env node
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer as createNetServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url)).replace(/\/$/, '');
const PORT = await freePort();
const HOME = mkdtempSync(join(tmpdir(), 'quorum-outbox-'));
const BASE = 'http://127.0.0.1:' + PORT;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function freePort() {
  return new Promise((resolve, reject) => {
    const server = createNetServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      server.close((err) => err ? reject(err) : resolve(port));
    });
  });
}

function waitExit(child, timeoutMs) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return Promise.resolve(true);
  return new Promise((resolve) => {
    const done = () => { clearTimeout(timer); child.off('close', done); resolve(true); };
    const timer = setTimeout(() => { child.off('close', done); resolve(false); }, timeoutMs);
    child.once('close', done);
  });
}

async function stopHub(hub) {
  if (!hub || hub.exitCode !== null || hub.signalCode !== null) return;
  hub.kill('SIGTERM');
  if (!await waitExit(hub, 3000)) {
    hub.kill('SIGKILL');
    await waitExit(hub, 1000);
  }
}

async function stopSessions() {
  const { SessionDaemon } = await import('file://' + join(ROOT, 'dist', 'session-daemon.js'));
  const daemon = new SessionDaemon(HOME);
  for (const rec of daemon.listRunning()) daemon.kill(rec.id);
}

let hub;
try {
  writeFileSync(join(HOME, 'worker.mjs'), "let s='';for await (const c of process.stdin) s+=c;process.stdout.write('ok');");
  const now = new Date().toISOString();
  const mk = (id, runtime, role, wakeMode, wake, token) => ({ id, runtime, displayName: id, cwd: HOME, skills: [], wakeMode, wake, role, dispatchable: role === 'member', token, createdAt: now });
  writeFileSync(join(HOME, 'hub.json'), JSON.stringify({ port: PORT, host: '127.0.0.1', agents: [
    mk('human','human','human','manual',{command:'',args:[],stdinPrompt:true,parse:'raw'},'tok-human'),
    mk('w','generic','member','consult',{command:process.execPath,args:[join(HOME,'worker.mjs')],stdinPrompt:true,parse:'raw'},'tok-w'),
  ]}, null, 2));

  let logs = '';
  hub = spawn(process.execPath, [join(ROOT, 'dist', 'main.js'), 'serve', '--port', String(PORT)], { env: { ...process.env, AGENT_HUB_HOME: HOME }, stdio: ['ignore', 'pipe', 'pipe'] });
  hub.stdout.on('data', d => logs += d);
  hub.stderr.on('data', d => logs += d);
  const H = { 'Content-Type': 'application/json', Authorization: 'Bearer tok-human' };
  let ready = false;
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(BASE + '/v1/health')).ok) { ready = true; break; } } catch {}
    if (hub.exitCode !== null || hub.signalCode !== null) break;
    await sleep(150);
  }
  assert.ok(ready, 'Hub 未启动: ' + logs.slice(-400));

  const d = await fetch(BASE + '/v1/delegate', { method: 'POST', headers: H, body: JSON.stringify({ to: 'w', task: 'outbox', mode: 'async', timeout_s: 20 }) });
  assert.equal(d.status, 200);
  const dj = await d.json();
  let thread;
  for (let i = 0; i < 100; i++) {
    const r = await fetch(BASE + '/v1/threads/' + dj.childThreadId, { headers: H });
    assert.ok(r.ok, '线程查询失败: HTTP ' + r.status);
    thread = await r.json();
    if (['completed', 'failed'].includes(thread.thread?.status)) break;
    await sleep(150);
  }
  assert.equal(thread?.thread?.status, 'completed', '回合必须到达 completed，实际 ' + JSON.stringify(thread?.thread));
  const taskRes = await fetch(BASE + '/v1/tasks/' + dj.taskId, { headers: H });
  const task = await taskRes.json();
  assert.equal(task.status, 'completed', '任务单必须到达 completed，实际 ' + JSON.stringify(task));
  await stopHub(hub);
  hub = null;

  const { Store } = await import('file://' + join(ROOT, 'dist', 'store.js'));
  const { EventSink } = await import('file://' + join(ROOT, 'dist', 'event-sink.js'));
  const store = new Store(join(HOME, 'hub.db'));
  try {
    const sink = new EventSink(store);
    const rows = store.db.prepare('SELECT COUNT(*) AS n FROM effect_outbox').get();
    assert.ok(Number(rows.n) >= 1, '委派必须写 outbox 副作用，实际 ' + rows.n);
    assert.equal(sink.listPendingEffects(100).length, 0, '回合已起跑，wake.run 应标记完成');
  } finally {
    store.close();
  }
  console.log('PASS 委派写入 wake.run 副作用并在起跑后标记完成');
  console.log('outbox-test: all passed');
} finally {
  await stopSessions().catch(() => {});
  await stopHub(hub);
  rmSync(HOME, { recursive: true, force: true });
}
