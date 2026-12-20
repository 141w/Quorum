#!/usr/bin/env node
/**
 * 远端执行真·集成测试（无需真实 sshd）：
 * 用一个假 ssh（scripts/fixtures/fake-ssh.mjs）按 OpenSSH 语义解析参数并本机执行远端命令，
 * 从而在不依赖网络的情况下真实走通 delegate_task(host=ssh) → Waker → ssh 包装 → 远端 cwd/env → 回传。
 * 关键：假 ssh 若把 "--"（放错位置）当远端命令首 token，sh 会失败 —— 真实暴露历史 bug。
 */
import { spawn } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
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

function setup(home, port) {
  const bin = join(home, 'bin');
  mkdirSync(bin, { recursive: true });
  // 可执行的 ssh shim：转发到 fake-ssh.mjs（用绝对 node 路径）
  const shim = '#!/bin/sh\nexec "' + process.execPath + '" "' + join(ROOT, 'scripts/fixtures/fake-ssh.mjs') + '" "$@"\n';
  writeFileSync(join(bin, 'ssh'), shim);
  chmodSync(join(bin, 'ssh'), 0o755);
  // 远端 worker：回显 stdin 的摘要（含是否收到任务原文，证明 stdin 真的经 ssh 到了远端 worker）
  writeFileSync(join(home, 'echo-worker.mjs'), `
let input = '';
for await (const c of process.stdin) input += c;
process.stdout.write('remote-echo:len=' + input.length + ';hasTask=' + input.includes('remote-ping-42'));
`);
  writeFileSync(join(home, 'hub.json'), JSON.stringify({ port, host: '127.0.0.1', agents: [] }, null, 2));
  return bin;
}

async function main() {
  const HOME = mkdtempSync(join(tmpdir(), 'quorum-host-remote-exec-'));
  const PORT = await freePort();
  const BASE = 'http://127.0.0.1:' + PORT;
  let hub = null;
  let hubOut = '';
  try {
    const bin = setup(HOME, PORT);
    hub = spawn(process.execPath, [join(ROOT, 'dist', 'main.js'), 'serve', '--port', String(PORT)], {
      env: { ...process.env, AGENT_HUB_HOME: HOME, PATH: bin + delimiter + (process.env.PATH ?? ''), FAKE_SSH_LOG: join(HOME, 'ssh-invocations.log') },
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
      let json = null; try { json = JSON.parse(text); } catch {}
      return { status: res.status, json, text };
    };
    const mcp = (name, args) => api('/mcp', { method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) });

    const add = await api('/v1/agents', { method: 'POST', body: JSON.stringify({
      id: 'echo-worker', runtime: 'generic', cwd: ROOT, skills: ['echo'], wake_mode: 'consult',
      wake: { command: process.execPath, args: [join(HOME, 'echo-worker.mjs')], stdinPrompt: true, parse: 'raw' },
    }) });
    check('注册本地 Agent 成功', add.status === 200 || add.status === 201, add.text.slice(0, 200));

    const cfg = JSON.parse(readFileSync(cfgPath, 'utf8'));
    cfg.hosts = [{ id: 'loopback', kind: 'ssh', target: 'localhost', cwd: ROOT }];
    writeFileSync(cfgPath, JSON.stringify(cfg, null, 2));
    await sleep(500);

    const r = await mcp('delegate_task', { to: 'echo-worker', task: 'remote-ping-42', mode: 'wait', timeout_s: 30, host: 'loopback' });
    let result = null;
    try { result = JSON.parse(r.json?.result?.content?.[0]?.text ?? ''); } catch { /* 非 JSON 失败 */ }
    check('远端委派 MCP 成功', r.status === 200 && !r.json?.error && r.json?.result?.isError !== true, r.text.slice(0, 300));
    check('远端委派终态 completed', result?.status === 'completed' && typeof result?.taskId === 'string', result);
    check('远端 answer 含 stdin 回显', typeof result?.answer === 'string' && result.answer.includes('remote-echo') && result.answer.includes('hasTask=true'), result?.answer);
    check('远端任务记录 host=loopback', result?.host === 'loopback', result?.host);
    let invocations = '';
    try { invocations = readFileSync(join(HOME, 'ssh-invocations.log'), 'utf8'); } catch {}
    check('命令确实经 ssh（记录到 localhost 调用）', invocations.includes('localhost'), JSON.stringify(invocations.slice(0, 120)));
  } finally {
    if (hub) await stopChild(hub);
    rmSync(HOME, { recursive: true, force: true });
  }

  if (failures) { console.error(failures + ' 项失败'); console.error(hubOut.slice(-2000)); process.exitCode = 1; return; }
  console.log('host-remote-exec-test: 全部通过');
}

main().catch((e) => { console.error(e); process.exitCode = 1; });