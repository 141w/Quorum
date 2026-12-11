#!/usr/bin/env node
/**
 * 远端执行真·集成测试（无需真实 sshd）：
 * 用一个假 ssh（scripts/fixtures/fake-ssh.mjs）按 OpenSSH 语义解析参数并本机执行远端命令，
 * 从而在不依赖网络的情况下真实走通 delegate_task(host=ssh) → Waker → ssh 包装 → 远端 cwd/env → 回传。
 * 关键：假 ssh 若把 "--"（放错位置）当远端命令首 token，sh 会失败 —— 真实暴露历史 bug。
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync, readFileSync, chmodSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url)).replace(/\/$/, '');
const HOME = join(ROOT, '.host-remote-exec-home');
const BIN = join(HOME, 'bin');
const PORT = 7813;
const BASE = 'http://127.0.0.1:' + PORT;

let failures = 0;
function check(name, cond, extra = '') {
  console.log((cond ? '  PASS ' : '  FAIL ') + name + (cond || !extra ? '' : ' — ' + extra));
  if (!cond) failures++;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function setup() {
  rmSync(HOME, { recursive: true, force: true });
  mkdirSync(BIN, { recursive: true });
  // 可执行的 ssh shim：转发到 fake-ssh.mjs（用绝对 node 路径）
  const shim = '#!/bin/sh\nexec "' + process.execPath + '" "' + join(ROOT, 'scripts/fixtures/fake-ssh.mjs') + '" "$@"\n';
  writeFileSync(join(BIN, 'ssh'), shim);
  chmodSync(join(BIN, 'ssh'), 0o755);
  // 远端 worker：回显 stdin 的摘要（含是否收到任务原文，证明 stdin 真的经 ssh 到了远端 worker）
  writeFileSync(join(HOME, 'echo-worker.mjs'), `
let input = '';
for await (const c of process.stdin) input += c;
process.stdout.write('remote-echo:len=' + input.length + ';hasTask=' + input.includes('remote-ping-42'));
`);
  const token = 'p0-secret-remote-exec-' + Date.now();
  const human = { id: 'human', runtime: 'human', displayName: '人类观察员', cwd: ROOT, skills: [], wakeMode: 'manual', wake: { command: '', args: [], stdinPrompt: true, parse: 'raw' }, role: 'human', dispatchable: false, token, createdAt: new Date().toISOString() };
  writeFileSync(join(HOME, 'hub.json'), JSON.stringify({ port: PORT, host: '127.0.0.1', agents: [human] }, null, 2));
  return token;
}

async function main() {
  const token = setup();
  const hub = spawn(process.execPath, [join(ROOT, 'dist/main.js'), 'serve'], {
    env: { ...process.env, AGENT_HUB_HOME: HOME, PATH: BIN + ':' + process.env.PATH, FAKE_SSH_LOG: join(HOME, 'ssh-invocations.log') },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let hubOut = '';
  hub.stdout.on('data', (d) => { hubOut += d.toString(); });
  hub.stderr.on('data', (d) => { hubOut += d.toString(); });

  const H = { 'Authorization': 'Bearer ' + token, 'Content-Type': 'application/json' };
  const api = async (path, init = {}) => {
    const res = await fetch(BASE + path, { ...init, headers: { ...H, ...(init.headers ?? {}) } });
    const text = await res.text();
    let json = null; try { json = JSON.parse(text); } catch {}
    return { status: res.status, json, text };
  };
  const mcp = (name, args) => api('/mcp', { method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) });

  let ready = false;
  for (let i = 0; i < 80; i++) { try { const r = await fetch(BASE + '/v1/health'); if (r.ok) { ready = true; break; } } catch {} await sleep(200); }
  if (!ready) { console.error('Hub 未在预期时间内启动（端口 ' + PORT + ' 可能被占用或 dist 缺失）'); console.error(hubOut.slice(-1500)); try { hub.kill('SIGKILL'); } catch {} process.exit(1); }

  try {
    const add = await api('/v1/agents', { method: 'POST', body: JSON.stringify({
      id: 'echo-worker', runtime: 'generic', cwd: ROOT, skills: ['echo'], wake_mode: 'consult',
      wake: { command: process.execPath, args: [join(HOME, 'echo-worker.mjs')], stdinPrompt: true, parse: 'raw' },
    }) });
    check('注册本地 Agent 成功', add.status === 200 || add.status === 201, add.text.slice(0, 200));

    const cfgPath = join(HOME, 'hub.json');
    const cfg = JSON.parse(readFileSync(cfgPath, 'utf8'));
    cfg.hosts = [{ id: 'loopback', kind: 'ssh', target: 'localhost', cwd: ROOT }];
    writeFileSync(cfgPath, JSON.stringify(cfg, null, 2));
    await sleep(500);

    const r = await mcp('delegate_task', { to: 'echo-worker', task: 'remote-ping-42', mode: 'wait', timeout_s: 30, host: 'loopback' });
    const t = r.json?.result?.content?.[0]?.text ?? r.text;
    // 三重证据证明「真的走了 ssh 到远端 worker」而非本地回退：
    // 1) worker 回显 remote-echo 且 hasTask=true（stdin 提示词经 ssh 到达远端）
    // 2) 假 ssh 记录到了 localhost 调用（命令确实经过 ssh）
    check('远端 worker 收到经 ssh 转发的 stdin 任务', t.includes('remote-echo') && t.includes('hasTask=true'), String(t).slice(0, 400));
    let invocations = '';
    try { invocations = readFileSync(join(HOME, 'ssh-invocations.log'), 'utf8'); } catch {}
    check('命令确实经 ssh（记录到 localhost 调用）', invocations.includes('localhost'), JSON.stringify(invocations.slice(0, 120)));
    check('远端任务记录 host=loopback', t.includes('loopback'), String(t).slice(0, 400));
  } finally {
    hub.kill('SIGTERM'); await sleep(300); try { hub.kill('SIGKILL'); } catch {}
  }

  if (failures) { console.error(failures + ' 项失败'); console.error(hubOut.slice(-2000)); process.exit(1); }
  console.log('host-remote-exec-test: 全部通过');
}
main().catch((e) => { console.error(e); process.exit(1); });
