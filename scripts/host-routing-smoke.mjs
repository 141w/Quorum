#!/usr/bin/env node
/**
 * 多宿主路由端到端验证：
 * 1. hub.json 配一个 ssh 宿主（指向本机 localhost，需已配好免密），delegate_task 带 host 时应走 ssh 包装；
 * 2. 未指定 host 时行为与之前完全一致（local）；
 * 3. 未知 host 明确报 400，不静默降级。
 *
 * 该脚本不消耗模型额度：被委派的 "Agent" 是假 worker。
 * 远端前置条件不满足时默认失败；只有显式 HOST_ROUTING_SKIP_REMOTE=1 才跳过远端断言。
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url)).replace(/\/$/, '');

let failures = 0;
function check(name, cond, extra = '') {
  console.log((cond ? '  PASS ' : '  FAIL ') + name + (cond || !extra ? '' : ' — ' + extra));
  if (!cond) failures++;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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
      if (res.ok && json.ok === true && json.agents === 1 && logs().includes('home=' + home)) return json;
    } catch { /* 还没起来 */ }
    await sleep(100);
  }
  throw new Error('Hub 未就绪（15s）: ' + logs().slice(-800));
}

function toolResult(response) {
  if (response.status !== 200 || response.json?.error || response.json?.result?.isError === true) return null;
  const text = response.json?.result?.content?.[0]?.text;
  if (typeof text !== 'string') return null;
  try { return JSON.parse(text); } catch { return null; }
}

async function main() {
  const HOME = mkdtempSync(join(tmpdir(), 'quorum-host-routing-'));
  const PORT = await freePort();
  const BASE = 'http://127.0.0.1:' + PORT;
  let hub = null;
  let hubOut = '';
  try {
    // 假 worker：读 stdin 原样回显，证明提示词确实被送进了远端命令
    writeFileSync(join(HOME, 'echo-worker.mjs'), `
let input = '';
for await (const c of process.stdin) input += c;
process.stdout.write('remote-echo: ' + input.trim().slice(0, 60));
`);
    writeFileSync(join(HOME, 'hub.json'), JSON.stringify({ port: PORT, host: '127.0.0.1', agents: [] }, null, 2));

    hub = spawn(process.execPath, [join(ROOT, 'dist', 'main.js'), 'serve', '--port', String(PORT)], {
      env: { ...process.env, AGENT_HUB_HOME: HOME },
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: process.platform !== 'win32',
    });
    hub.stdout.on('data', (d) => { hubOut += d.toString(); });
    hub.stderr.on('data', (d) => { hubOut += d.toString(); });
    hub.on('error', (err) => { hubOut += String(err); });

    await waitForReady(hub, BASE, HOME, () => hubOut);
    const cfgPath = join(HOME, 'hub.json');
    const token = JSON.parse(readFileSync(cfgPath, 'utf8')).agents.find((a) => a.id === 'human').token;
    const H = { 'Authorization': 'Bearer ' + token, 'Content-Type': 'application/json' };
    const api = async (path, init = {}) => {
      const res = await fetch(BASE + path, { ...init, headers: { ...H, ...(init.headers ?? {}) }, signal: AbortSignal.timeout(45000) });
      const text = await res.text();
      let json = null;
      try { json = JSON.parse(text); } catch { /* 非 JSON */ }
      return { status: res.status, json, text };
    };

    const add = await api('/v1/agents', { method: 'POST', body: JSON.stringify({
      id: 'echo-worker', runtime: 'generic', cwd: ROOT, skills: ['echo'],
      wake_mode: 'consult',
      wake: { command: process.execPath, args: [join(HOME, 'echo-worker.mjs')], stdinPrompt: true, parse: 'raw' },
    }) });
    check('注册本地 Agent 成功', add.status === 200 || add.status === 201, add.text.slice(0, 200));

    const cfg = JSON.parse(readFileSync(cfgPath, 'utf8'));
    cfg.hosts = [{ id: 'loopback', kind: 'ssh', target: 'localhost', cwd: ROOT }];
    writeFileSync(cfgPath, JSON.stringify(cfg, null, 2));
    await sleep(400); // 等 mtime 热重载

    const bad = await api('/mcp', { method: 'POST', body: JSON.stringify({
      jsonrpc: '2.0', id: 1, method: 'tools/call',
      params: { name: 'delegate_task', arguments: { to: 'echo-worker', task: 'hi', host: 'nope' } },
    }) });
    const badText = bad.json?.result?.content?.[0]?.text ?? bad.text;
    check('未知宿主返回 host_not_found', badText.includes('host_not_found') || badText.includes('未知执行宿主'), String(badText).slice(0, 200));

    const local = await api('/mcp', { method: 'POST', body: JSON.stringify({
      jsonrpc: '2.0', id: 2, method: 'tools/call',
      params: { name: 'delegate_task', arguments: { to: 'echo-worker', task: 'local-hello', mode: 'wait', timeout_s: 20 } },
    }) });
    const localJson = toolResult(local);
    check('本机委派正常返回（completed 且有非空 answer）', localJson?.status === 'completed' && typeof localJson?.answer === 'string' && localJson.answer.length > 0, local.text.slice(0, 300));

    const { probeHost } = await import('file://' + join(ROOT, 'dist/host-router.js'));
    const probeRes = probeHost({ id: 'loopback', kind: 'ssh', target: 'localhost', cwd: ROOT });
    if (!probeRes.ok && process.env.HOST_ROUTING_SKIP_REMOTE === '1') {
      console.log('  SKIP 远端执行断言（显式跳过；sshd 不可达: ' + String(probeRes.detail).slice(0, 100) + '）');
    } else {
      const remote = await api('/mcp', { method: 'POST', body: JSON.stringify({
        jsonrpc: '2.0', id: 3, method: 'tools/call',
        params: { name: 'delegate_task', arguments: { to: 'echo-worker', task: 'remote-hello', mode: 'wait', timeout_s: 30, host: 'loopback' } },
      }) });
      const remoteJson = toolResult(remote);
      check('远端宿主委派经 ssh 并回传真实输出', remoteJson?.status === 'completed' && typeof remoteJson?.answer === 'string' && remoteJson.answer.includes('remote-echo'), remote.text.slice(0, 400));
      check('远端任务记录 host=loopback', remoteJson?.host === 'loopback', remoteJson?.host);
    }

    const scan = await api('/v1/hosts');
    const ch = scan.json?.configuredHosts ?? [];
    check('hosts 输出包含已配置宿主', Array.isArray(ch) && ch.some((h) => h.id === 'loopback'), JSON.stringify(ch).slice(0, 300));
  } finally {
    if (hub) await stopChild(hub);
    rmSync(HOME, { recursive: true, force: true });
  }

  if (failures) {
    console.error(failures + ' 项失败');
    console.error('--- hub 输出 ---');
    console.error(hubOut.slice(-2000));
    process.exitCode = 1;
    return;
  }
  console.log('host-routing-smoke: 全部通过');
}

main().catch((e) => { console.error(e); process.exitCode = 1; });