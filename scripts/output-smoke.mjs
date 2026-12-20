#!/usr/bin/env node
/**
 * 结构化输出 / 反向提问 / 分页读取冒烟。
 * 运行：node scripts/output-smoke.mjs
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { createServer as createNetServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url)).replace(/\/$/, '');
const PORT = await freePort();
const HOME = mkdtempSync(join(tmpdir(), 'quorum-output-smoke-'));
const URL_BASE = 'http://127.0.0.1:' + PORT;
const FIX = join(ROOT, 'scripts', 'fixtures');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let failures = 0;
function check(name, cond, extra) {
  console.log((cond ? '  PASS ' : '  FAIL ') + name);
  if (!cond) { failures++; if (extra !== undefined) console.log('        -> ' + JSON.stringify(extra).slice(0, 300)); }
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = createNetServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      server.close((err) => err ? reject(err) : resolve(port));
    });
  });
}

function waitExit(child, timeoutMs) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return Promise.resolve(true);
  return new Promise((resolve) => {
    const done = () => { clearTimeout(timer); child.off('close', done); resolve(true); };
    const timer = setTimeout(() => { child.off('close', done); resolve(false); }, timeoutMs);
    child.once('close', done);
  });
}

async function stopHub(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  child.kill('SIGTERM');
  if (!await waitExit(child, 3000)) {
    child.kill('SIGKILL');
    await waitExit(child, 1000);
  }
}

async function stopSessions() {
  const { SessionDaemon } = await import(join(ROOT, 'dist', 'session-daemon.js'));
  const daemon = new SessionDaemon(HOME);
  for (const rec of daemon.listRunning()) daemon.kill(rec.id);
}

const SCHEMA = {
  type: 'object',
  required: ['findings'],
  properties: {
    findings: {
      type: 'array',
      items: {
        type: 'object',
        required: ['summary'],
        properties: { summary: { type: 'string' }, severity: { type: 'string', enum: ['low', 'high'] } },
        additionalProperties: false,
      },
    },
  },
  additionalProperties: false,
};

async function main() {
  let serve;
  try {
    serve = spawn(process.execPath, [join(ROOT, 'dist', 'main.js'), 'serve', '--port', String(PORT)],
      { cwd: ROOT, env: { ...process.env, AGENT_HUB_HOME: HOME }, stdio: ['ignore', 'pipe', 'pipe'] });
    serve.stderr.on('data', () => {});
    const t0 = Date.now();
    for (;;) {
      try { if ((await fetch(URL_BASE + '/v1/health')).ok) break; } catch { /* retry */ }
      if (Date.now() - t0 > 15000) throw new Error('Hub 未就绪');
      await sleep(300);
    }
  const hubJson = JSON.parse(readFileSync(join(HOME, 'hub.json'), 'utf8'));
  const token = hubJson.agents.find((a) => a.id === 'human').token;
  const H = { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token };

  for (const [id, file] of [['qa-worker', 'qa-worker.mjs'], ['schema-worker', 'schema-worker.mjs']]) {
    const r = await fetch(URL_BASE + '/v1/agents', {
      method: 'POST', headers: H,
      body: JSON.stringify({
        id, runtime: 'generic', wake_mode: 'consult', cwd: HOME,
        wake: { command: process.execPath, args: [join(FIX, file)], stdinPrompt: true, parse: 'raw' },
      }),
    });
    check('注册 ' + id + ' 201', r.status === 201, await r.text());
  }

  console.log('1) 子任务反向提问上浮与代答');
  const d1 = await fetch(URL_BASE + '/v1/delegate', {
    method: 'POST', headers: H,
    body: JSON.stringify({ to: 'qa-worker', task: '先做 X 还是先做 Y？', mode: 'wait', timeoutS: 30 }),
  });
  const r1 = await d1.json();
  check('wait 提前返回 hasPendingQuestion', r1.hasPendingQuestion === true, r1);
  check('答复里剥掉了 QUESTION 标记', typeof r1.answer === 'string' && r1.answer.includes('初步结论') && !r1.answer.includes('[[QUESTION]]'), r1.answer);
  const st1 = await (await fetch(URL_BASE + '/v1/tasks/' + r1.taskId, { headers: H })).json();
  check('任务单挂着待决问题', st1.hasPendingQuestion === true && st1.pendingQuestion && st1.pendingQuestion.question === '选 A 还是 B？', st1.pendingQuestion);
  check('选项已带回', Array.isArray(st1.pendingQuestion && st1.pendingQuestion.options) && st1.pendingQuestion.options[0] === 'A', st1.pendingQuestion);
  const read1 = await fetch(URL_BASE + '/v1/tasks/' + r1.taskId + '/pending', { method: 'POST', headers: H, body: JSON.stringify({ action: 'read' }) });
  const readBody = await read1.json();
  check('pending read 返回问题', readBody.pendingQuestion && readBody.pendingQuestion.question === '选 A 还是 B？', readBody);
  const resp = await fetch(URL_BASE + '/v1/tasks/' + r1.taskId + '/pending', {
    method: 'POST', headers: H, body: JSON.stringify({ action: 'respond', text: '选 A，注意兼容性' }),
  });
  const respBody = await resp.json();
  check('respond 返回 resumed', respBody.resumed === true, respBody);
  let st1b = st1;
  for (let i = 0; i < 40 && st1b.status === 'running'; i++) {
    await new Promise((r) => setTimeout(r, 250));
    st1b = await (await fetch(URL_BASE + '/v1/tasks/' + r1.taskId, { headers: H })).json();
  }
  check('代答后任务完成', st1b.status === 'completed', st1b.status);
  const detail1 = await (await fetch(URL_BASE + '/v1/threads/' + r1.childThreadId, { headers: H })).json();
  const answers1 = detail1.messages.filter((m) => m.type === 'answer').map((m) => m.text);
  check('子线程含代答消息与最终结论', answers1.some((t) => t.includes('选 A')) && answers1.some((t) => t.includes('已按答复实施完成')), answers1);

  console.log('2) outputSchema 校验（兜底提取 + submit_output）');
  const d2 = await fetch(URL_BASE + '/v1/delegate', {
    method: 'POST', headers: H,
    body: JSON.stringify({ to: 'schema-worker', task: '找出问题并按契约提交', outputSchema: SCHEMA, mode: 'wait', timeoutS: 30, clientRequestId: 'req-schema-1' }),
  });
  const r2 = await d2.json();
  check('delegate 200', d2.status === 200, r2);
  const st2 = await (await fetch(URL_BASE + '/v1/tasks/' + r2.taskId, { headers: H })).json();
  check('合规 json 代码块被提取并校验通过', !!st2.output && Array.isArray(st2.output.findings) && st2.output.findings[0].summary === '修好了', st2);
  const evHist = await (await fetch(URL_BASE + '/v1/events/history?since=0', { headers: H })).json();
  check('兜底输出也发 task.output 事件', (evHist.events || []).some((e) => e.kind === 'task.output' && e.detail && e.detail.taskId === r2.taskId), (evHist.events || []).map((e) => e.kind).slice(-8));
  const bad = await fetch(URL_BASE + '/v1/tasks/' + r2.taskId + '/output', {
    method: 'POST', headers: H, body: JSON.stringify({ output: { findings: [{ severity: 'low' }] } }),
  });
  const badBody = await bad.json();
  check('缺必填字段 → 400 + 字段级错误', bad.status === 400 && Array.isArray(badBody.errors) && badBody.errors.some((e) => e.includes('summary')), badBody);
  const good = await fetch(URL_BASE + '/v1/tasks/' + r2.taskId + '/output', {
    method: 'POST', headers: H, body: JSON.stringify({ output: { findings: [{ summary: '补充结论', severity: 'low' }] } }),
  });
  check('补齐后 submit_output 200', good.status === 200, await good.text());
  const st2b = await (await fetch(URL_BASE + '/v1/tasks/' + r2.taskId, { headers: H })).json();
  check('output 已更新', !!st2b.output && st2b.output.findings[0].summary === '补充结论', st2b.output);
  const d2c = await fetch(URL_BASE + '/v1/delegate', {
    method: 'POST', headers: H,
    body: JSON.stringify({ to: 'schema-worker', task: '再找一轮', outputSchema: SCHEMA, mode: 'wait', timeoutS: 30, clientRequestId: 'req-schema-2' }),
  });
  const r2c = await d2c.json();
  const st2c = await (await fetch(URL_BASE + '/v1/tasks/' + r2c.taskId, { headers: H })).json();
  check('不合规输出记 outputError 且含字段路径', typeof st2c.outputError === 'string' && st2c.outputError.includes('findings[0].summary'), st2c.outputError);

  console.log('3) thread_read 游标分页');
  const p1 = await (await fetch(URL_BASE + '/v1/threads/' + r1.childThreadId + '?limit=1', { headers: H })).json();
  check('第一页 1 条且有 nextCursor', p1.messages.length === 1 && typeof p1.nextCursor === 'string' && !!p1.nextCursor, p1);
  const p2 = await (await fetch(URL_BASE + '/v1/threads/' + r1.childThreadId + '?limit=1&cursor=' + encodeURIComponent(p1.nextCursor), { headers: H })).json();
  check('第二页不重复且推进', p2.messages.length === 1 && p2.messages[0].id !== p1.messages[0].id && !!p2.nextCursor, p2);
  let page = p2;
  const pages = [p1, p2];
  for (let i = 0; i < 20 && page.nextCursor; i++) {
    page = await (await fetch(URL_BASE + '/v1/threads/' + r1.childThreadId + '?limit=1&cursor=' + encodeURIComponent(page.nextCursor), { headers: H })).json();
    pages.push(page);
  }
  check('翻页收敛（末页无 nextCursor）', !page.nextCursor, page);
  const ids = pages.flatMap((p) => p.messages.map((m) => m.id));
  check('翻页无重复消息', new Set(ids).size === ids.length, ids);
  // 5 条 = 任务 question + 待决 answer + 代答 answer + 续接 question + 最终 answer
  check('翻页覆盖全部消息（5 条）', ids.length === 5, ids.length);

  } finally {
    await stopSessions().catch(() => {});
    await stopHub(serve);
    rmSync(HOME, { recursive: true, force: true });
  }
  console.log(failures === 0 ? '\noutput-smoke: 全部通过' : '\noutput-smoke: ' + failures + ' 项失败');
  process.exitCode = failures === 0 ? 0 : 1;
}

main().catch((err) => { console.error(err); process.exitCode = 1; });
