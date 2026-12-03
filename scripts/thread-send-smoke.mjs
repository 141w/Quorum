#!/usr/bin/env node
/**
 * thread_send 四态冒烟：auto / queue / steer / restart + claude --resume 会话恢复。
 * 运行：node scripts/thread-send-smoke.mjs
 */
import { spawn } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url)).replace(/\/$/, '');
const HOME = join(ROOT, '.thread-send-smoke-home');
const PORT = 7796;
const URL_BASE = 'http://127.0.0.1:' + PORT;

let failures = 0;
function check(name, cond, extra) {
  console.log((cond ? '  PASS ' : '  FAIL ') + name);
  if (!cond) { failures++; if (extra !== undefined) console.log('        -> ' + JSON.stringify(extra).slice(0, 300)); }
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
  rmSync(HOME, { recursive: true, force: true });
  mkdirSync(HOME, { recursive: true });
  writeFileSync(join(HOME, 'steer-worker.mjs'), STEER_WORKER);
  writeFileSync(join(HOME, 'fake-claude.mjs'), FAKE_CLAUDE);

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

  for (const [id, file, extra] of [
    ['steer-worker', 'steer-worker.mjs', { steerable: true }],
    ['fake-claude', 'fake-claude.mjs', { parse: 'claude-json' }],
  ]) {
    const r = await fetch(URL_BASE + '/v1/agents', {
      method: 'POST', headers: H,
      body: JSON.stringify({
        id, runtime: id === 'fake-claude' ? 'claude' : 'generic', wake_mode: 'consult', cwd: ROOT,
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
    const t0 = Date.now();
    for (;;) {
      const st = await (await fetch(URL_BASE + '/v1/tasks/' + taskId, { headers: H })).json();
      if (st.status !== 'running') return st;
      if (Date.now() - t0 > maxMs) return st;
      await new Promise((r) => setTimeout(r, 250));
    }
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
  async function answersUntil(threadId, needle, timeoutMs = 12000) {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const a = await answers(threadId);
      if (a.some((t) => t.includes(needle))) return a;
      if (Date.now() >= deadline) return a;
      await new Promise((r) => setTimeout(r, 300));
    }
  }

  console.log('1) auto：空闲线程直接起一轮');
  const d1 = await delegateAsync('steer-worker', 'AUTO-TASK');
  await waitDone(d1.taskId);
  const s1 = await send(d1.childThreadId, 'AUTO-FOLLOW', 'auto');
  check('auto 返回 sending', s1.body.status === 'sending', s1.body);
  const st1 = await waitDone(d1.taskId);
  const a1 = await answers(d1.childThreadId);
  check('第二轮答复含 AUTO-FOLLOW', a1.some((t) => t.includes('AUTO-FOLLOW')), a1);

  console.log('2) queue：运行中入队，首轮结束后自动执行');
  const d2 = await delegateAsync('steer-worker', 'QUEUE-TASK');
  await new Promise((r) => setTimeout(r, 300));
  const s2 = await send(d2.childThreadId, 'QUEUED-MSG', 'queue');
  check('queue 返回 queued', s2.body.status === 'queued' && s2.body.steered === false, s2.body);
  const st2 = await waitDone(d2.taskId);
  const a2 = await answers(d2.childThreadId);
  check('队列消息已被执行（出现 QUEUED-MSG）', a2.some((t) => t.includes('QUEUED-MSG')), a2);

  console.log('2b) queue：回合已结束后入队也必须被执行（不能静默丢失）');
  const d2b = await delegateAsync('steer-worker', 'QUEUE-TASK-2B');
  await waitDone(d2b.taskId); // 首轮已彻底结束，没有 runTurn 的 finally 会来排水
  const s2b = await send(d2b.childThreadId, 'QUEUED-AFTER-DONE', 'queue');
  check('结束后 queue 返回 queued', s2b.body.status === 'queued' && s2b.body.steered === false, s2b.body);
  const a2b = await answersUntil(d2b.childThreadId, 'QUEUED-AFTER-DONE');
  check('结束后入队的消息仍被执行', a2b.some((t) => t.includes('QUEUED-AFTER-DONE')), a2b);

  console.log('2c) steer：线程已结束时回落 queue 也必须被执行');
  const d2c = await delegateAsync('steer-worker', 'STEER-TASK-2C');
  await waitDone(d2c.taskId);
  const s2c = await send(d2c.childThreadId, 'STEER-AFTER-DONE', 'steer');
  check('结束后 steer 回落 queue', s2c.body.status === 'queued' && s2c.body.fellBack === 'queue', s2c.body);
  const a2c = await answersUntil(d2c.childThreadId, 'STEER-AFTER-DONE');
  check('结束后 steer 回落的消息仍被执行', a2c.some((t) => t.includes('STEER-AFTER-DONE')), a2c);

  console.log('3) steer：运行中插话透传 stdin');
  const d3 = await delegateAsync('steer-worker', 'STEER-TASK');
  await new Promise((r) => setTimeout(r, 300));
  const s3 = await send(d3.childThreadId, 'STEERED-MSG', 'steer');
  check('steer 返回 steered=true', s3.body.steered === true, s3.body);
  const st3 = await waitDone(d3.taskId);
  const a3 = await answers(d3.childThreadId);
  check('同一回合答复同时含任务与插话内容', a3.some((t) => t.includes('STEER-TASK') && t.includes('STEERED-MSG')), a3);

  console.log('4) restart：杀旧轮起新轮，迟到输出让位');
  const d4 = await delegateAsync('steer-worker', 'RESTART-TASK');
  await new Promise((r) => setTimeout(r, 300));
  const s4 = await send(d4.childThreadId, 'RESTARTED-MSG', 'restart');
  check('restart 返回 killed>=1', s4.body.killed >= 1, s4.body);
  const st4 = await waitDone(d4.taskId);
  const a4 = await answers(d4.childThreadId);
  check('新轮答复含 RESTARTED-MSG', a4.some((t) => t.includes('RESTARTED-MSG')), a4);
  check('旧轮迟到输出没有污染线程（无 RESTART-TASK 答复）', !a4.some((t) => t.includes('RESTART-TASK')), a4);

  console.log('5) claude --resume 会话恢复');
  const d5 = await delegateAsync('fake-claude', 'RESUME-TASK');
  const st5 = await waitDone(d5.taskId);
  check('首轮拿到 session_id', st5.sessionId === 'sess-fixed-1', st5.sessionId);
  const s5 = await send(d5.childThreadId, 'FOLLOW-UP', 'auto');
  const st5b = await waitDone(d5.taskId);
  const a5 = await answers(d5.childThreadId);
  check('续接轮注入了 --resume sess-fixed-1', a5.some((t) => t.includes('--resume') && t.includes('sess-fixed-1')), a5);

  serve.kill('SIGTERM');
  console.log(failures === 0 ? '\nthread-send-smoke: 全部通过' : '\nthread-send-smoke: ' + failures + ' 项失败');
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err) => { console.error(err); process.exit(1); });
