#!/usr/bin/env node
/**
 * MCP stdio 垫片冒烟：经 stdio 走 initialize → tools/list → tools/call。
 * 运行：node scripts/mcp-shim-smoke.mjs
 */
import { spawn } from 'node:child_process';
import { mkdirSync, rmSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url)).replace(/\/$/, '');
const HOME = join(ROOT, '.mcp-shim-smoke-home');
const PORT = 7801;
const URL_BASE = 'http://127.0.0.1:' + PORT;

let failures = 0;
function check(name, cond, extra) {
  console.log((cond ? '  PASS ' : '  FAIL ') + name);
  if (!cond) { failures++; if (extra !== undefined) console.log('        -> ' + JSON.stringify(extra).slice(0, 300)); }
}

async function main() {
  rmSync(HOME, { recursive: true, force: true });
  mkdirSync(HOME, { recursive: true });
  const serve = spawn(process.execPath, [join(ROOT, 'dist', 'main.js'), 'serve', '--port', String(PORT)],
    { cwd: ROOT, env: { ...process.env, AGENT_HUB_HOME: HOME }, stdio: ['ignore', 'pipe', 'pipe'] });
  serve.stderr.on('data', () => {});
  const t0 = Date.now();
  for (;;) {
    try { if ((await fetch(URL_BASE + '/v1/health')).ok) break; } catch { /* retry */ }
    if (Date.now() - t0 > 15000) throw new Error('Hub 未就绪');
    await new Promise((r) => setTimeout(r, 300));
  }
  const hubJson = JSON.parse(readFileSync(join(HOME, 'hub.json'), 'utf8'));
  const token = hubJson.agents.find((a) => a.id === 'human').token;

  const shim = spawn(process.execPath, [join(ROOT, 'dist', 'main.js'), 'mcp'], {
    cwd: ROOT,
    env: { ...process.env, AGENT_HUB_URL: URL_BASE, AGENT_HUB_TOKEN: token },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let buf = '';
  shim.stdout.on('data', (d) => { buf += d.toString(); });
  const pending = new Map();
  let nextId = 1;
  function rpc(method, params) {
    const id = nextId++;
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      shim.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
      setTimeout(() => { if (pending.has(id)) { pending.delete(id); reject(new Error('rpc 超时: ' + method)); } }, 15000);
    });
  }
  // 逐行读取 JSON-RPC 响应
  const reader = (async () => {
    for (;;) {
      const nl = buf.indexOf('\n');
      if (nl < 0) { await new Promise((r) => setTimeout(r, 50)); continue; }
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line) continue;
      let msg;
      try { msg = JSON.parse(line); } catch { continue; }
      if (msg.id !== undefined && pending.has(msg.id)) {
        const p = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) p.reject(new Error(msg.error.message));
        else p.resolve(msg.result);
      }
    }
  })();
  void reader;

  try {
    console.log('1) initialize');
    const init = await rpc('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'shim-smoke', version: '1' } });
    check('返回 serverInfo', !!init.serverInfo && init.serverInfo.name === 'agent-hub', init);

    console.log('2) tools/list');
    const list = await rpc('tools/list', {});
    const names = (list.tools ?? []).map((t) => t.name);
    check('工具数 >= 16', names.length >= 16, names.length);
    check('含编排 10 件套', ['orchestrator_capabilities', 'delegate_task', 'task_status', 'task_cancel', 'thread_send', 'thread_read', 'thread_wait', 'submit_output', 'pending_request', 'handoff_create'].every((n) => names.includes(n)), names);

    console.log('3) tools/call orchestrator_capabilities（经 stdio → Hub /mcp）');
    const caps = await rpc('tools/call', { name: 'orchestrator_capabilities', arguments: {} });
    const text = caps.content?.[0]?.text ?? '';
    let obj = null;
    try { obj = JSON.parse(text); } catch { /* ignore */ }
    check('返回 agents 清单', !!obj && Array.isArray(obj.agents), text.slice(0, 120));
    check('isError 未置位', caps.isError !== true, caps.isError);

    console.log('4) tools/call delegate_task（业务校验经垫片透传）');
    const addWeb = await fetch(URL_BASE + '/v1/agents', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      body: JSON.stringify({ id: 'web-ai', runtime: 'human', wake_mode: 'manual', display_name: '网页版AI' }),
    });
    check('注册 manual Agent 201', addWeb.status === 201, await addWeb.text());
    const del = await rpc('tools/call', {
      name: 'delegate_task',
      arguments: { to: 'web-ai', task: 'x' },
    });
    check('委派给 manual 身份被拒并给出原因', del.isError === true && /manual/.test(del.content?.[0]?.text ?? ''), del.content?.[0]?.text);
  } finally {
    shim.kill('SIGTERM');
    serve.kill('SIGTERM');
  }

  console.log(failures === 0 ? '\nmcp-shim-smoke: 全部通过' : '\nmcp-shim-smoke: ' + failures + ' 项失败');
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err) => { console.error(err); process.exit(1); });
