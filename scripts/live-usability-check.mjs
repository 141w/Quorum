#!/usr/bin/env node
/**
 * 可用性检查（本机实机）：启动真实 Hub → 委派 → 线程完成 → 回放会话输出。
 * 不调用外部模型，不依赖网络，不写用户 home（用隔离临时目录）。
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url)).replace(/\/$/, '');
const EXPECTED_VERSION = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
if (!existsSync(join(ROOT, 'package.json')) || !existsSync(join(ROOT, 'dist', 'main.js'))) {
  console.error('live-usability-check: 请在已构建的 Quorum 仓库内运行');
  process.exit(1);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const check = (n, c, extra = '') => { console.log((c ? '  PASS ' : '  FAIL ') + n + (c || !extra ? '' : ' — ' + String(extra).slice(0, 240))); if (!c) failures++; };

function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      server.close((err) => err ? reject(err) : resolve(port));
    });
  });
}

function signalChild(child, signal) {
  try {
    if (child.pid && process.platform !== 'win32') process.kill(-child.pid, signal);
    else child.kill(signal);
  } catch { /* 已退出 */ }
}

async function stopChild(child) {
  if (child.exitCode !== null || child.signalCode !== null) {
    signalChild(child, 'SIGKILL');
    return;
  }
  const exited = new Promise((resolve) => child.once('exit', resolve));
  signalChild(child, 'SIGTERM');
  await Promise.race([exited, sleep(3000)]);
  signalChild(child, 'SIGKILL');
  await Promise.race([exited, sleep(1000)]);
}

async function waitForReady(child, base, home, logs) {
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null || child.signalCode !== null) throw new Error('Hub 提前退出: ' + logs().slice(-800));
    try {
      const res = await fetch(base + '/v1/health', { signal: AbortSignal.timeout(500) });
      const json = await res.json();
      if (res.ok && json.ok === true && json.version === EXPECTED_VERSION && logs().includes('home=' + home)) return json;
    } catch { /* 还没起来 */ }
    await sleep(100);
  }
  throw new Error('Hub 未就绪（15s）: ' + logs().slice(-800));
}

async function main() {
  const HOME = mkdtempSync(join(tmpdir(), 'quorum-live-check-'));
  const PORT = await freePort();
  const BASE = 'http://127.0.0.1:' + PORT;
  let hub = null;
  let logs = '';
  try {
    writeFileSync(join(HOME, 'worker.mjs'), "let s='';for await (const c of process.stdin) s+=c;await new Promise(r=>setTimeout(r,150));process.stdout.write('OK');");
    writeFileSync(join(HOME, 'hub.json'), JSON.stringify({ port: PORT, host: '127.0.0.1', agents: [] }, null, 2));

    hub = spawn(process.execPath, [join(ROOT, 'dist', 'main.js'), 'serve', '--port', String(PORT)], {
      env: { ...process.env, AGENT_HUB_HOME: HOME },
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: process.platform !== 'win32',
    });
    hub.stdout.on('data', (d) => { logs += d; });
    hub.stderr.on('data', (d) => { logs += d; });
    hub.on('error', (err) => { logs += String(err); });

    await waitForReady(hub, BASE, HOME, () => logs);
    const cfg = JSON.parse(readFileSync(join(HOME, 'hub.json'), 'utf8'));
    const human = cfg.agents.find((a) => a.id === 'human');
    check('Hub 生成 human 凭证', typeof human?.token === 'string' && human.token.length > 0);
    if (!human?.token) throw new Error('hub.json 里没有 human token');
    const H = { 'Content-Type': 'application/json', Authorization: 'Bearer ' + human.token };

    const registered = await fetch(BASE + '/v1/agents', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + human.token },
      body: JSON.stringify({
        id: 'worker', runtime: 'generic', displayName: 'worker', cwd: ROOT, skills: [], wake_mode: 'consult',
        wake: { command: process.execPath, args: [join(HOME, 'worker.mjs')], stdinPrompt: true, parse: 'raw' },
        capabilities: { steer: false, sessionResume: false, worktree: false, structuredOutput: true, mcp: false, fork: false },
      }),
    });
    check('注册 worker', registered.status === 200 || registered.status === 201, await registered.text());

    const d = await fetch(BASE + '/v1/delegate', { method: 'POST', headers: H, body: JSON.stringify({ to: 'worker', task: 'live check', mode: 'async', timeout_s: 20 }) });
    const dj = await d.json();
    check('委派被接受', d.status === 200 && typeof dj.taskId === 'string' && typeof dj.childThreadId === 'string', JSON.stringify(dj));

    let thread = null;
    const deadline = Date.now() + 20000;
    while (Date.now() < deadline && thread?.thread?.status !== 'completed' && thread?.thread?.status !== 'failed') {
      const r = await fetch(BASE + '/v1/threads/' + dj.childThreadId, { headers: H, signal: AbortSignal.timeout(2000) });
      if (!r.ok) throw new Error('读取线程失败: HTTP ' + r.status);
      thread = await r.json();
      if (thread?.thread?.status !== 'completed' && thread?.thread?.status !== 'failed') await sleep(150);
    }
    check('线程进入终态', thread?.thread?.status === 'completed' || thread?.thread?.status === 'failed', JSON.stringify(thread?.thread));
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
    if (hub) await stopChild(hub);
    rmSync(HOME, { recursive: true, force: true });
  }

  if (failures) { console.error(failures + ' 项失败'); console.error(logs.slice(-1000)); process.exitCode = 1; return; }
  console.log('live-usability-check: 可用');
}

main().catch((err) => { console.error(err); process.exitCode = 1; });