#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer as createNetServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url)).replace(/\/$/, '');
const PORT = await freePort();
const HOME = mkdtempSync(join(tmpdir(), 'quorum-session-output-'));
const BASE = 'http://127.0.0.1:' + PORT;
const EXPECTED = 'A中🙂Bé文C';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const check = (n, c, extra = '') => { console.log((c ? '  PASS ' : '  FAIL ') + n + (c || !extra ? '' : ' — ' + String(extra).slice(0, 300))); if (!c) failures++; };

const now = new Date().toISOString();
const mk = (id, runtime, role, wakeMode, wake, token) => ({ id, runtime, displayName: id, cwd: ROOT, skills: [], wakeMode, wake, role, dispatchable: role === 'member', token, createdAt: now });
const human = mk('human', 'human', 'human', 'manual', { command: '', args: [], stdinPrompt: true, parse: 'raw' }, 'tok-human');
writeFileSync(join(HOME, 'unicode-worker.mjs'), 'process.stdout.write(' + JSON.stringify(EXPECTED) + ');\n');
const worker = mk('chunk', 'generic', 'member', 'consult', { command: process.execPath, args: [join(HOME, 'unicode-worker.mjs')], stdinPrompt: true, parse: 'raw' }, 'tok-chunk');
writeFileSync(join(HOME, 'hub.json'), JSON.stringify({ port: PORT, host: '127.0.0.1', agents: [human, worker] }, null, 2));

const hub = spawn(process.execPath, [join(ROOT, 'dist/main.js'), 'serve', '--port', String(PORT)], { env: { ...process.env, AGENT_HUB_HOME: HOME }, stdio: ['ignore', 'pipe', 'pipe'] });
let logs = '';
hub.stdout.on('data', (d) => { logs += d; });
hub.stderr.on('data', (d) => { logs += d; });
const H = { 'Content-Type': 'application/json', Authorization: 'Bearer tok-human' };

try {
  let ready = false;
  for (let i = 0; i < 80; i++) { try { if ((await fetch(BASE + '/v1/health')).ok) { ready = true; break; } } catch {} await sleep(200); }
  if (!ready) throw new Error('hub not ready: ' + logs.slice(-600));

  const d = await fetch(BASE + '/v1/delegate', { method: 'POST', headers: H, body: JSON.stringify({ to: 'chunk', task: 'output replay', mode: 'async', timeout_s: 20 }) });
  const dj = await d.json();
  check('委派已接受', d.status === 200 && dj.taskId, JSON.stringify(dj));
  const childThreadId = dj.childThreadId;

  let session = null;
  for (let i = 0; i < 80; i++) {
    const r = await fetch(BASE + '/v1/sessions', { headers: H });
    const j = await r.json();
    session = (j.sessions ?? []).find((s) => s.threadId === childThreadId);
    if (session) break;
    await sleep(100);
  }
  check('会话列表包含该回合', Boolean(session), JSON.stringify(session));
  if (!session) throw new Error('未发现委派会话，无法继续回放校验');

  let offset = 0, all = '', done = false;
  for (let i = 0; i < 120; i++) {
    const r = await fetch(BASE + '/v1/sessions/' + session.id + '/output?offset=' + offset + '&limit=2', { headers: H });
    const j = await r.json();
    if (r.status !== 200) { check('回放接口 200', false, JSON.stringify(j)); break; }
    all += j.text;
    offset = j.nextOffset;
    if (j.eof) { done = true; break; }
    await sleep(80);
  }
  check('分页回放直到 EOF', done);
  check('UTF-8 分页内容完整且不重复', all === EXPECTED && !all.includes('\ufffd'), JSON.stringify(all));

  const member = await fetch(BASE + '/v1/sessions', { headers: { Authorization: 'Bearer tok-chunk' } });
  check('非人类 token 不能列会话（403）', member.status === 403, String(member.status));

  const missing = await fetch(BASE + '/v1/sessions/sess_nope/output', { headers: H });
  check('未知会话 404', missing.status === 404, String(missing.status));

  let thread = null;
  for (let i = 0; i < 80; i++) {
    const r = await fetch(BASE + '/v1/threads/' + childThreadId, { headers: H });
    if (r.ok) { thread = await r.json(); if (thread.thread?.status === 'completed' || thread.thread?.status === 'failed') break; }
    await sleep(150);
  }
  check('回合完成后输出仍可回放', thread?.thread?.status === 'completed' && (await (await fetch(BASE + '/v1/sessions/' + session.id + '/output', { headers: H })).json()).text === EXPECTED, JSON.stringify(thread?.thread));
} finally {
  await stopSessions().catch(() => {});
  await stopHub(hub);
  rmSync(HOME, { recursive: true, force: true });
}

if (failures) { console.error(failures + ' 项失败'); console.error(logs.slice(-1200)); process.exit(1); }
console.log('session-output-e2e-test: 全部通过');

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

async function stopHub(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  child.kill('SIGTERM');
  if (!await waitExit(child, 3000)) {
    child.kill('SIGKILL');
    await waitExit(child, 1000);
  }
}

async function stopSessions() {
  const { SessionDaemon } = await import(join(ROOT, 'dist', 'session-daemon.js'));
  const daemon = new SessionDaemon(HOME);
  for (const rec of daemon.listRunning()) daemon.kill(rec.id);
}
