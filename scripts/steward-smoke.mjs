#!/usr/bin/env node
/**
 * 群主无模型冒烟测试：用假 pi 输出结构化决策，验证
 * 派发、去重、贴条失败、群聊公告、@steward 触发、suggest 模式、以及真实 pi 构建产物可启动。
 * 不消耗任何模型额度。
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url)).replace(/\/$/, '');
const HOME = join(ROOT, '.steward-home');
const PORT = 7792;
const URL_BASE = 'http://127.0.0.1:' + PORT;
const DECISION = join(HOME, 'decision.json');
const PROMPT_OUT = join(HOME, 'last-prompt.txt');

let failures = 0;
function check(name, cond, extra = '') {
  console.log((cond ? '  PASS ' : '  FAIL ') + name + (cond || !extra ? '' : ' — ' + extra));
  if (!cond) failures++;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitIdle(H) {
  for (let i = 0; i < 50; i++) {
    const st = await (await fetch(URL_BASE + '/v1/steward/status', { headers: H })).json();
    if (!st.running) {
      await sleep(350); // 让防抖中的下一轮先跑起来
      const st2 = await (await fetch(URL_BASE + '/v1/steward/status', { headers: H })).json();
      if (!st2.running) return;
    }
    await sleep(200);
  }
}

function writeFakeTools() {
  writeFileSync(join(HOME, 'fake-pi.mjs'), `
import { readFileSync, writeFileSync } from 'node:fs';
let input = '';
for await (const chunk of process.stdin) input += chunk;
const out = process.env.FAKE_PI_PROMPT_OUT;
if (out) writeFileSync(out, input);
const decision = process.env.FAKE_PI_DECISION;
process.stdout.write(decision ? readFileSync(decision, 'utf8') : JSON.stringify({ say: '', actions: [] }));
`);
  writeFileSync(join(HOME, 'fake-worker.mjs'), `
let input = '';
for await (const chunk of process.stdin) input += chunk;
process.stdout.write('worker answer: ' + String(input).slice(0, 40));
`);
}

async function main() {
  rmSync(HOME, { recursive: true, force: true });
  mkdirSync(HOME, { recursive: true });
  writeFakeTools();
  writeFileSync(DECISION, JSON.stringify({ say: '我先分诊。', actions: [] }));

  const serve = spawn(process.execPath, [join(ROOT, 'dist', 'main.js'), 'serve', '--port', String(PORT)],
    {
      cwd: ROOT,
      env: {
        ...process.env,
        AGENT_HUB_HOME: HOME,
        FAKE_PI_DECISION: DECISION,
        FAKE_PI_PROMPT_OUT: PROMPT_OUT,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  serve.stderr.on('data', () => {});
  const t0 = Date.now();
  for (;;) {
    try { if ((await fetch(URL_BASE + '/v1/health')).ok) break; } catch { /* retry */ }
    if (Date.now() - t0 > 15000) throw new Error('Hub 未就绪');
    await sleep(200);
  }

  const cfgPath = join(HOME, 'hub.json');
  const cfg = JSON.parse(readFileSync(cfgPath, 'utf8'));
  const token = cfg.agents.find((a) => a.id === 'human').token;
  const H = { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token };

  console.log('1) 注册 worker 与假群主');
  const worker = await fetch(URL_BASE + '/v1/agents', {
    method: 'POST', headers: H,
    body: JSON.stringify({
      id: 'worker', runtime: 'generic', wake_mode: 'consult', cwd: ROOT,
      wake: { command: process.execPath, args: [join(HOME, 'fake-worker.mjs')], stdinPrompt: true, parse: 'raw' },
      skills: ['代码评审'],
    }),
  });
  check('worker 注册成功', worker.status === 201);
  const steward = await fetch(URL_BASE + '/v1/agents', {
    method: 'POST', headers: H,
    body: JSON.stringify({
      id: 'steward', runtime: 'generic', role: 'steward', wake_mode: 'consult', cwd: HOME,
      wake: { command: process.execPath, args: [join(HOME, 'fake-pi.mjs')], stdinPrompt: true, parse: 'raw' },
      dispatchable: false,
    }),
  });
  check('steward 注册成功', steward.status === 201);
  const askSteward = await fetch(URL_BASE + '/v1/ask', {
    method: 'POST', headers: H, body: JSON.stringify({ to: 'steward', question: '在吗' }),
  });
  check('普通 ask 直连群主被拒（400）', askSteward.status === 400);

  console.log('2) 打开群主并手动巡检');
  const raw = JSON.parse(readFileSync(cfgPath, 'utf8'));
  raw.steward = {
    ...raw.steward,
    enabled: true, agentId: 'steward', mode: 'auto', intervalS: 3600, debounceMs: 200,
    reviewTimeoutS: 20, maxActions: 5, maxDispatchesPerHour: 20, dispatchCooldownS: 600,
    maxOpenThreads: 20, maxSnapshotThreads: 30,
  };
  writeFileSync(cfgPath, JSON.stringify(raw, null, 2) + '\n');
  writeFileSync(DECISION, JSON.stringify({
    say: '我先分诊。',
    actions: [
      { type: 'dispatch', to: 'worker', question: '请核对只读边界', context: { task_summary: '群主分诊测试', question_focus: '只读' } },
      { type: 'dispatch', to: 'worker', question: '请核对只读边界', context: {} },
      { type: 'note', thread_id: 'thr_missing', text: '这条应该被拒绝' },
    ],
  }));

  const reviewRes = await fetch(URL_BASE + '/v1/steward/review', {
    method: 'POST', headers: H, body: JSON.stringify({ wait: true, reason: 'manual' }),
  });
  const review = await reviewRes.json();
  check('巡检成功', reviewRes.status === 200 && review.ok === true, JSON.stringify(review));
  check('动作数 3', review.actions === 3, JSON.stringify(review.results));
  check('执行 1 条（重复派发与不存在的线程被拒）', review.executed === 1, JSON.stringify(review.results));
  check('两次重复派发中的第二次被拒（冷却或目标正忙）',
    review.results?.some((r) => r.type === 'dispatch' && !r.ok && /冷却|正在会诊/.test(r.detail)));
  check('快照提示词已送到假 pi', (() => {
    try { return readFileSync(PROMPT_OUT, 'utf8').includes('当前群状态'); } catch { return false; }
  })());
  check('提示词包含 worker 与 steward', (() => {
    try {
      const p = readFileSync(PROMPT_OUT, 'utf8');
      return p.includes('"id": "worker"') && p.includes('"id": "steward"');
    } catch { return false; }
  })());

  console.log('3) 派发线程与群聊公告');
  let dispatched = null;
  for (let i = 0; i < 50; i++) {
    const list = await (await fetch(URL_BASE + '/v1/threads?limit=20', { headers: H })).json();
    dispatched = list.threads.find((t) => t.fromAgent === 'steward' && t.toAgent === 'worker');
    if (dispatched && dispatched.status === 'completed') break;
    await sleep(200);
  }
  check('产生了 steward -> worker 线程', Boolean(dispatched), JSON.stringify(dispatched));
  check('worker 的答案已回写并完成', dispatched?.status === 'completed', JSON.stringify(dispatched));
  if (dispatched) {
    const detail = await (await fetch(URL_BASE + '/v1/threads/' + dispatched.id, { headers: H })).json();
    check('线程里含 question + answer（群主公告不混入答案）',
      detail.messages.some((m) => m.from === 'steward' && m.type === 'question') &&
      detail.messages.some((m) => m.from === 'worker' && m.type === 'answer'));
  }
  const group = await (await fetch(URL_BASE + '/v1/group/messages?limit=20', { headers: H })).json();
  check('群聊频道有群主公告', group.group_messages.some((m) => m.from === 'steward' && m.text.includes('分诊')));
  const events = await (await fetch(URL_BASE + '/v1/events/history?since=0', { headers: H })).json();
  check('有 steward.dispatch 审计事件', events.events.some((e) => e.kind === 'steward.dispatch'));
  check('有 steward.dispatch_finished 审计事件', events.events.some((e) => e.kind === 'steward.dispatch_finished'));

  console.log('4) @steward 触发巡检');
  await waitIdle(H);
  writeFileSync(DECISION, JSON.stringify({ say: '收到，我来处理。', actions: [] }));
  const before = events.events.filter((e) => e.kind === 'steward.review_started').length;
  const say = await fetch(URL_BASE + '/v1/group/messages', {
    method: 'POST', headers: H, body: JSON.stringify({ text: '@steward 请看一下 worker 的结论' }),
  });
  check('群聊发言成功', say.status === 201);
  let triggered = false;
  for (let i = 0; i < 30; i++) {
    const ev = (await (await fetch(URL_BASE + '/v1/events/history?since=0', { headers: H })).json()).events;
    if (ev.filter((e) => e.kind === 'steward.review_started').length > before) { triggered = true; break; }
    await sleep(200);
  }
  check('@steward 触发了巡检', triggered);
  // 等这一轮真的跑完再改决策文件，否则假 pi 会读到下一轮的决策（测试竞态）
  let mentionDone = false;
  for (let i = 0; i < 50; i++) {
    const st = await (await fetch(URL_BASE + '/v1/steward/status', { headers: H })).json();
    if (!st.running && st.last_review?.reason === 'mention') { mentionDone = true; break; }
    await sleep(200);
  }
  check('@steward 的那轮巡检已结束', mentionDone);
  const group2 = await (await fetch(URL_BASE + '/v1/group/messages?limit=20', { headers: H })).json();
  check('群主回应已进群聊频道', group2.group_messages.some((m) => m.from === 'steward' && m.text.includes('收到')));

  console.log('5) 线程 note 里的 @steward 也能触发');
  await waitIdle(H);
  writeFileSync(DECISION, JSON.stringify({ say: '', actions: [] }));
  const beforeNote = (await (await fetch(URL_BASE + '/v1/events/history?since=0', { headers: H })).json()).events
    .filter((e) => e.kind === 'steward.review_started').length;
  const noteRes = await fetch(URL_BASE + '/v1/threads/' + (dispatched?.id ?? 'thr_x') + '/note', {
    method: 'POST', headers: H, body: JSON.stringify({ text: '@steward 请记录这个结论' }),
  });
  check('线程贴条成功（note）', noteRes.status === 200);
  let noteTriggered = false;
  for (let i = 0; i < 30; i++) {
    const ev = (await (await fetch(URL_BASE + '/v1/events/history?since=0', { headers: H })).json()).events;
    if (ev.filter((e) => e.kind === 'steward.review_started').length > beforeNote) { noteTriggered = true; break; }
    await sleep(200);
  }
  check('note 里的 @steward 触发了巡检', noteTriggered);

  console.log('6) suggest 模式不执行派发');
  await waitIdle(H);
  const raw2 = JSON.parse(readFileSync(cfgPath, 'utf8'));
  raw2.steward.mode = 'suggest';
  raw2.steward.enabled = true;
  writeFileSync(cfgPath, JSON.stringify(raw2, null, 2) + '\n');
  writeFileSync(DECISION, JSON.stringify({
    say: '',
    actions: [{ type: 'dispatch', to: 'worker', question: 'suggest 模式不应真的派发' }],
  }));
  const review2 = await (await fetch(URL_BASE + '/v1/steward/review', {
    method: 'POST', headers: H, body: JSON.stringify({ wait: true, reason: 'suggest' }),
  })).json();
  check('suggest 巡检成功', review2.ok === true, JSON.stringify(review2));
  check('suggest 模式把动作记为建议', review2.executed === 1 && String(review2.results?.[0]?.detail).includes('suggest'));
  const threads2 = await (await fetch(URL_BASE + '/v1/threads?limit=50', { headers: H })).json();
  check('suggest 模式没有产生新线程',
    !threads2.threads.some((t) => t.fromAgent === 'steward' && String(t.title).includes('suggest')));

  console.log('7) CLI 入口（chat / steward status / steward init）');
  const chatOut = spawnSync(process.execPath, [join(ROOT, 'dist', 'main.js'), 'chat', '--home', HOME, '--url', URL_BASE, '--limit', '10'], { encoding: 'utf8' });
  check('agent-hub chat 能读到群主公告', chatOut.status === 0 && chatOut.stdout.includes('我先分诊'), chatOut.stdout + chatOut.stderr);
  const statusOut = spawnSync(process.execPath, [join(ROOT, 'dist', 'main.js'), 'steward', 'status', '--home', HOME, '--url', URL_BASE], { encoding: 'utf8' });
  check('agent-hub steward status 返回 JSON', statusOut.status === 0 && statusOut.stdout.includes('"agent_id"'), statusOut.stdout + statusOut.stderr);
  const initHome = join(HOME, 'init-home');
  const initOut = spawnSync(process.execPath, [join(ROOT, 'dist', 'main.js'), 'steward', 'init', '--home', initHome, '--keep-disabled', '--model', 'test/model'], { encoding: 'utf8' });
  let initCfg = null;
  try { initCfg = JSON.parse(readFileSync(join(initHome, 'hub.json'), 'utf8')); } catch { /* 忽略 */ }
  const initAgent = initCfg?.agents?.find((a) => a.id === 'steward');
  check('steward init 注册 pi 群主', initOut.status === 0 && initAgent?.role === 'steward' && initAgent?.runtime === 'pi', initOut.stdout + initOut.stderr);
  check('steward init 写入源码构建的 pi 路径', String(initAgent?.wake?.command ?? '').includes('vendor/pi'), JSON.stringify(initAgent?.wake));
  check('steward init 写入模型与未启用状态', initCfg?.steward?.model === 'test/model' && initCfg?.steward?.enabled === false);

  console.log('8) 真实 pi 构建产物可启动（无凭据时应明确报错，不烧额度）');
  const pi = spawnSync(process.execPath, [join(ROOT, 'vendor', 'pi', 'packages', 'coding-agent', 'dist', 'bundle', 'cli.js'), '--version'], {
    cwd: ROOT, encoding: 'utf8', timeout: 30000,
  });
  check('vendor/pi CLI 输出版本号', pi.status === 0 && /^1\.2\.0/.test(pi.stdout.trim()), pi.stdout + pi.stderr);
  const isolatedEnv = { ...process.env, PI_CODING_AGENT_DIR: join(HOME, 'pi-empty') };
  for (const k of Object.keys(isolatedEnv)) {
    if (/^(ANTHROPIC|OPENAI|GEMINI|GROQ|XAI|OPENROUTER|ZAI|MISTRAL|MINIMAX|DEEPSEEK|CEREBRAS|AI_GATEWAY|OPENCODE|COPILOT)_/.test(k)) delete isolatedEnv[k];
  }
  const noKey = spawnSync(process.execPath, [join(ROOT, 'vendor', 'pi', 'packages', 'coding-agent', 'dist', 'bundle', 'cli.js'), '--print', '--no-session', '--no-tools', '--no-extensions', '--no-mcp'], {
    cwd: HOME, encoding: 'utf8', timeout: 30000, env: isolatedEnv, input: '只回复 OK',
  });
  check('无凭据时 pi 明确提示 No API key', /No API key|API key found/i.test(noKey.stdout + noKey.stderr), (noKey.stdout + noKey.stderr).slice(0, 300));

  serve.kill('SIGTERM');
  await sleep(400);
  console.log(failures === 0 ? '\n群主冒烟测试全部通过' : '\n有 ' + failures + ' 项失败');
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e) => { console.error(e); process.exit(1); });
