#!/usr/bin/env node
/**
 * 无模型冒烟测试：manual 模式 ask → reply → close，鉴权、热重载、急停。
 * 运行：node scripts/smoke.mjs   （不消耗任何模型额度）
 */
import { spawn } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url)).replace(/\/$/, '');
const HOME = join(ROOT, '.smoke-home');
const PORT = 7791;
const URL_BASE = 'http://127.0.0.1:' + PORT;

let failures = 0;
function check(name, cond) {
  console.log((cond ? '  PASS ' : '  FAIL ') + name);
  if (!cond) failures++;
}

async function main() {
  rmSync(HOME, { recursive: true, force: true });
  mkdirSync(HOME, { recursive: true });
  const serve = spawn(process.execPath, [join(ROOT, 'dist', 'main.js'), 'serve', '--port', String(PORT)],
    { cwd: ROOT, env: { ...process.env, HOME: join(HOME, 'fake-home'), AGENT_HUB_HOME: HOME }, stdio: ['ignore', 'pipe', 'pipe'] });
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

  console.log('1) 鉴权');
  const noAuth = await fetch(URL_BASE + '/v1/agents');
  check('无 token 返回 401', noAuth.status === 401);
  const badAuth = await fetch(URL_BASE + '/v1/agents', { headers: { Authorization: 'Bearer nope' } });
  check('错误 token 返回 401', badAuth.status === 401);

  console.log('2) 注册 manual Agent（热重载）');
  const add = await fetch(URL_BASE + '/v1/agents', {
    method: 'POST', headers: H,
    body: JSON.stringify({ id: 'web-ai', runtime: 'human', wake_mode: 'manual', display_name: '网页版AI' }),
  });
  check('注册返回 201', add.status === 201);
  const agents = (await (await fetch(URL_BASE + '/v1/agents', { headers: H })).json()).agents;
  check('列表含 web-ai', agents.some((a) => a.id === 'web-ai'));
  check('列表不返回任何 token', agents.every((a) => a.token === undefined));
  const viaQuery = await fetch(URL_BASE + '/v1/agents?token=' + encodeURIComponent(token));
  check('query 传 token 被拒（401）', viaQuery.status === 401);

  console.log('3) ask manual → pending，reply → answered');
  const askRes = await fetch(URL_BASE + '/v1/ask', {
    method: 'POST', headers: H,
    body: JSON.stringify({
      to: 'web-ai', question: '会诊实例默认只读吗？',
      context: { task_summary: '评审方案', question_focus: '只读性', files: ['方案.md'], tried: [], constraints: ['只读'] },
    }),
  });
  const ask = await askRes.json();
  check('manual ask 返回 pending', ask.status === 'pending' && ask.threadId);
  const rep = await fetch(URL_BASE + '/v1/reply', {
    method: 'POST', headers: H,
    body: JSON.stringify({ thread_id: ask.threadId, text: '是的，默认只读。' }),
  });
  check('reply 成功', rep.status === 200);
  const detail = await (await fetch(URL_BASE + '/v1/threads/' + ask.threadId, { headers: H })).json();
  check('线程 completed', detail.thread.status === 'completed');
  check('含 question+answer 两条消息', detail.messages.length === 2 && detail.messages[1].type === 'answer');
  check('上下文包已落库', detail.messages[0].context?.question_focus === '只读性');

  console.log('4) 错误处理');
  const notFound = await fetch(URL_BASE + '/v1/ask', { method: 'POST', headers: H, body: JSON.stringify({ to: 'ghost', question: 'x' }) });
  check('未知 Agent 返回 404', notFound.status === 404);
  const empty = await fetch(URL_BASE + '/v1/ask', { method: 'POST', headers: H, body: JSON.stringify({ to: 'web-ai', question: '' }) });
  check('空问题返回 400', empty.status === 400);
  const dup = await fetch(URL_BASE + '/v1/agents', { method: 'POST', headers: H, body: JSON.stringify({ id: 'web-ai', runtime: 'human' }) });
  check('重复注册返回 409', dup.status === 409);
  const otherRes = await fetch(URL_BASE + '/v1/agents', { method: 'POST', headers: H, body: JSON.stringify({ id: 'impostor', runtime: 'claude', wake_mode: 'consult' }) });
  const otherToken = (await otherRes.json()).agent?.token;
  check('注册时一次性返回 token', typeof otherToken === 'string' && otherToken.length > 10);
  const fakeReply = await fetch(URL_BASE + '/v1/reply', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + otherToken }, body: JSON.stringify({ thread_id: ask.threadId, text: '我冒充被求助方' }) });
  check('非被求助方 reply 返回 403', fakeReply.status === 403);
  const fakeClose = await fetch(URL_BASE + '/v1/threads/' + ask.threadId + '/close', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + otherToken }, body: JSON.stringify({ resolution: 'adopted' }) });
  check('非参与方 close 返回 403', fakeClose.status === 403);
  const memberAdd = await fetch(URL_BASE + '/v1/agents', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + otherToken }, body: JSON.stringify({ id: 'rogue', runtime: 'generic' }) });
  check('非 human 角色注册 Agent 返回 403', memberAdd.status === 403);
  const memberCfg = await fetch(URL_BASE + '/v1/quorum/config', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + otherToken }, body: JSON.stringify({ enabled: false }) });
  check('非 human 角色修改群主配置返回 403', memberCfg.status === 403);
  const memberStop = await fetch(URL_BASE + '/v1/stop', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + otherToken }, body: '{}' });
  check('非 human 角色急停返回 403', memberStop.status === 403);

  console.log('5) 起飞前检查（不真跑模型）');
  const badCwd = await fetch(URL_BASE + '/v1/agents', {
    method: 'POST', headers: H,
    body: JSON.stringify({ id: 'bad-cwd', runtime: 'claude', wake_mode: 'consult', cwd: '/no/such/dir-xyz', wake: { command: 'claude', args: ['-p'], stdin_prompt: true, parse: 'claude-json' } }),
  });
  check('注册 consult Agent 成功', badCwd.status === 201);
  const r1 = await (await fetch(URL_BASE + '/v1/ask', { method: 'POST', headers: H, body: JSON.stringify({ to: 'bad-cwd', question: '在吗' }) })).json();
  check('cwd 不存在 → status failed', r1.status === 'failed');
  check('报错说明是工作目录不存在', String(r1.answer ?? '').includes('工作目录不存在'));
  const badCmd = await fetch(URL_BASE + '/v1/agents', {
    method: 'POST', headers: H,
    body: JSON.stringify({ id: 'bad-cmd', runtime: 'claude', wake_mode: 'consult', cwd: ROOT, wake: { command: 'definitely-not-a-real-binary-xyz', args: [], stdin_prompt: true, parse: 'raw' } }),
  });
  const r2 = await (await fetch(URL_BASE + '/v1/ask', { method: 'POST', headers: H, body: JSON.stringify({ to: 'bad-cmd', question: '在吗' }) })).json();
  check('可执行文件找不到 → status failed', r2.status === 'failed');
  check('报错说明找不到可执行文件', String(r2.answer ?? '').includes('找不到可执行文件'));
  const thr1 = await (await fetch(URL_BASE + '/v1/threads/' + r1.threadId, { headers: H })).json();
  check('失败线程状态为 failed', thr1.thread.status === 'failed');

  console.log('6) close_thread + stop');
  const close = await fetch(URL_BASE + '/v1/threads/' + ask.threadId + '/close', { method: 'POST', headers: H, body: JSON.stringify({ resolution: 'adopted' }) });
  check('close 成功', close.status === 200);
  const closeAgain = await fetch(URL_BASE + '/v1/threads/' + ask.threadId + '/close', { method: 'POST', headers: H, body: JSON.stringify({ resolution: 'adopted' }) });
  check('重复 close 返回 400', closeAgain.status === 400);
  const stop = await (await fetch(URL_BASE + '/v1/stop', { method: 'POST', headers: H, body: '{}' })).json();
  check('stop 返回 killed', typeof stop.killed === 'number');

  console.log('7) 异步 ask (wait=false) + 长轮询');
  const slowWorker = join(HOME, 'slow-worker.mjs');
  writeFileSync(slowWorker, 'setTimeout(() => { console.log("async-ok"); }, 350);\n');
  await fetch(URL_BASE + '/v1/agents', {
    method: 'POST', headers: H,
    body: JSON.stringify({
      id: 'slow-consult', runtime: 'generic', wake_mode: 'consult', cwd: HOME,
      wake: { command: process.execPath, args: [slowWorker], stdinPrompt: false, parse: 'raw' },
    }),
  });
  const asyncAsk = await (await fetch(URL_BASE + '/v1/ask', {
    method: 'POST', headers: H,
    body: JSON.stringify({ to: 'slow-consult', question: '异步测试', wait: false }),
  })).json();
  check('异步 ask 立即返回 pending + asyncConsult', asyncAsk.status === 'pending' && asyncAsk.asyncConsult === true && asyncAsk.threadId);
  const polled = await (await fetch(URL_BASE + '/v1/threads/' + asyncAsk.threadId + '?wait_s=5', { headers: H })).json();
  check('长轮询拿到 completed + answer', polled.thread.status === 'completed' && polled.messages.some((m) => m.type === 'answer' && m.text.includes('async-ok')));

  serve.kill('SIGTERM');
  await new Promise((r) => setTimeout(r, 400));
  console.log(failures === 0 ? '\n冒烟测试全部通过' : '\n有 ' + failures + ' 项失败');
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e) => { console.error(e); process.exit(1); });
