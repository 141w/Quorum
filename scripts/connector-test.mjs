#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer as createNetServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { signConnectorBody } from '../dist/connectors.js';

const ROOT = process.cwd();
const HOME = mkdtempSync(join(tmpdir(), 'quorum-connector-'));
const PORT = await freePort();
const BASE = 'http://127.0.0.1:' + PORT;
const SECRET = 'test-connector-secret-0123456789';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const req = (path, init = {}) => fetch(BASE + path, { ...init, signal: AbortSignal.timeout(5000) });
function freePort() {
  return new Promise((resolve, reject) => {
    const server = createNetServer();
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      server.close(() => resolve(port));
    });
    server.on('error', reject);
  });
}
let failures = 0;
const check = (n, c, extra = '') => { console.log((c ? '  PASS ' : '  FAIL ') + n + (c || !extra ? '' : ' — ' + String(extra).slice(0, 300))); if (!c) failures++; };

writeFileSync(join(HOME, 'echo.mjs'), "let s='';for await (const c of process.stdin) s+=c;process.stdout.write('echo:'+s.trim().slice(0,40));");
writeFileSync(join(HOME, 'delegate.mjs'), "let s='';for await (const c of process.stdin) s+=c;process.stdout.write('delegated:'+s.trim().slice(0,40));");
const now = new Date().toISOString();
const mk = (id, runtime, role, wakeMode, wake, token) => ({
  id, runtime, displayName: id, cwd: ROOT, skills: [], wakeMode, wake, role,
  dispatchable: role === 'member', token, createdAt: now,
});
const human = mk('human', 'human', 'human', 'manual', { command: '', args: [], stdinPrompt: true, parse: 'raw' }, 'tok-human');
const bot = mk('slack-bot', 'generic', 'member', 'manual', { command: '', args: [], stdinPrompt: true, parse: 'raw' }, 'tok-bot');
const worker = mk('echo', 'generic', 'member', 'consult', { command: process.execPath, args: [join(HOME, 'echo.mjs')], stdinPrompt: true, parse: 'raw' }, 'tok-echo');
const delegateWorker = mk('delegate-echo', 'generic', 'member', 'consult', { command: process.execPath, args: [join(HOME, 'delegate.mjs')], stdinPrompt: true, parse: 'raw' }, 'tok-delegate');
writeFileSync(join(HOME, 'hub.json'), JSON.stringify({
  port: PORT, host: '127.0.0.1', agents: [human, bot, worker, delegateWorker],
  connectors: [{ id: 'slack', kind: 'webhook', agentId: 'slack-bot', secret: SECRET }],
}, null, 2));

let hub = null;
let out = '';
function startHub() {
  hub = spawn(process.execPath, [join(ROOT, 'dist/main.js'), 'serve'], { env: { ...process.env, AGENT_HUB_HOME: HOME }, stdio: ['ignore', 'pipe', 'pipe'] });
  hub.stdout.on('data', (d) => { out += d; });
  hub.stderr.on('data', (d) => { out += d; });
}
async function stopHub() {
  const child = hub;
  hub = null;
  if (!child) return;
  const exited = () => child.exitCode !== null || child.signalCode !== null;
  const waitExit = (timeoutMs) => {
    if (exited()) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        child.off('exit', onExit);
        reject(new Error('Hub 退出超时'));
      }, timeoutMs);
      const onExit = () => { clearTimeout(timer); resolve(); };
      child.once('exit', onExit);
    });
  };
  if (!exited()) child.kill('SIGTERM');
  try { await waitExit(3000); }
  catch {
    try { child.kill('SIGKILL'); } catch {}
    await waitExit(2000);
  }
}
async function waitReady() {
  const child = hub;
  for (let i = 0; i < 80; i++) {
    if (!child || child.exitCode !== null || child.signalCode !== null) return false;
    try { if ((await req('/v1/health')).ok) return true; } catch {}
    await sleep(200);
  }
  return false;
}

const postRaw = async (id, raw, headers) => {
  const r = await req('/v1/connectors/' + id + '/events', {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: raw,
  });
  const text = await r.text();
  let json = null; try { json = JSON.parse(text); } catch {}
  return { status: r.status, json, text };
};
const post = (id, body, opts = {}) => {
  const raw = JSON.stringify(body);
  return postRaw(id, raw, opts.headers ?? signConnectorBody(SECRET, raw, opts.nowMs));
};

try {
  startHub();
  if (!await waitReady()) throw new Error('hub not ready: ' + out.slice(-800));

  const firstRaw = JSON.stringify({ action: 'ask', to: 'echo', question: 'hello connector' });
  const firstHeaders = signConnectorBody(SECRET, firstRaw);
  const ok = await postRaw('slack', firstRaw, firstHeaders);
  check('签名正确时 ask 成功', ok.status === 200 && ok.json?.ok === true, ok.text);
  check('ask 返回 thread_id', typeof ok.json?.thread_id === 'string', ok.text);

  const bad = await post('slack', { action: 'ask', to: 'echo', question: 'x' }, { headers: { 'x-quorum-signature': 'sha256=' + '0'.repeat(64), 'x-quorum-timestamp': String(Math.floor(Date.now() / 1000)) } });
  check('签名错误 401', bad.status === 401, bad.text);

  const missing = await post('slack', { action: 'ask', to: 'echo', question: 'x' }, { headers: {} });
  check('缺少签名头 401', missing.status === 401, missing.text);

  const stale = await post('slack', { action: 'ask', to: 'echo', question: 'stale' }, { nowMs: Date.now() - 600_000 });
  check('时间戳过期 401', stale.status === 401, stale.text);

  const replay = await postRaw('slack', firstRaw, firstHeaders);
  check('同进程重复签名 409（重放拒绝）', replay.status === 409, replay.text);

  const unknown = await post('nope', { action: 'ask', to: 'echo', question: 'x' });
  check('未知连接器 404', unknown.status === 404, unknown.text);

  // 用独立目标：前面的 ask 会让 echo 保持 busy，不能验证 delegate 真的执行了工作。
  const del = await post('slack', { action: 'delegate', to: 'delegate-echo', task: 'connector task', mode: 'async' });
  check('delegate 动作成功', del.status === 200 && typeof del.json?.task_id === 'string', del.text);
  const taskId = del.json?.task_id;
  let task = null;
  for (let i = 0; i < 80 && typeof taskId === 'string'; i++) {
    const r = await req('/v1/tasks/' + taskId, { headers: { Authorization: 'Bearer tok-human' } });
    if (r.ok) { task = await r.json(); if (['completed', 'failed', 'canceled'].includes(task.status)) break; }
    await sleep(200);
  }
  check('委派任务执行完成并产出 worker 输出', task?.status === 'completed' && String(task?.answer ?? '').includes('delegated:'), JSON.stringify(task));

  const cfg = await req('/v1/config', { headers: { Authorization: 'Bearer tok-human' } });
  const cfgText = await cfg.text();
  let cfgJson = null; try { cfgJson = JSON.parse(cfgText); } catch {}
  const shapeOk = cfg.status === 200 && cfgJson?.port === PORT && Array.isArray(cfgJson?.agents) && cfgJson.agents.some((a) => a.id === 'slack-bot');
  check('GET /v1/config 返回 200 且包含预期的脱敏结构', shapeOk, cfgText.slice(0, 200));
  check('GET /v1/config 不泄露 connector secret', cfg.status === 200 && !cfgText.includes(SECRET), cfgText.slice(0, 200));

  await stopHub();
  startHub();
  if (!await waitReady()) throw new Error('hub restart failed: ' + out.slice(-800));
  const replayAfterRestart = await postRaw('slack', firstRaw, firstHeaders);
  check('Hub 重启后仍拒绝重放 409', replayAfterRestart.status === 409, replayAfterRestart.text);
} finally {
  await stopHub();
  rmSync(HOME, { recursive: true, force: true });
}

if (failures) { console.error(failures + ' 项失败'); console.error(out.slice(-1200)); process.exit(1); }
console.log('connector-test: 全部通过');
