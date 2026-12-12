#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = process.cwd();
const HOME = join(ROOT, '.daemon-hub-home');
const PORT = 7835;
const BASE = 'http://127.0.0.1:' + PORT;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const check = (n, c, extra = '') => { console.log((c ? '  PASS ' : '  FAIL ') + n + (c || !extra ? '' : ' — ' + String(extra).slice(0, 300))); if (!c) failures++; };

rmSync(HOME, { recursive: true, force: true });
mkdirSync(HOME, { recursive: true });
// 只回固定标记，不回显提示词：提示词里的 pending-question 说明会被 extractQuestion 误判。
writeFileSync(join(HOME, 'worker.mjs'), "let s='';for await (const c of process.stdin) s+=c;await new Promise(r=>setTimeout(r,1500));process.stdout.write('done-ok');");
const now = new Date().toISOString();
const human = { id: 'human', runtime: 'human', displayName: 'human', cwd: ROOT, skills: [], wakeMode: 'manual', wake: { command: '', args: [], stdinPrompt: true, parse: 'raw' }, role: 'human', dispatchable: false, token: 'tok-human', createdAt: now };
const worker = { id: 'slow', runtime: 'generic', displayName: 'slow', cwd: ROOT, skills: [], wakeMode: 'consult', wake: { command: process.execPath, args: [join(HOME, 'worker.mjs')], stdinPrompt: true, parse: 'raw' }, role: 'member', dispatchable: true, token: 'tok-slow', createdAt: now };
writeFileSync(join(HOME, 'hub.json'), JSON.stringify({ port: PORT, host: '127.0.0.1', agents: [human, worker] }, null, 2));

let hub = null;
let logs = '';
function startHub() {
  hub = spawn(process.execPath, [join(ROOT, 'dist/main.js'), 'serve'], { env: { ...process.env, AGENT_HUB_HOME: HOME }, stdio: ['ignore', 'pipe', 'pipe'] });
  hub.stdout.on('data', (d) => { logs += d; });
  hub.stderr.on('data', (d) => { logs += d; });
}
async function stopHub(sig = 'SIGKILL') {
  if (!hub) return;
  hub.kill(sig);
  await sleep(500);
  try { hub.kill('SIGKILL'); } catch {}
  hub = null;
}
async function ready() {
  for (let i = 0; i < 100; i++) { try { if ((await fetch(BASE + '/v1/health')).ok) return true; } catch {} await sleep(150); }
  return false;
}
const H = { 'Content-Type': 'application/json', Authorization: 'Bearer tok-human' };

try {
  startHub();
  if (!await ready()) throw new Error('hub1 not ready: ' + logs.slice(-600));
  const d = await fetch(BASE + '/v1/delegate', { method: 'POST', headers: H, body: JSON.stringify({ to: 'slow', task: 'survive restart', mode: 'async', timeout_s: 30 }) });
  const dj = await d.json();
  check('委派已接受', d.status === 200 && dj.taskId, JSON.stringify(dj));
  const taskId = dj.taskId, childThreadId = dj.childThreadId;

  await sleep(450);
  await stopHub('SIGKILL');
  check('Hub 已强制退出', true);

  startHub();
  if (!await ready()) throw new Error('hub2 not ready: ' + logs.slice(-600));
  check('Hub 重启后报告接管日志', /已接管 1 个未完成的持久会话/.test(logs), logs.slice(-300));

  let thread = null;
  for (let i = 0; i < 120; i++) {
    const r = await fetch(BASE + '/v1/threads/' + childThreadId, { headers: H });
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

  const st = await fetch(BASE + '/v1/tasks/' + taskId, { headers: H });
  const stj = await st.json();
  check('任务单状态 completed', stj.status === 'completed', JSON.stringify(stj));
} finally {
  await stopHub('SIGTERM');
}

if (failures) { console.error(failures + ' 项失败'); console.error(logs.slice(-1500)); process.exit(1); }
rmSync(HOME, { recursive: true, force: true });
console.log('daemon-hub-restart-test: 全部通过');
