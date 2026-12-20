#!/usr/bin/env node
/**
 * thread_send 四态冒烟：auto / queue / steer / restart + claude --resume 会话恢复。
 * 运行：node scripts/thread-send-smoke.mjs
 */
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { createServer as createNetServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url)).replace(/\/$/, '');
const PORT = await freePort();
const HOME = mkdtempSync(join(tmpdir(), 'quorum-thread-send-smoke-'));
const URL_BASE = 'http://127.0.0.1:' + PORT;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const TERMINAL_TASK_STATUSES = new Set(['completed', 'failed', 'canceled', 'expired', 'superseded']);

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

const STEER_WORKER = [
  "import readline from 'node:readline';",
  "const rl = readline.createInterface({ input: process.stdin });",
  "let idle = setTimeout(() => process.exit(0), 2500);",
  "rl.on('line', (line) => {",
  "  clearTimeout(idle);",
  "  process.stdout.write('steer-echo: ' + line.slice(0, 50) + '\\n');",
  "  idle = setTimeout(() => process.exit(0), 2500);",
  "});",
].join('\n');

const FAKE_CLAUDE = [
  "let input='';for await (const c of process.stdin) input += c;",
  "const argv = process.argv.slice(2).join(' ');",
  "process.stdout.write(JSON.stringify({ result: 'claude-ok argv=' + argv, session_id: 'sess-fixed-1', is_error: false }));",
].join('\n');

async function main() {
  writeFileSync(join(HOME, 'steer-worker.mjs'), STEER_WORKER);
  writeFileSync(join(HOME, 'fake-claude.mjs'), FAKE_CLAUDE);
  mkdirSync(join(HOME, 'fake-home'), { recursive: true });

  let serve;
  try {
    serve = spawn(process.execPath, [join(ROOT, 'dist', 'main.js'), 'serve', '--port', String(PORT)],
      { cwd: ROOT, env: { ...process.env, HOME: join(HOME, 'fake-home'), AGENT_HUB_HOME: HOME }, stdio: ['ignore', 'pipe', 'pipe'] });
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

  for (const [id, file, extra] of [
    ['steer-worker', 'steer-worker.mjs', { steerable: true }],
    ['fake-claude', 'fake-claude.mjs', { parse: 'claude-json' }],
  ]) {
    const r = await fetch(URL_BASE + '/v1/agents', {
      method: 'POST', headers: H,
      body: JSON.stringify({
        id, runtime: id === 'fake-claude' ? 'claude' : 'generic', wake_mode: 'consult', cwd: HOME,
        wake: { command: process.execPath, args: [join(HOME, file)], stdinPrompt: true, parse: 'raw', ...extra },
      }),
    });
    check('注册 ' + id + ' 201', r.status === 201, await r.text());
  }

  async function delegateAsync(to, task, extra = {}) {
    const r = await fetch(URL_BASE + '/v1/delegate', {
      method: 'POST', headers: H,
      body: JSON.stringify({ to, task, mode: 'async', timeoutS: 30, ...extra }),
    });
    return r.json();
  }
  async function waitDone(taskId, maxMs = 12000) {
    const deadline = Date.now() + maxMs;
    while (Date.now() < deadline) {
      const res = await fetch(URL_BASE + '/v1/tasks/' + taskId, { headers: H });
      if (!res.ok) return { status: 'error', httpStatus: res.status };
      const st = await res.json();
      if (TERMINAL_TASK_STATUSES.has(st.status)) return st;
      if (!['queued', 'running'].includes(st.status)) return { status: 'unexpected', actual: st.status };
      await sleep(250);
    }
    return { status: 'timeout' };
  }
  async function send(threadId, message, mode) {
    const r = await fetch(URL_BASE + '/v1/threads/' + threadId + '/send', {
      method: 'POST', headers: H,
      body: JSON.stringify({ message, sendMode: mode }),
    });
    return { status: r.status, body: await r.json() };
  }
  async function answers(threadId) {
    const d = await (await fetch(URL_BASE + '/v1/threads/' + threadId, { headers: H })).json();
    return d.messages.filter((m) => m.type === 'answer').map((m) => m.text);
  }
  async function answersUntil(threadId, needle, timeoutMs = 12000, afterCount = 0) {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const a = await answers(threadId);
      if (a.length > afterCount && a.slice(afterCount).some((t) => t.includes(needle))) return a;
      if (Date.now() >= deadline) return a;
      await sleep(300);
    }
  }

  console.log('1) auto：空闲线程直接起一轮');
  const d1 = await delegateAsync('steer-worker', 'AUTO-TASK');
  const st1Initial = await waitDone(d1.taskId);
  check('首轮任务完成', st1Initial.status === 'completed', st1Initial);
  const before1 = (await answers(d1.childThreadId)).length;
  const s1 = await send(d1.childThreadId, 'AUTO-FOLLOW', 'auto');
  check('auto 返回 sending', s1.body.status === 'sending', s1.body);
  const a1 = await answersUntil(d1.childThreadId, 'AUTO-FOLLOW', 12000, before1);
  const st1 = await waitDone(d1.taskId);
  check('auto 续接任务完成', st1.status === 'completed', st1);
  check('第二轮答复含 AUTO-FOLLOW', a1.slice(before1).some((t) => t.includes('AUTO-FOLLOW')), a1);

  console.log('2) queue：运行中入队，首轮结束后自动执行');
  const d2 = await delegateAsync('steer-worker', 'QUEUE-TASK');
  await new Promise((r) => setTimeout(r, 300));
  const before2 = (await answers(d2.childThreadId)).length;
  const s2 = await send(d2.childThreadId, 'QUEUED-MSG', 'queue');
  check('queue 返回 queued', s2.body.status === 'queued' && s2.body.steered === false, s2.body);
  const a2 = await answersUntil(d2.childThreadId, 'QUEUED-MSG', 12000, before2);
  const st2 = await waitDone(d2.taskId);
  check('queue 续接任务完成', st2.status === 'completed', st2);
  check('队列消息已被执行（出现 QUEUED-MSG）', a2.slice(before2).some((t) => t.includes('QUEUED-MSG')), a2);

  console.log('2b) queue：回合已结束后入队也必须被执行（不能静默丢失）');
  const d2b = await delegateAsync('steer-worker', 'QUEUE-TASK-2B');
  await waitDone(d2b.taskId); // 首轮已彻底结束，没有 runTurn 的 finally 会来排水
  const before2b = (await answers(d2b.childThreadId)).length;
  const s2b = await send(d2b.childThreadId, 'QUEUED-AFTER-DONE', 'queue');
  check('结束后 queue 返回 queued', s2b.body.status === 'queued' && s2b.body.steered === false, s2b.body);
  const a2b = await answersUntil(d2b.childThreadId, 'QUEUED-AFTER-DONE', 12000, before2b);
  const st2b = await waitDone(d2b.taskId);
  check('结束后 queue 任务完成', st2b.status === 'completed', st2b);
  check('结束后入队的消息仍被执行', a2b.slice(before2b).some((t) => t.includes('QUEUED-AFTER-DONE')), a2b);

  console.log('2c) steer：线程已结束时回落 queue 也必须被执行');
  const d2c = await delegateAsync('steer-worker', 'STEER-TASK-2C');
  await waitDone(d2c.taskId);
  const before2c = (await answers(d2c.childThreadId)).length;
  const s2c = await send(d2c.childThreadId, 'STEER-AFTER-DONE', 'steer');
  check('结束后 steer 回落 queue', s2c.body.status === 'queued' && s2c.body.fellBack === 'queue', s2c.body);
  const a2c = await answersUntil(d2c.childThreadId, 'STEER-AFTER-DONE', 12000, before2c);
  const st2c = await waitDone(d2c.taskId);
  check('结束后 steer 任务完成', st2c.status === 'completed', st2c);
  check('结束后 steer 回落的消息仍被执行', a2c.slice(before2c).some((t) => t.includes('STEER-AFTER-DONE')), a2c);

  console.log('3) steer：运行中插话透传 stdin');
  const d3 = await delegateAsync('steer-worker', 'STEER-TASK');
  await new Promise((r) => setTimeout(r, 300));
  const s3 = await send(d3.childThreadId, 'STEERED-MSG', 'steer');
  check('steer 返回 steered=true', s3.body.steered === true, s3.body);
  const st3 = await waitDone(d3.taskId);
  check('steer 任务完成', st3.status === 'completed', st3);
  const a3 = await answers(d3.childThreadId);
  check('同一回合答复同时含任务与插话内容', a3.some((t) => t.includes('STEER-TASK') && t.includes('STEERED-MSG')), a3);

  console.log('4) restart：杀旧轮起新轮，迟到输出让位');
  const d4 = await delegateAsync('steer-worker', 'RESTART-TASK');
  await new Promise((r) => setTimeout(r, 300));
  const s4 = await send(d4.childThreadId, 'RESTARTED-MSG', 'restart');
  check('restart 返回 killed>=1', s4.body.killed >= 1, s4.body);
  const st4 = await waitDone(d4.taskId);
  check('restart 任务完成', st4.status === 'completed', st4);
  const a4 = await answers(d4.childThreadId);
  check('新轮答复含 RESTARTED-MSG', a4.some((t) => t.includes('RESTARTED-MSG')), a4);
  check('旧轮迟到输出没有污染线程（无 RESTART-TASK 答复）', !a4.some((t) => t.includes('RESTART-TASK')), a4);

  console.log('5) claude --resume 会话恢复');
  const d5 = await delegateAsync('fake-claude', 'RESUME-TASK');
  const st5 = await waitDone(d5.taskId);
  check('首轮拿到 session_id', st5.sessionId === 'sess-fixed-1', st5.sessionId);
  const before5 = (await answers(d5.childThreadId)).length;
  const s5 = await send(d5.childThreadId, 'FOLLOW-UP', 'auto');
  const a5 = await answersUntil(d5.childThreadId, '--resume', 12000, before5);
  const st5b = await waitDone(d5.taskId);
  check('resume 续接任务完成', st5b.status === 'completed', st5b);
  check('续接轮注入了 --resume sess-fixed-1', a5.slice(before5).some((t) => t.includes('--resume') && t.includes('sess-fixed-1')), a5);

  } finally {
    await stopSessions().catch(() => {});
    await stopHub(serve);
    rmSync(HOME, { recursive: true, force: true });
  }
  console.log(failures === 0 ? '\nthread-send-smoke: 全部通过' : '\nthread-send-smoke: ' + failures + ' 项失败');
  process.exitCode = failures === 0 ? 0 : 1;
}

main().catch((err) => { console.error(err); process.exitCode = 1; });
