#!/usr/bin/env node
/**
 * 可用性检查（本机实机）：启动真实 Hub → 委派 → 线程完成 → 回放会话输出。
 * 不调用外部模型，不依赖网络，不写用户 home（用仓库内临时目录）。
 */
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = process.cwd();
const EXPECTED_VERSION = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
const HOME = join(ROOT, '.live-check-home');
const PORT = 7839;
const BASE = 'http://127.0.0.1:' + PORT;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const check = (n, c, extra = '') => { console.log((c ? '  PASS ' : '  FAIL ') + n + (c || !extra ? '' : ' — ' + String(extra).slice(0, 240))); if (!c) failures++; };

rmSync(HOME, { recursive: true, force: true });
mkdirSync(HOME, { recursive: true });
writeFileSync(join(HOME, 'worker.mjs'), "let s='';for await (const c of process.stdin) s+=c;await new Promise(r=>setTimeout(r,150));process.stdout.write('OK');");
const now = new Date().toISOString();
const human = { id: 'human', runtime: 'human', displayName: 'human', cwd: ROOT, skills: [], wakeMode: 'manual', wake: { command: '', args: [], stdinPrompt: true, parse: 'raw' }, role: 'human', dispatchable: false, token: 'tok-human', createdAt: now };
const worker = { id: 'worker', runtime: 'generic', displayName: 'worker', cwd: ROOT, skills: [], wakeMode: 'consult', wake: { command: process.execPath, args: [join(HOME, 'worker.mjs')], stdinPrompt: true, parse: 'raw' }, role: 'member', dispatchable: true, token: 'tok-worker', createdAt: now };
writeFileSync(join(HOME, 'hub.json'), JSON.stringify({ port: PORT, host: '127.0.0.1', agents: [human, worker] }, null, 2));

const hub = spawn(process.execPath, [join(ROOT, 'dist/main.js'), 'serve'], { env: { ...process.env, AGENT_HUB_HOME: HOME }, stdio: ['ignore', 'pipe', 'pipe'] });
let logs = '';
hub.stdout.on('data', (d) => { logs += d; });
hub.stderr.on('data', (d) => { logs += d; });
const H = { 'Content-Type': 'application/json', Authorization: 'Bearer tok-human' };

try {
  let ready = false;
  for (let i = 0; i < 100; i++) { try { const r = await fetch(BASE + '/v1/health'); if (r.ok) { const j = await r.json(); check('Hub 健康检查', j.ok === true && j.version === EXPECTED_VERSION, JSON.stringify(j)); ready = true; break; } } catch {} await sleep(150); }
  if (!ready) throw new Error('Hub 未启动: ' + logs.slice(-600));

  const d = await fetch(BASE + '/v1/delegate', { method: 'POST', headers: H, body: JSON.stringify({ to: 'worker', task: 'live check', mode: 'async', timeout_s: 20 }) });
  const dj = await d.json();
  check('委派被接受', d.status === 200 && typeof dj.taskId === 'string', JSON.stringify(dj));

  let thread = null;
  for (let i = 0; i < 100; i++) {
    const r = await fetch(BASE + '/v1/threads/' + dj.childThreadId, { headers: H });
    if (r.ok) { thread = await r.json(); if (thread.thread?.status === 'completed' || thread.thread?.status === 'failed') break; }
    await sleep(150);
  }
  check('线程完成', thread?.thread?.status === 'completed', JSON.stringify(thread?.thread));
  const answers = (thread?.messages ?? []).filter((m) => m.type === 'answer');
  check('拿到答复', answers.length === 1 && String(answers[0].text).trim() === 'OK', JSON.stringify(answers));

  const list = await (await fetch(BASE + '/v1/sessions?limit=10', { headers: H })).json();
  const sess = (list.sessions ?? []).find((s) => s.threadId === dj.childThreadId);
  check('会话已记录', Boolean(sess), JSON.stringify(list.sessions));
  if (sess) {
    const out = await (await fetch(BASE + '/v1/sessions/' + sess.id + '/output?offset=0&limit=4096', { headers: H })).json();
    check('会话输出可回放', out.text === 'OK' && out.eof === true, JSON.stringify(out));
  }
  const tasks = await (await fetch(BASE + '/v1/tasks/' + dj.taskId, { headers: H })).json();
  check('任务单完成', tasks.status === 'completed', JSON.stringify(tasks));
} finally {
  hub.kill('SIGTERM');
  await sleep(400);
  try { hub.kill('SIGKILL'); } catch {}
}

if (failures) { console.error(failures + ' 项失败'); console.error(logs.slice(-1000)); process.exit(1); }
rmSync(HOME, { recursive: true, force: true });
console.log('live-usability-check: 可用');
