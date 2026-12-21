#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer as createNetServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const ROOT = process.cwd();
const HOME = mkdtempSync(join(tmpdir(), 'quorum-approval-e2e-'));
const PORT = await freePort();
const BASE = 'http://127.0.0.1:' + PORT;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const req = (path, init = {}) => fetch(BASE + path, { ...init, signal: AbortSignal.timeout(5000) });
let failures = 0;
const check = (n, c, extra = '') => { console.log((c ? '  PASS ' : '  FAIL ') + n + (c || !extra ? '' : ' — ' + String(extra).slice(0, 300))); if (!c) failures++; };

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

writeFileSync(join(HOME, 'worker.mjs'), [
  "let s='';for await (const c of process.stdin) s+=c;",
  // 用测试自己写进审批答复里的稳定标记判断这是续接回合，而不是匹配内部提示词措辞：
  // 提示词文案一改，这里仍能验证审批兑换 + worker 续跑是否真的生效。
  "if (s.includes('APPROVE-7Q2X')) process.stdout.write('resolved-ok');",
  "else process.stdout.write('[[QUESTION]]' + JSON.stringify({question:'需要批准吗？'}) + '[[/QUESTION]]');",
].join('\n'));
const now = new Date().toISOString();
const mk = (id, runtime, role, wakeMode, wake, token) => ({ id, runtime, displayName: id, cwd: ROOT, skills: [], wakeMode, wake, role, dispatchable: role === 'member', token, createdAt: now });
const human = mk('human', 'human', 'human', 'manual', { command: '', args: [], stdinPrompt: true, parse: 'raw' }, 'tok-human');
const worker = mk('worker', 'generic', 'member', 'consult', { command: process.execPath, args: [join(HOME, 'worker.mjs')], stdinPrompt: true, parse: 'raw' }, 'tok-worker');
writeFileSync(join(HOME, 'hub.json'), JSON.stringify({ port: PORT, host: '127.0.0.1', agents: [human, worker] }, null, 2));

const hub = spawn(process.execPath, [join(ROOT, 'dist/main.js'), 'serve'], { env: { ...process.env, AGENT_HUB_HOME: HOME }, stdio: ['ignore', 'pipe', 'pipe'] });
let logs = '';
let startupError = null;
let hubExited = false;
hub.stdout.on('data', (d) => { logs += d; });
hub.stderr.on('data', (d) => { logs += d; });
hub.on('error', (err) => { startupError = err; });
hub.on('exit', () => { hubExited = true; });
const H = { 'Content-Type': 'application/json', Authorization: 'Bearer tok-human' };

async function waitExit(timeoutMs) {
  if (hub.exitCode !== null || hub.signalCode !== null || hubExited) return true;
  return new Promise((resolve) => {
    const timer = setTimeout(() => { hub.off('exit', done); resolve(false); }, timeoutMs);
    const done = () => { clearTimeout(timer); resolve(true); };
    hub.once('exit', done);
  });
}

try {
  let ready = false;
  for (let i = 0; i < 80 && !startupError && !hubExited; i++) {
    try { if ((await req('/v1/health')).ok) { ready = true; break; } } catch {}
    await sleep(200);
  }
  if (!ready) throw new Error('hub not ready: ' + (startupError ? String(startupError) : '') + logs.slice(-600));

  const d = await req('/v1/delegate', { method: 'POST', headers: H, body: JSON.stringify({ to: 'worker', task: '审批集成测试', mode: 'async', timeout_s: 30 }) });
  const dj = await d.json();
  const delegateOk = d.status === 200 && typeof dj.taskId === 'string' && typeof dj.childThreadId === 'string';
  check('委派已接受', delegateOk, JSON.stringify(dj));
  if (!delegateOk) throw new Error('delegate 未返回可用标识: ' + JSON.stringify(dj));
  const taskId = dj.taskId, childThreadId = dj.childThreadId;

  let pending = null, token = null;
  for (let i = 0; i < 80; i++) {
    const r = await req('/v1/tasks/' + taskId + '/pending', { method: 'POST', headers: H, body: JSON.stringify({ action: 'read' }) });
    const j = await r.json();
    if (j.approval_token) { pending = j; token = j.approval_token; break; }
    await sleep(200);
  }
  const tokenOk = typeof token === 'string' && token.startsWith('apv1.');
  check('pending_request 返回审批令牌', tokenOk, JSON.stringify(pending));
  if (!tokenOk) throw new Error('未拿到审批令牌: ' + JSON.stringify(pending));

  const peek = await req('/v1/approvals/' + token);
  const peekj = await peek.json();
  check('无 Agent token 也能查看审批', peek.status === 200 && peekj.status === 'pending', JSON.stringify(peekj));
  check('审批带有问题', JSON.stringify(peekj.question ?? '').includes('需要批准'), JSON.stringify(peekj.question));

  const ans = await req('/v1/approvals/' + token, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: 'APPROVE-7Q2X', by: 'phone-test' }) });
  const ansj = await ans.json();
  check('无 Agent token 也能回答审批', ans.status === 200 && ansj.ok === true, JSON.stringify(ansj));

  const again = await req('/v1/approvals/' + token, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: '再来' }) });
  check('第二次回答 409（首答生效）', again.status === 409, await again.text());

  let thread = null;
  for (let i = 0; i < 100; i++) {
    const r = await req('/v1/threads/' + childThreadId, { headers: H });
    if (r.ok) { thread = await r.json(); if (thread.thread?.status === 'completed' || thread.thread?.status === 'failed') break; }
    await sleep(200);
  }
  check('回答后线程继续并完成', thread?.thread?.status === 'completed', JSON.stringify(thread?.thread));
  const answers = (thread?.messages ?? []).filter((m) => m.type === 'answer' && m.from === 'worker');
  check('最终答复包含 resolved-ok', String(answers.at(-1)?.text ?? '').includes('resolved-ok'), JSON.stringify(answers.at(-1)));
} finally {
  if (hub.exitCode === null && hub.signalCode === null && !hubExited) hub.kill('SIGTERM');
  if (!await waitExit(3000)) {
    try { hub.kill('SIGKILL'); } catch {}
    await waitExit(1500);
  }
  rmSync(HOME, { recursive: true, force: true });
}

if (failures) { console.error(failures + ' 项失败'); console.error(logs.slice(-1200)); process.exit(1); }
console.log('approval-e2e-test: 全部通过');
