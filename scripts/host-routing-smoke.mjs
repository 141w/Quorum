#!/usr/bin/env node
/**
 * 多宿主路由端到端验证：
 * 1. hub.json 配一个 ssh 宿主（指向本机 localhost，需已配好免密），delegate_task 带 host 时应走 ssh 包装；
 * 2. 未指定 host 时行为与之前完全一致（local）；
 * 3. 未知 host 明确报 400，不静默降级。
 *
 * 该脚本不消耗模型额度：被委派的 "Agent" 是 /bin/cat 之类的假 worker。
 */
import { spawn } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url)).replace(/\/$/, '');
const HOME = join(ROOT, '.host-routing-home');
const PORT = 7812;
const BASE = 'http://127.0.0.1:' + PORT;

let failures = 0;
function check(name, cond, extra = '') {
  console.log((cond ? '  PASS ' : '  FAIL ') + name + (cond || !extra ? '' : ' — ' + extra));
  if (!cond) failures++;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function resetHome() {
  rmSync(HOME, { recursive: true, force: true });
  mkdirSync(HOME, { recursive: true });
  // 假 worker：读 stdin 原样回显，证明提示词确实被送进了远端命令
  writeFileSync(join(HOME, 'echo-worker.mjs'), `
let input = '';
for await (const c of process.stdin) input += c;
process.stdout.write('remote-echo: ' + input.trim().slice(0, 60));
`);
}

async function main() {
  resetHome();
  // Hub 不自动建 human Agent；直接写一份带 human 的最小配置，并复用它的 token。
  const token = 'host-routing-test-token';
  const human = { id: 'human', runtime: 'human', displayName: '人类观察员', cwd: ROOT, skills: [], wakeMode: 'manual', wake: { command: '', args: [], stdinPrompt: true, parse: 'raw' }, role: 'human', dispatchable: false, token, createdAt: new Date().toISOString() };
  writeFileSync(join(HOME, 'hub.json'), JSON.stringify({ port: PORT, host: '127.0.0.1', agents: [human] }, null, 2));

  // 1) 启动 Hub（端口来自 hub.json；serve 不读 PORT 环境变量）
  const hub = spawn(process.execPath, [join(ROOT, 'dist/main.js'), 'serve'], {
    env: { ...process.env, AGENT_HUB_HOME: HOME },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let hubOut = '';
  hub.stdout.on('data', (d) => { hubOut += d.toString(); });
  hub.stderr.on('data', (d) => { hubOut += d.toString(); });

  const H = { 'Authorization': 'Bearer ' + token, 'Content-Type': 'application/json' };
  const api = async (path, init = {}) => {
    const res = await fetch(BASE + path, { ...init, headers: { ...H, ...(init.headers ?? {}) } });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* 非 JSON */ }
    return { status: res.status, json, text };
  };

  // 等 Hub 起来（起不来就带 hub 输出退出，避免后续请求报无关错误）
  let ready = false;
  for (let i = 0; i < 60; i++) {
    try { const r = await fetch(BASE + '/v1/health'); if (r.ok) { ready = true; break; } } catch { /* 还没起 */ }
    await sleep(200);
  }
  if (!ready) {
    console.error('Hub 未在预期时间内启动（端口 ' + PORT + ' 可能被占用或 dist 缺失）');
    console.error(hubOut.slice(-1500));
    try { hub.kill('SIGKILL'); } catch { /* 已退出 */ }
    process.exit(1);
  }

  try {
    // 2) 注册一个本地 Agent 与一个远端宿主
    const add = await api('/v1/agents', { method: 'POST', body: JSON.stringify({
      id: 'echo-worker', runtime: 'generic', cwd: ROOT, skills: ['echo'],
      wake_mode: 'consult',
      wake: { command: process.execPath, args: [join(HOME, 'echo-worker.mjs')], stdinPrompt: true, parse: 'raw' },
    }) });
    check('注册本地 Agent 成功', add.status === 200 || add.status === 201, add.text.slice(0, 200));

    // 写入 ssh 宿主（指向本机，依赖已配置的免密登录）
    const cfgPath = join(HOME, 'hub.json');
    const cfg = JSON.parse(readFileSync(cfgPath, 'utf8'));
    cfg.hosts = [{ id: 'loopback', kind: 'ssh', target: 'localhost', cwd: ROOT }];
    writeFileSync(cfgPath, JSON.stringify(cfg, null, 2));

    await sleep(400); // 等 mtime 热重载

    // 3) 未知 host 明确报错
    const bad = await api('/mcp', { method: 'POST', body: JSON.stringify({
      jsonrpc: '2.0', id: 1, method: 'tools/call',
      params: { name: 'delegate_task', arguments: { to: 'echo-worker', task: 'hi', host: 'nope' } },
    }) });
    const badText = bad.json?.result?.content?.[0]?.text ?? bad.text;
    check('未知宿主返回 host_not_found', badText.includes('host_not_found') || badText.includes('未知执行宿主'), String(badText).slice(0, 200));

    // 4) 本地宿主：行为不变
    const local = await api('/mcp', { method: 'POST', body: JSON.stringify({
      jsonrpc: '2.0', id: 2, method: 'tools/call',
      params: { name: 'delegate_task', arguments: { to: 'echo-worker', task: 'local-hello', mode: 'wait', timeout_s: 20 } },
    }) });
    const localText = local.json?.result?.content?.[0]?.text ?? local.text;
    let localJson = null; try { localJson = JSON.parse(localText); } catch { /* 非 JSON */ }
    // 断言结构化字段，而不是「答案里出现 completed 字样」——后者在 stdin 没送达时也可能假通过。
    check('本机委派正常返回（completed 且有非空 answer）', localJson?.status === 'completed' && typeof localJson?.answer === 'string' && localJson.answer.length > 0, String(localText).slice(0, 300));

    // 5) 远端宿主：走 ssh 包装。先用 host-router 的 probeHost 探测 loopback 是否真的可达（决定断言还是 SKIP）。
    const { probeHost } = await import('file://' + join(ROOT, 'dist/host-router.js'));
    const probeRes = probeHost({ id: 'loopback', kind: 'ssh', target: 'localhost', cwd: ROOT });
    const sshReachable = probeRes.ok; // 直接取权威布尔，别用正则匹配 detail（'unreachable' 会误命中）
    const remote = await api('/mcp', { method: 'POST', body: JSON.stringify({
      jsonrpc: '2.0', id: 3, method: 'tools/call',
      params: { name: 'delegate_task', arguments: { to: 'echo-worker', task: 'remote-hello', mode: 'wait', timeout_s: 30, host: 'loopback' } },
    }) });
    const remoteText = remote.json?.result?.content?.[0]?.text ?? remote.text;
    // 可达要求真正的远端回显；不可达时明确 SKIP（不计 PASS），避免把 ssh 连接错误误判为「远端正常」。
    if (sshReachable) {
      check('远端宿主委派经 ssh 并回传真实输出', remoteText.includes('remote-echo'), String(remoteText).slice(0, 400));
      check('远端任务记录 host=loopback', remoteText.includes('loopback'), String(remoteText).slice(0, 400));
    } else {
      console.log('  SKIP 远端执行断言（本机 sshd 不可达: ' + String(probeRes.detail).slice(0, 100) + '）');
    }

    // 6) hosts CLI 的 configuredHosts 应含 loopback
    const scan = await api('/v1/hosts');
    const ch = scan.json?.configuredHosts ?? [];
    check('hosts 输出包含已配置宿主', Array.isArray(ch) && ch.some((h) => h.id === 'loopback'), JSON.stringify(ch).slice(0, 300));
  } finally {
    hub.kill('SIGTERM');
    await sleep(300);
    try { hub.kill('SIGKILL'); } catch { /* 已退出 */ }
  }

  if (failures) {
    console.error(failures + ' 项失败');
    console.error('--- hub 输出 ---');
    console.error(hubOut.slice(-2000));
    process.exit(1);
  }
  console.log('host-routing-smoke: 全部通过');
}

main().catch((e) => { console.error(e); process.exit(1); });
