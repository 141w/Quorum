#!/usr/bin/env node
/**
 * 会话级令牌冒烟：签发、cap 鉴权、过期、篡改、secret 权限。
 * 运行：node scripts/session-smoke.mjs
 */
import { spawn } from 'node:child_process';
import { mkdirSync, rmSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url)).replace(/\/$/, '');
const HOME = join(ROOT, '.session-smoke-home');
const PORT = 7794;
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
  const H = { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token };

  console.log('1) 静态 token 仍可用（兼容已安装 MCP 配置）');
  const agentsRes = await fetch(URL_BASE + '/v1/agents', { headers: H });
  check('GET /v1/agents 200', agentsRes.status === 200);
  const askGhost = await fetch(URL_BASE + '/v1/ask', { method: 'POST', headers: H, body: JSON.stringify({ to: 'ghost', question: 'x' }) });
  check('静态 token 可过会诊路由（404 即鉴权通过）', askGhost.status === 404, askGhost.status);

  console.log('2) 签发只读会话令牌');
  const issue = await fetch(URL_BASE + '/v1/sessions', {
    method: 'POST', headers: H,
    body: JSON.stringify({ capabilities: ['read'], ttlS: 600 }),
  });
  check('POST /v1/sessions 201', issue.status === 201, issue.status);
  const issued = await issue.json();
  const S = { 'Content-Type': 'application/json', Authorization: 'Bearer ' + issued.token };
  check('返回 token/expiresAt/capabilities', typeof issued.token === 'string' && typeof issued.expiresAt === 'string' && Array.isArray(issued.capabilities) && issued.capabilities[0] === 'read', issued);

  console.log('3) cap 鉴权');
  const viaSession = await fetch(URL_BASE + '/v1/agents', { headers: S });
  check('read cap：GET /v1/agents 200', viaSession.status === 200);
  const askDenied = await fetch(URL_BASE + '/v1/ask', { method: 'POST', headers: S, body: JSON.stringify({ to: 'ghost', question: 'x' }) });
  check('read cap：POST /v1/ask 403', askDenied.status === 403, askDenied.status);
  const replyDenied = await fetch(URL_BASE + '/v1/reply', { method: 'POST', headers: S, body: JSON.stringify({ thread_id: 'thr_x', text: 'y' }) });
  check('read cap：POST /v1/reply 403', replyDenied.status === 403, replyDenied.status);

  const issueOrch = await fetch(URL_BASE + '/v1/sessions', {
    method: 'POST', headers: H,
    body: JSON.stringify({ capabilities: ['read', 'orchestrate'], parentThreadId: 'thr_parent', ttlS: 300 }),
  });
  const orch = await issueOrch.json();
  const O = { 'Content-Type': 'application/json', Authorization: 'Bearer ' + orch.token };
  const askOk = await fetch(URL_BASE + '/v1/ask', { method: 'POST', headers: O, body: JSON.stringify({ to: 'ghost', question: 'x' }) });
  check('orchestrate cap：POST /v1/ask 到达业务层（404）', askOk.status === 404, askOk.status);
  const mintDenied = await fetch(URL_BASE + '/v1/sessions', { method: 'POST', headers: O, body: JSON.stringify({ capabilities: ['read'] }) });
  check('orchestrate 会话不能再签发会话（403）', mintDenied.status === 403, mintDenied.status);

  const badBind = await fetch(URL_BASE + '/mcp', {
    method: 'POST', headers: O,
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'delegate_task', arguments: { to: 'ghost', task: 'x', parentThreadId: 'thr_other' } } }),
  });
  const badBindText = await badBind.text();
  check('MCP delegate_task 拒绝跨绑定父线程', badBindText.includes('绑定线程'), badBindText.slice(0, 200));
  const scoped = await fetch(URL_BASE + '/mcp', {
    method: 'POST', headers: O,
    body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'delegate_task', arguments: { to: 'ghost', task: 'x' } } }),
  });
  const scopedText = await scoped.text();
  check('MCP delegate_task 缺省时继承绑定父线程并到达业务层', scopedText.includes('ghost') && !scopedText.includes('绑定线程'), scopedText.slice(0, 200));

  const issueSubmit = await fetch(URL_BASE + '/v1/sessions', { method: 'POST', headers: H, body: JSON.stringify({ capabilities: ['submit'] }) });
  const sub = await issueSubmit.json();
  const SB = { 'Content-Type': 'application/json', Authorization: 'Bearer ' + sub.token };
  const replyOk = await fetch(URL_BASE + '/v1/reply', { method: 'POST', headers: SB, body: JSON.stringify({ thread_id: 'thr_x', text: 'y' }) });
  check('submit cap：POST /v1/reply 到达业务层（404）', replyOk.status === 404, replyOk.status);

  console.log('4) 过期与篡改');
  // 用编译产物里的低层签名器直接构造一个已过期令牌（TTL 下限 60s，等不起）
  const { signClaims } = await import(join(ROOT, 'dist', 'session.js'));
  const past = Math.floor(Date.now() / 1000) - 10;
  const expTok = signClaims(HOME, { sub: 'human', thread: null, caps: ['read'], iat: past - 60, exp: past, jti: 'expired-test' });
  const expUse = await fetch(URL_BASE + '/v1/agents', { headers: { Authorization: 'Bearer ' + expTok } });
  check('过期令牌 401', expUse.status === 401, expUse.status);
  const future = signClaims(HOME, { sub: 'human', thread: null, caps: ['read'], iat: past - 60, exp: past + 600, jti: 'future-test' });
  const futUse = await fetch(URL_BASE + '/v1/agents', { headers: { Authorization: 'Bearer ' + future } });
  check('同 secret 签发的未过期令牌 200', futUse.status === 200, futUse.status);

  const tampered = issued.token.slice(0, -3) + 'AAA';
  const tamperUse = await fetch(URL_BASE + '/v1/agents', { headers: { Authorization: 'Bearer ' + tampered } });
  check('篡改签名 401', tamperUse.status === 401, tamperUse.status);

  const wrongSub = await fetch(URL_BASE + '/v1/threads', { headers: S });
  check('会话令牌可读线程列表', wrongSub.status === 200, wrongSub.status);

  console.log('5) secret 文件权限');
  const st = statSync(join(HOME, 'session-secret'));
  check('session-secret 存在且权限 0600', (st.mode & 0o777) === 0o600, (st.mode & 0o777).toString(8));

  serve.kill('SIGTERM');
  console.log(failures === 0 ? '\nsession-smoke: 全部通过' : '\nsession-smoke: ' + failures + ' 项失败');
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err) => { console.error(err); process.exit(1); });
