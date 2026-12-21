#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer as createNetServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url)).replace(/\/$/, '');
const PORT = await freePort();
const HOME = mkdtempSync(join(tmpdir(), 'quorum-daemon-hub-'));
const BASE = 'http://127.0.0.1:' + PORT;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const req = (path, init = {}) => fetch(BASE + path, { ...init, signal: AbortSignal.timeout(5000) });
const isAlive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const groupAlive = (pid) => process.platform === 'win32' ? false : isAlive(-pid);
let failures = 0;
const check = (n, c, extra = '') => { console.log((c ? '  PASS ' : '  FAIL ') + n + (c || !extra ? '' : ' — ' + String(extra).slice(0, 300))); if (!c) failures++; };

// 只回固定标记，不回显提示词：提示词里的 pending-question 说明会被 extractQuestion 误判。
writeFileSync(join(HOME, 'worker.mjs'), "let s='';for await (const c of process.stdin) s+=c;await new Promise(r=>setTimeout(r,1500));process.stdout.write('done-ok');");
const now = new Date().toISOString();
const human = { id: 'human', runtime: 'human', displayName: 'human', cwd: ROOT, skills: [], wakeMode: 'manual', wake: { command: '', args: [], stdinPrompt: true, parse: 'raw' }, role: 'human', dispatchable: false, token: 'tok-human', createdAt: now };
const worker = { id: 'slow', runtime: 'generic', displayName: 'slow', cwd: ROOT, skills: [], wakeMode: 'consult', wake: { command: process.execPath, args: [join(HOME, 'worker.mjs')], stdinPrompt: true, parse: 'raw' }, role: 'member', dispatchable: true, token: 'tok-slow', createdAt: now };
writeFileSync(join(HOME, 'hub.json'), JSON.stringify({ port: PORT, host: '127.0.0.1', agents: [human, worker] }, null, 2));

let hub = null;
let logs = '';
let startupError = null;
function startHub() {
  startupError = null;
  hub = spawn(process.execPath, [join(ROOT, 'dist/main.js'), 'serve', '--port', String(PORT)], { env: { ...process.env, AGENT_HUB_HOME: HOME }, stdio: ['ignore', 'pipe', 'pipe'] });
  hub.stdout.on('data', (d) => { logs += d; });
  hub.stderr.on('data', (d) => { logs += d; });
  hub.on('error', (err) => { startupError = err; });
}
async function stopHub(sig = 'SIGKILL') {
  const child = hub;
  if (!child) return { code: null, signal: null, exited: true };
  if (child.exitCode !== null || child.signalCode !== null) { hub = null; return { code: child.exitCode, signal: child.signalCode, exited: true }; }
  child.kill(sig);
  let exited = await waitExit(child, 3000);
  if (!exited) {
    child.kill('SIGKILL');
    exited = await waitExit(child, 1000);
  }
  if (exited) hub = null; // 只在确认退出后清空句柄，失败时仍可重试/定位
  return { code: child.exitCode, signal: child.signalCode, exited };
}
async function ready() {
  for (let i = 0; i < 100; i++) {
    if (startupError || !hub || hub.exitCode !== null || hub.signalCode !== null) return false;
    try { if ((await req('/v1/health')).ok) return true; } catch {}
    await sleep(150);
  }
  return false;
}
const H = { 'Content-Type': 'application/json', Authorization: 'Bearer tok-human' };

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

async function stopSessions() {
  const { SessionDaemon } = await import(pathToFileURL(join(ROOT, 'dist', 'session-daemon.js')).href);
  const daemon = new SessionDaemon(HOME);
  for (const rec of daemon.listRunning()) {
    daemon.kill(rec.id);
    const deadline = Date.now() + 2000;
    while (Date.now() < deadline && (isAlive(rec.supervisorPid) || groupAlive(rec.supervisorPid))) await sleep(50);
    if (isAlive(rec.supervisorPid) || groupAlive(rec.supervisorPid)) throw new Error('会话 ' + rec.id + ' 进程未终止');
  }
}

try {
  startHub();
  if (!await ready()) throw new Error('hub1 not ready: ' + (startupError ? String(startupError) : '') + logs.slice(-600));
  const d = await req('/v1/delegate', { method: 'POST', headers: H, body: JSON.stringify({ to: 'slow', task: 'survive restart', mode: 'async', timeout_s: 30 }) });
  const dj = await d.json();
  check('委派已接受', d.status === 200 && dj.taskId, JSON.stringify(dj));
  // 没有两个 id 就继续跑，只会去请求 /v1/threads/undefined 三十秒，把真正的失败原因埋掉。
  if (d.status !== 200 || typeof dj.taskId !== 'string' || typeof dj.childThreadId !== 'string') {
    throw new Error('delegate 未返回可用标识: ' + JSON.stringify(dj));
  }
  const taskId = dj.taskId, childThreadId = dj.childThreadId;

  await sleep(450);
  const forcedExit = await stopHub('SIGKILL');
  const forceKilled = forcedExit.exited && (process.platform === 'win32' ? Number.isInteger(forcedExit.code) : forcedExit.signal === 'SIGKILL');
  check('Hub 已强制退出', forceKilled, forcedExit);

  startHub();
  if (!await ready()) throw new Error('hub2 not ready: ' + (startupError ? String(startupError) : '') + logs.slice(-600));

  // 不依赖中文日志措辞：接管的结构化证据是该持久会话最终被 finalize（runtimeStatus=exited），
  // 加上下面线程完成/答复唯一的可观察行为。日志只在失败时作为诊断输出。
  let adopted = false;
  for (let i = 0; i < 60 && !adopted; i++) {
    const sr = await req('/v1/sessions?limit=50', { headers: H });
    if (sr.ok) {
      const sj = await sr.json();
      adopted = (sj.sessions ?? []).some((s) => s.threadId === childThreadId && s.runtimeStatus === 'exited');
    }
    if (!adopted) await sleep(250);
  }
  check('重启后接管的持久会话已收尾（runtimeStatus=exited）', adopted, logs.slice(-300));

  let thread = null;
  for (let i = 0; i < 120; i++) {
    const r = await req('/v1/threads/' + childThreadId, { headers: H });
    if (r.ok) {
      thread = await r.json();
      if (thread.thread?.status === 'completed' || thread.thread?.status === 'failed') break;
    }
    await sleep(250);
  }
  check('重启后线程最终完成', thread?.thread?.status === 'completed', JSON.stringify(thread?.thread));
  const answers = (thread?.messages ?? []).filter((m) => m.type === 'answer');
  const questions = (thread?.messages ?? []).filter((m) => m.type === 'question');
  check('答复恰好一条（无重复）', answers.length === 1, String(answers.length));
  check('问题恰好一条', questions.length === 1, String(questions.length));
  check('答复内容正确', String(answers[0]?.text ?? '').includes('done-ok'), JSON.stringify(answers[0]));

  const st = await req('/v1/tasks/' + taskId, { headers: H });
  const stj = await st.json();
  check('任务单状态 completed', stj.status === 'completed', JSON.stringify(stj));
} finally {
  const hubExit = await stopHub('SIGTERM');
  let sessionsOk = true;
  try { await stopSessions(); }
  catch (err) { sessionsOk = false; check('会话进程已终止', false, String(err)); }
  if (hubExit.exited && sessionsOk) rmSync(HOME, { recursive: true, force: true });
  else console.error('保留临时目录以便排查未退出进程: ' + HOME);
}

if (failures) { console.error(failures + ' 项失败'); console.error(logs.slice(-1500)); process.exit(1); }
console.log('daemon-hub-restart-test: 全部通过');
