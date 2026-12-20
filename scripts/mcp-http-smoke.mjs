#!/usr/bin/env node
/**
 * HTTP MCP 网关冒烟：initialize / tools/list / tools/call / 鉴权 / 错误码。
 * 运行：node scripts/mcp-http-smoke.mjs
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url)).replace(/\/$/, '');

let failures = 0;
function check(name, cond, extra) {
  console.log((cond ? '  PASS ' : '  FAIL ') + name);
  if (!cond) { failures++; if (extra !== undefined) console.log('        -> ' + JSON.stringify(extra).slice(0, 300)); }
}

const ECHO = "let input='';for await (const c of process.stdin) input += c;process.stdout.write('echo:' + String(input).slice(0,60));";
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

async function main() {
  const HOME = mkdtempSync(join(tmpdir(), 'quorum-mcp-http-smoke-'));
  const PORT = await freePort();
  const URL_BASE = 'http://127.0.0.1:' + PORT;
  let serve = null;
  let logs = '';
  try {
    writeFileSync(join(HOME, 'echo.mjs'), ECHO);
    serve = spawn(process.execPath, [join(ROOT, 'dist', 'main.js'), 'serve', '--port', String(PORT)],
      { cwd: ROOT, env: { ...process.env, AGENT_HUB_HOME: HOME }, stdio: ['ignore', 'pipe', 'pipe'], detached: process.platform !== 'win32' });
    serve.stdout.on('data', (d) => { logs += d; });
    serve.stderr.on('data', (d) => { logs += d; });
    serve.on('error', (err) => { logs += String(err); });

    await waitForReady(serve, URL_BASE, HOME, () => logs);
    const hubJson = JSON.parse(readFileSync(join(HOME, 'hub.json'), 'utf8'));
    const token = hubJson.agents.find((a) => a.id === 'human').token;

    const rpc = async (method, params, tok = token, withId = true) => {
      const body = { jsonrpc: '2.0', method, ...(withId ? { id: Date.now() % 100000 } : {}), ...(params !== undefined ? { params } : {}) };
      const res = await fetch(URL_BASE + '/mcp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(tok ? { Authorization: 'Bearer ' + tok } : {}) },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(30000),
      });
      let json = null;
      try { json = await res.json(); } catch { /* 202 空体 */ }
      return { status: res.status, json };
    };

    console.log('1) initialize / 通知');
    const init = await rpc('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'smoke', version: '1' } });
    check('initialize 200', init.status === 200, init.status);
    check('返回 protocolVersion/serverInfo/capabilities',
      init.json?.result?.protocolVersion === '2024-11-05' && init.json.result.serverInfo.name === 'agent-hub' && init.json.result.capabilities.tools, init.json);
    const note = await rpc('notifications/initialized', {}, token, false);
    check('通知返回 202 空体', note.status === 202, note.status);

    console.log('2) tools/list');
    const list = await rpc('tools/list', {});
    const names = (list.json?.result?.tools ?? []).map((t) => t.name);
    const ORCH = ['orchestrator_capabilities', 'delegate_task', 'task_status', 'task_cancel', 'thread_send', 'thread_read', 'thread_wait', 'submit_output', 'pending_request', 'handoff_create'];
    const LEGACY = ['list_agents', 'ask_agent', 'check_thread', 'reply', 'post_message', 'close_thread'];
    const SESSION = ['session_bind', 'session_sync_turn'];
    check('19 个工具全部在目录里',
      names.length === 19 && ORCH.every((n) => names.includes(n)) &&
      LEGACY.every((n) => names.includes(n)) && SESSION.every((n) => names.includes(n)), names);
    check('delegate_task 带 inputSchema 与必填', (() => {
      const t = list.json.result.tools.find((x) => x.name === 'delegate_task');
      return t && t.inputSchema && JSON.stringify(t.inputSchema.required).includes('to') && JSON.stringify(t.inputSchema.required).includes('task');
    })());

    console.log('3) tools/call orchestrator_capabilities');
    const caps = await rpc('tools/call', { name: 'orchestrator_capabilities', arguments: {} });
    let capsObj = null;
    try { capsObj = JSON.parse(caps.json?.result?.content?.[0]?.text ?? ''); } catch { /* ignore */ }
    check('返回可解析的 agents 清单', !!capsObj && Array.isArray(capsObj.agents) && capsObj.agents.some((a) => a.id === 'human'), capsObj?.agents?.length);
    check('带 limits 与推荐角色', !!capsObj?.limits && Array.isArray(capsObj?.recommended_roles), capsObj?.recommended_roles);

    console.log('4) tools/call delegate_task 全链路');
    const add = await fetch(URL_BASE + '/v1/agents', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      body: JSON.stringify({
        id: 'echo-mcp', runtime: 'generic', wake_mode: 'consult', cwd: ROOT,
        wake: { command: process.execPath, args: [join(HOME, 'echo.mjs')], stdinPrompt: true, parse: 'raw' },
      }),
    });
    check('注册 echo-mcp 201', add.status === 201, await add.text());
    const del = await rpc('tools/call', { name: 'delegate_task', arguments: { to: 'echo-mcp', task: 'MCP 委派', role: 'research', clientRequestId: 'mcp-1' } });
    let delObj = null;
    try { delObj = JSON.parse(del.json?.result?.content?.[0]?.text ?? ''); } catch { /* ignore */ }
    check('委派成功且拿到 taskId', !!delObj?.taskId && delObj.status === 'completed', delObj);
    check('answer 含 echo 回显', typeof delObj?.answer === 'string' && delObj.answer.includes('echo:'), delObj?.answer);
    const st = await rpc('tools/call', { name: 'task_status', arguments: { task_id: delObj.taskId } });
    const stObj = JSON.parse(st.json.result.content[0].text);
    check('task_status 一致', stObj.taskId === delObj.taskId && stObj.status === 'completed', stObj.status);

    console.log('5) 鉴权与错误码');
    const noAuth = await rpc('tools/list', {}, null);
    check('无 token 401', noAuth.status === 401, noAuth.status);
    const sess = await (await fetch(URL_BASE + '/v1/sessions', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      body: JSON.stringify({ capabilities: ['read'] }),
    })).json();
    const noCap = await rpc('tools/call', { name: 'delegate_task', arguments: { to: 'echo-mcp', task: 'x' } }, sess.token);
    check('read cap 调 delegate_task → -32000', noCap.json?.error?.code === -32000, noCap.json?.error);
    const readOk = await rpc('tools/call', { name: 'orchestrator_capabilities', arguments: {} }, sess.token);
    check('read cap 调 capabilities → 正常', !!readOk.json?.result?.content?.[0]?.text, readOk.json);
    const badMethod = await rpc('no/such/method', {});
    check('未知方法 -32601', badMethod.json?.error?.code === -32601, badMethod.json?.error);
    const badTool = await rpc('tools/call', { name: 'no_such_tool', arguments: {} });
    check('未知工具 -32602', badTool.json?.error?.code === -32602, badTool.json?.error);
  } finally {
    if (serve) await stopChild(serve);
    rmSync(HOME, { recursive: true, force: true });
  }

  console.log(failures === 0 ? '\nmcp-http-smoke: 全部通过' : '\nmcp-http-smoke: ' + failures + ' 项失败');
  process.exitCode = failures === 0 ? 0 : 1;
}

main().catch((err) => { console.error(err); process.exitCode = 1; });