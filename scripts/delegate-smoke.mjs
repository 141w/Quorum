#!/usr/bin/env node
/**
 * delegate_task 冒烟：幂等重放、worktree 隔离、async 轮询、取消、权限天花板。
 * 运行：node scripts/delegate-smoke.mjs
 */
import { spawn, execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url)).replace(/\/$/, '');
const HOME = join(ROOT, '.delegate-smoke-home');
const PORT = 7795;
const URL_BASE = 'http://127.0.0.1:' + PORT;

let failures = 0;
function check(name, cond, extra) {
  console.log((cond ? '  PASS ' : '  FAIL ') + name);
  if (!cond) { failures++; if (extra !== undefined) console.log('        -> ' + JSON.stringify(extra).slice(0, 300)); }
}

const ECHO_WORKER = "let input='';for await (const c of process.stdin) input += c;process.stdout.write('worker-answer: ' + String(input).slice(0,80) + ' PWD=' + process.cwd());";
const SLOW_WORKER = "let input='';for await (const c of process.stdin) input += c;await new Promise(r=>setTimeout(r,8000));process.stdout.write('slow-answer');";

async function main() {
  rmSync(HOME, { recursive: true, force: true });
  mkdirSync(HOME, { recursive: true });

  // 真实 git 仓库作为 worktree 隔离的基座
  const REPO = join(HOME, 'repo');
  mkdirSync(REPO, { recursive: true });
  writeFileSync(join(REPO, 'README.md'), '# delegate smoke repo\n');
  execFileSync('git', ['init', '-q'], { cwd: REPO });
  execFileSync('git', ['config', 'user.email', 'smoke@local'], { cwd: REPO });
  execFileSync('git', ['config', 'user.name', 'smoke'], { cwd: REPO });
  execFileSync('git', ['add', '.'], { cwd: REPO });
  execFileSync('git', ['commit', '-qm', 'init'], { cwd: REPO });

  writeFileSync(join(HOME, 'echo-worker.mjs'), ECHO_WORKER);
  writeFileSync(join(HOME, 'slow-worker.mjs'), SLOW_WORKER);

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

  // 注册执行者与慢执行者
  const addEcho = await fetch(URL_BASE + '/v1/agents', {
    method: 'POST', headers: H,
    body: JSON.stringify({
      id: 'echo-worker', runtime: 'generic', wake_mode: 'consult', cwd: REPO, display_name: '回显工人',
      // 测试用 node 脚本 worker 能安全在 worktree 里跑，显式声明能力（generic runtime 默认不支持）
      capabilities: { worktree: true },
      wake: { command: process.execPath, args: [join(HOME, 'echo-worker.mjs')], stdinPrompt: true, parse: 'raw' },
    }),
  });
  check('注册 echo-worker 201', addEcho.status === 201, await addEcho.text());
  const addSlow = await fetch(URL_BASE + '/v1/agents', {
    method: 'POST', headers: H,
    body: JSON.stringify({
      id: 'slow-worker', runtime: 'generic', wake_mode: 'consult', cwd: REPO, display_name: '慢工人',
      wake: { command: process.execPath, args: [join(HOME, 'slow-worker.mjs')], stdinPrompt: true, parse: 'raw' },
    }),
  });
  check('注册 slow-worker 201', addSlow.status === 201);

  console.log('1) delegate wait 模式基本链路');
  const d1 = await fetch(URL_BASE + '/v1/delegate', {
    method: 'POST', headers: H,
    body: JSON.stringify({ to: 'echo-worker', task: '实现一个 hello 函数', role: 'implementation', clientRequestId: 'req-alpha' }),
  });
  const r1 = await d1.json();
  check('返回 200', d1.status === 200, r1);
  check('有 taskId/childThreadId', typeof r1.taskId === 'string' && typeof r1.childThreadId === 'string', r1);
  check('answer 含 worker 回显', typeof r1.answer === 'string' && r1.answer.includes('worker-answer'), r1.answer);
  check('status completed', r1.status === 'completed', r1.status);

  console.log('2) 幂等重放');
  const d2 = await fetch(URL_BASE + '/v1/delegate', {
    method: 'POST', headers: H,
    body: JSON.stringify({ to: 'echo-worker', task: '实现一个 hello 函数', role: 'implementation', clientRequestId: 'req-alpha' }),
  });
  const r2 = await d2.json();
  check('同一 taskId', r2.taskId === r1.taskId, [r1.taskId, r2.taskId]);
  check('receipt=true', r2.receipt === true, r2);
  const threads = await (await fetch(URL_BASE + '/v1/threads', { headers: H })).json();
  check('没有重复建线程（仍 1 条）', threads.threads.length === 1, threads.threads.length);

  console.log('3) worktree 隔离');
  const d3 = await fetch(URL_BASE + '/v1/delegate', {
    method: 'POST', headers: H,
    body: JSON.stringify({ to: 'echo-worker', task: '在隔离环境里跑一下 pwd', isolation: 'worktree', clientRequestId: 'req-wt' }),
  });
  const r3 = await d3.json();
  check('worktree 委派成功', d3.status === 200, r3);
  check('子进程 cwd 指向 worktree', typeof r3.answer === 'string' && r3.answer.includes('.agent-hub/worktrees/' + r3.taskId), r3.answer);
  const st3 = await (await fetch(URL_BASE + '/v1/tasks/' + r3.taskId, { headers: H })).json();
  check('任务单记录 worktree 路径', !!st3.worktree && st3.worktree.path.includes('.agent-hub/worktrees/'), st3.worktree);
  const wtList = execFileSync('git', ['worktree', 'list', '--porcelain'], { cwd: REPO, encoding: 'utf8' });
  check('git 视角 worktree 已登记', wtList.includes('.agent-hub/worktrees/' + r3.taskId), wtList.slice(0, 300));
  // 非 git 目录的降级
  const NOT_GIT = join('/tmp', 'quorum-ng-' + Date.now());
  mkdirSync(NOT_GIT, { recursive: true });
  const addNg = await fetch(URL_BASE + '/v1/agents', {
    method: 'POST', headers: H,
    body: JSON.stringify({
      id: 'ng-worker', runtime: 'generic', wake_mode: 'consult', cwd: NOT_GIT,
      wake: { command: process.execPath, args: [join(HOME, 'echo-worker.mjs')], stdinPrompt: true, parse: 'raw' },
    }),
  });
  check('注册 ng-worker 201', addNg.status === 201);
  const dNg = await fetch(URL_BASE + '/v1/delegate', {
    method: 'POST', headers: H,
    body: JSON.stringify({ to: 'ng-worker', task: 'x', isolation: 'worktree' }),
  });
  check('非 git 目录 worktree 委派返回 400', dNg.status === 400, dNg.status);
  rmSync(NOT_GIT, { recursive: true, force: true });

  console.log('4) async 模式 + task_status 轮询');
  const d4 = await fetch(URL_BASE + '/v1/delegate', {
    method: 'POST', headers: H,
    body: JSON.stringify({ to: 'slow-worker', task: '慢任务', mode: 'async', timeoutS: 30, clientRequestId: 'req-slow' }),
  });
  const r4 = await d4.json();
  check('async 立即返回 running', r4.status === 'running', r4);
  const stRunning = await (await fetch(URL_BASE + '/v1/tasks/' + r4.taskId, { headers: H })).json();
  check('轮询时状态 running 且 next=wait_for_wakeup', stRunning.status === 'running' && stRunning.next === 'wait_for_wakeup', stRunning);

  console.log('5) task_cancel');
  const cancel = await fetch(URL_BASE + '/v1/tasks/' + r4.taskId + '/cancel', { method: 'POST', headers: H });
  const rc = await cancel.json();
  check('取消返回 killed=1', rc.ok === true && rc.killed === 1, rc);
  const stCanceled = await (await fetch(URL_BASE + '/v1/tasks/' + r4.taskId, { headers: H })).json();
  check('任务状态 canceled', stCanceled.status === 'canceled', stCanceled.status);

  console.log('6) 权限天花板（只读发起方 + 写角色必须 worktree）');
  const addReader = await fetch(URL_BASE + '/v1/agents', {
    method: 'POST', headers: H,
    body: JSON.stringify({
      id: 'reader', runtime: 'pi', wake_mode: 'consult', cwd: REPO,
      wake: { command: process.execPath, args: [join(HOME, 'echo-worker.mjs'), '--no-tools'], stdinPrompt: true, parse: 'raw' },
    }),
  });
  const reader = await addReader.json();
  check('注册 reader 201', addReader.status === 201);
  const RH = { 'Content-Type': 'application/json', Authorization: 'Bearer ' + reader.agent.token };
  const dShared = await fetch(URL_BASE + '/v1/delegate', {
    method: 'POST', headers: RH,
    body: JSON.stringify({ to: 'echo-worker', task: '改点代码', role: 'implementation', isolation: 'shared' }),
  });
  check('只读父 + implementation + shared → 403', dShared.status === 403, dShared.status);
  const dWt = await fetch(URL_BASE + '/v1/delegate', {
    method: 'POST', headers: RH,
    body: JSON.stringify({ to: 'echo-worker', task: '改点代码', role: 'implementation', isolation: 'worktree' }),
  });
  check('只读父 + implementation + worktree → 放行', dWt.status === 200, await dWt.text());

  console.log('7) 会话令牌只能以声明的 cap 调用');
  const sess = await (await fetch(URL_BASE + '/v1/sessions', { method: 'POST', headers: H, body: JSON.stringify({ capabilities: ['read'] }) })).json();
  const SH = { 'Content-Type': 'application/json', Authorization: 'Bearer ' + sess.token };
  const dNoCap = await fetch(URL_BASE + '/v1/delegate', { method: 'POST', headers: SH, body: JSON.stringify({ to: 'echo-worker', task: 'x' }) });
  check('read cap 调 delegate → 403', dNoCap.status === 403, dNoCap.status);

  console.log('8) 委派频率与预算');
  const rateTask = await fetch(URL_BASE + '/v1/delegate', {
    method: 'POST', headers: H,
    body: JSON.stringify({ to: 'echo-worker', task: 'rate-probe', mode: 'async', clientRequestId: 'rate-probe-1' }),
  });
  check('首次委派未被频率限制', rateTask.status === 200, rateTask.status);

  serve.kill('SIGTERM');
  console.log(failures === 0 ? '\ndelegate-smoke: 全部通过' : '\ndelegate-smoke: ' + failures + ' 项失败');
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err) => { console.error(err); process.exit(1); });
