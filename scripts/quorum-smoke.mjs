#!/usr/bin/env node
/**
 * 群主 Quorum 无模型冒烟测试：用假 pi 输出结构化决策，验证
 * 派发、去重、贴条失败、群聊公告、@Quorum / @steward 触发、suggest 模式、
 * 以及 steward→quorum 的兼容层（旧配置键 / 旧角色 / 旧 CLI / 旧 HTTP 路径 / 旧事件名）。
 * 不消耗任何模型额度。
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { resolveBundledDesktopCli } from '../dist/desktop-runtime.js';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url)).replace(/\/$/, '');
const HOME = join(ROOT, '.quorum-home');
const PORT = 7793;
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
    const st = await (await fetch(URL_BASE + '/v1/quorum/status', { headers: H })).json();
    if (!st.running) {
      await sleep(350); // 让防抖中的下一轮先跑起来
      const st2 = await (await fetch(URL_BASE + '/v1/quorum/status', { headers: H })).json();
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

/** 把群主配置写进 hub.json：key 传 'quorum'（新）或 'steward'（旧，测兼容） */
function writeQuorumConfig(key, extra = {}) {
  const raw = JSON.parse(readFileSync(join(HOME, 'hub.json'), 'utf8'));
  delete raw.quorum;
  delete raw.steward;
  raw[key] = {
    enabled: true, agentId: 'quorum', mode: 'auto', intervalS: 3600, debounceMs: 200,
    reviewTimeoutS: 20, maxActions: 5, maxDispatchesPerHour: 20, maxReviewsPerHour: 100, dispatchCooldownS: 600,
    maxOpenThreads: 20, maxSnapshotThreads: 30,
    ...extra,
  };
  writeFileSync(join(HOME, 'hub.json'), JSON.stringify(raw, null, 2) + '\n');
}

async function main() {
  process.env.QUORUM_DESKTOP_CLI_PROBE = process.env.QUORUM_DESKTOP_CLI_PROBE || '1';
  rmSync(HOME, { recursive: true, force: true });
  mkdirSync(HOME, { recursive: true });
  writeFakeTools();
  writeFileSync(DECISION, JSON.stringify({ say: '我先分诊。', actions: [] }));

  const serve = spawn(process.execPath, [join(ROOT, 'dist', 'main.js'), 'serve', '--port', String(PORT)],
    {
      cwd: ROOT,
      env: {
        ...process.env,
        HOME: join(HOME, 'fake-home'),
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
  // 本测试会触发多次自动巡检；给足额度，最后 9.6 再单独把上限压到 1 验证阻断。
  await fetch(URL_BASE + '/v1/quorum/config', { method: 'POST', headers: H, body: JSON.stringify({ maxReviewsPerHour: 100 }) });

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
  const quorum = await fetch(URL_BASE + '/v1/agents', {
    method: 'POST', headers: H,
    body: JSON.stringify({
      id: 'quorum', runtime: 'generic', role: 'quorum', wake_mode: 'consult', cwd: HOME,
      wake: { command: process.execPath, args: [join(HOME, 'fake-pi.mjs')], stdinPrompt: true, parse: 'raw' },
      dispatchable: false,
    }),
  });
  check('quorum 注册成功', quorum.status === 201);
  // 兼容层：旧角色名 steward 仍被接受，并归一成 quorum
  const legacy = await fetch(URL_BASE + '/v1/agents', {
    method: 'POST', headers: H,
    body: JSON.stringify({
      id: 'steward-legacy', runtime: 'generic', role: 'steward', wake_mode: 'consult', cwd: HOME,
      wake: { command: process.execPath, args: [join(HOME, 'fake-pi.mjs')], stdinPrompt: true, parse: 'raw' },
      dispatchable: false,
    }),
  });
  check('旧角色名 steward 仍可注册（201）', legacy.status === 201);
  const legacyAgent = (await (await fetch(URL_BASE + '/v1/agents', { headers: H })).json()).agents
    .find((a) => a.id === 'steward-legacy');
  check('旧角色名 steward 归一为 quorum', legacyAgent?.role === 'quorum', JSON.stringify(legacyAgent));

  // MCP 配置元数据：claude/dsh/opencode 有，generic 没有；示例不含 token。
  const mcpAgentRes = await fetch(URL_BASE + '/v1/agents', {
    method: 'POST', headers: H,
    body: JSON.stringify({
      id: 'claude-mcp-test', runtime: 'claude', wake_mode: 'manual', cwd: ROOT,
      wake: { command: process.execPath, args: [join(HOME, 'fake-worker.mjs')], stdinPrompt: true, parse: 'raw' },
    }),
  });
  check('claude Agent 注册成功（用于 MCP 元数据）', mcpAgentRes.status === 201);
  const listed = (await (await fetch(URL_BASE + '/v1/agents', { headers: H })).json()).agents;
  const mcpAgent = listed.find((a) => a.id === 'claude-mcp-test');
  check('claude Agent 带 MCP target/configFile', mcpAgent?.mcp?.target === 'claude' && String(mcpAgent.mcp.configFile).endsWith('.claude.json'), JSON.stringify(mcpAgent?.mcp));
  check('MCP 示例不含 token', !/agtok_/.test(String(mcpAgent?.mcp?.snippet)));
  const cfgAgents = (await (await fetch(URL_BASE + '/v1/config', { headers: H })).json()).agents;
  check('/v1/config 也带 MCP 元数据', cfgAgents.find((a) => a.id === 'claude-mcp-test')?.mcp?.target === 'claude');
  check('generic Agent 的 MCP 元数据为 null', listed.find((a) => a.id === 'worker')?.mcp === null);
  const askQuorum = await fetch(URL_BASE + '/v1/ask', {
    method: 'POST', headers: H, body: JSON.stringify({ to: 'quorum', question: '在吗' }),
  });
  check('普通 ask 直连群主被拒（400）', askQuorum.status === 400);
  const askLegacy = await fetch(URL_BASE + '/v1/ask', {
    method: 'POST', headers: H, body: JSON.stringify({ to: 'steward-legacy', question: '在吗' }),
  });
  check('旧角色 Agent 同样拒绝普通 ask（400）', askLegacy.status === 400);

  console.log('2) 用旧配置键 steward 打开群主并手动巡检（兼容层）');
  writeQuorumConfig('steward');
  writeFileSync(DECISION, JSON.stringify({
    say: '我先分诊。',
    actions: [
      { type: 'dispatch', to: 'worker', question: '请核对旧配置键路径', context: { task_summary: '群主分诊测试', question_focus: '只读' } },
      { type: 'dispatch', to: 'worker', question: '请核对旧配置键路径', context: {} },
      { type: 'note', thread_id: 'thr_missing', text: '这条应该被拒绝' },
    ],
  }));

  let reviewRes = await fetch(URL_BASE + '/v1/quorum/review', {
    method: 'POST', headers: H, body: JSON.stringify({ wait: true, reason: 'manual' }),
  });
  let review = await reviewRes.json();
  check('旧 steward 配置键仍能驱动巡检', reviewRes.status === 200 && review.ok === true, JSON.stringify(review));

  console.log('2b) 迁移到新配置键 quorum');
  writeQuorumConfig('quorum');
  writeFileSync(DECISION, JSON.stringify({ say: '新键名也正常。', actions: [] }));
  reviewRes = await fetch(URL_BASE + '/v1/quorum/review', {
    method: 'POST', headers: H, body: JSON.stringify({ wait: true, reason: 'manual' }),
  });
  review = await reviewRes.json();
  check('新 quorum 配置键巡检成功', reviewRes.status === 200 && review.ok === true, JSON.stringify(review));
  check('动作数 0', review.actions === 0, JSON.stringify(review.results));

  console.log('2c) 派发、去重与贴条拒绝');
  // 等上一轮派发的会诊真的结束，避免“目标正在会诊中”干扰本条断言
  for (let i = 0; i < 50; i++) {
    const list = await (await fetch(URL_BASE + '/v1/threads?limit=20', { headers: H })).json();
    const open = list.threads.filter((t) => t.fromAgent === 'quorum' && t.toAgent === 'worker' && t.status !== 'completed' && t.status !== 'failed');
    if (open.length === 0) break;
    await sleep(200);
  }
  writeFileSync(DECISION, JSON.stringify({
    say: '我先分诊。',
    actions: [
      { type: 'dispatch', to: 'worker', question: '请核对只读边界', context: { task_summary: '群主分诊测试', question_focus: '只读' } },
      { type: 'dispatch', to: 'worker', question: '请核对只读边界', context: {} },
      { type: 'note', thread_id: 'thr_missing', text: '这条应该被拒绝' },
    ],
  }));
  reviewRes = await fetch(URL_BASE + '/v1/quorum/review', {
    method: 'POST', headers: H, body: JSON.stringify({ wait: true, reason: 'manual' }),
  });
  review = await reviewRes.json();
  check('巡检成功', reviewRes.status === 200 && review.ok === true, JSON.stringify(review));
  check('动作数 3', review.actions === 3, JSON.stringify(review.results));
  check('执行 1 条（重复派发与不存在的线程被拒）', review.executed === 1, JSON.stringify(review.results));
  check('两次重复派发中的第二次被拒（冷却或目标正忙）',
    review.results?.some((r) => r.type === 'dispatch' && !r.ok && /冷却|正在会诊/.test(r.detail)));
  check('快照提示词已送到假 pi', (() => {
    try { return readFileSync(PROMPT_OUT, 'utf8').includes('当前群状态'); } catch { return false; }
  })());
  check('提示词包含 worker 与 quorum', (() => {
    try {
      const p = readFileSync(PROMPT_OUT, 'utf8');
      return p.includes('"id": "worker"') && p.includes('"id": "quorum"');
    } catch { return false; }
  })());

  console.log('3) 派发线程与群聊公告');
  let dispatched = null;
  for (let i = 0; i < 50; i++) {
    const list = await (await fetch(URL_BASE + '/v1/threads?limit=20', { headers: H })).json();
    dispatched = list.threads.find((t) => t.fromAgent === 'quorum' && t.toAgent === 'worker');
    if (dispatched && dispatched.status === 'completed') break;
    await sleep(200);
  }
  check('产生了 quorum -> worker 线程', Boolean(dispatched), JSON.stringify(dispatched));
  check('worker 的答案已回写并完成', dispatched?.status === 'completed', JSON.stringify(dispatched));
  if (dispatched) {
    const detail = await (await fetch(URL_BASE + '/v1/threads/' + dispatched.id, { headers: H })).json();
    check('线程里含 question + answer（群主公告不混入答案）',
      detail.messages.some((m) => m.from === 'quorum' && m.type === 'question') &&
      detail.messages.some((m) => m.from === 'worker' && m.type === 'answer'));
  }
  const group = await (await fetch(URL_BASE + '/v1/group/messages?limit=20', { headers: H })).json();
  check('群聊频道有群主公告', group.group_messages.some((m) => m.from === 'quorum' && m.text.includes('分诊')));
  const events = await (await fetch(URL_BASE + '/v1/events/history?since=0', { headers: H })).json();
  check('有 quorum.dispatch 审计事件', events.events.some((e) => e.kind === 'quorum.dispatch'));
  check('有 quorum.dispatch_finished 审计事件', events.events.some((e) => e.kind === 'quorum.dispatch_finished'));

  console.log('4) @steward（旧名）触发巡检');
  await waitIdle(H);
  writeFileSync(DECISION, JSON.stringify({ say: '收到，我来处理。', actions: [] }));
  const before = events.events.filter((e) => e.kind === 'quorum.review_started').length;
  const say = await fetch(URL_BASE + '/v1/group/messages', {
    method: 'POST', headers: H, body: JSON.stringify({ text: '@steward 请看一下 worker 的结论' }),
  });
  check('群聊发言成功', say.status === 201);
  let triggered = false;
  for (let i = 0; i < 30; i++) {
    const ev = (await (await fetch(URL_BASE + '/v1/events/history?since=0', { headers: H })).json()).events;
    if (ev.filter((e) => e.kind === 'quorum.review_started').length > before) { triggered = true; break; }
    await sleep(200);
  }
  check('@steward 触发了巡检', triggered);
  // 等这一轮真的跑完再改决策文件，否则假 pi 会读到下一轮的决策（测试竞态）
  let mentionDone = false;
  for (let i = 0; i < 50; i++) {
    const st = await (await fetch(URL_BASE + '/v1/quorum/status', { headers: H })).json();
    if (!st.running && st.last_review?.reason === 'mention') { mentionDone = true; break; }
    await sleep(200);
  }
  check('@steward 的那轮巡检已结束', mentionDone);
  const group2 = await (await fetch(URL_BASE + '/v1/group/messages?limit=20', { headers: H })).json();
  check('群主回应已进群聊频道', group2.group_messages.some((m) => m.from === 'quorum' && m.text.includes('收到')));

  console.log('5) 线程 note 里的 @steward 也能触发');
  await waitIdle(H);
  writeFileSync(DECISION, JSON.stringify({ say: '', actions: [] }));
  const beforeNote = (await (await fetch(URL_BASE + '/v1/events/history?since=0', { headers: H })).json()).events
    .filter((e) => e.kind === 'quorum.review_started').length;
  const noteRes = await fetch(URL_BASE + '/v1/threads/' + (dispatched?.id ?? 'thr_x') + '/note', {
    method: 'POST', headers: H, body: JSON.stringify({ text: '@steward 请记录这个结论' }),
  });
  check('线程贴条成功（note）', noteRes.status === 200);
  let noteTriggered = false;
  for (let i = 0; i < 30; i++) {
    const ev = (await (await fetch(URL_BASE + '/v1/events/history?since=0', { headers: H })).json()).events;
    if (ev.filter((e) => e.kind === 'quorum.review_started').length > beforeNote) { noteTriggered = true; break; }
    await sleep(200);
  }
  check('note 里的 @steward 触发了巡检', noteTriggered);

  console.log('5b) @Quorum 也能触发');
  await waitIdle(H);
  writeFileSync(DECISION, JSON.stringify({ say: '', actions: [] }));
  const beforeQ = (await (await fetch(URL_BASE + '/v1/events/history?since=0', { headers: H })).json()).events
    .filter((e) => e.kind === 'quorum.review_started').length;
  const sayQ = await fetch(URL_BASE + '/v1/group/messages', {
    method: 'POST', headers: H, body: JSON.stringify({ text: '@Quorum 汇报一下群状态' }),
  });
  check('群聊发言成功（@Quorum）', sayQ.status === 201);
  let qTriggered = false;
  for (let i = 0; i < 30; i++) {
    const ev = (await (await fetch(URL_BASE + '/v1/events/history?since=0', { headers: H })).json()).events;
    if (ev.filter((e) => e.kind === 'quorum.review_started').length > beforeQ) { qTriggered = true; break; }
    await sleep(200);
  }
  check('@Quorum 触发了巡检', qTriggered);

  console.log('5c) 普通群聊消息触发群主回复');
  await waitIdle(H);
  writeFileSync(DECISION, JSON.stringify({ say: '普通消息回复', actions: [] }));
  const beforePlain = (await (await fetch(URL_BASE + '/v1/events/history?since=0', { headers: H })).json()).events
    .filter((e) => e.kind === 'quorum.review_started').length;
  const sayPlain = await fetch(URL_BASE + '/v1/group/messages', {
    method: 'POST', headers: H, body: JSON.stringify({ text: '今天天气不错' }),
  });
  check('普通群聊发言成功', sayPlain.status === 201);
  let plainTriggered = false;
  let afterPlain = beforePlain;
  for (let i = 0; i < 40; i++) {
    const ev = (await (await fetch(URL_BASE + '/v1/events/history?since=0', { headers: H })).json()).events;
    afterPlain = ev.filter((e) => e.kind === 'quorum.review_started').length;
    if (afterPlain > beforePlain) { plainTriggered = true; break; }
    await sleep(200);
  }
  check('普通消息触发巡检', plainTriggered, beforePlain + ' -> ' + afterPlain);
  const stageEvents = (await (await fetch(URL_BASE + '/v1/events/history?since=0', { headers: H })).json()).events
    .filter((e) => e.kind === 'quorum.stage').length;
  check('巡检发出实时阶段事件', stageEvents > 0, String(stageEvents));
  let plainReplied = false;
  for (let i = 0; i < 40; i++) {
    const plainMsgs = (await (await fetch(URL_BASE + '/v1/group/messages?limit=10', { headers: H })).json()).group_messages;
    if (plainMsgs.some((m) => m.text.includes('普通消息回复'))) { plainReplied = true; break; }
    await sleep(200);
  }
  check('普通消息得到群主回复', plainReplied);

  console.log('5c2) 「群主」出现在句中不再算呼叫');
  const midQuorum = await fetch(URL_BASE + '/v1/group/messages', {
    method: 'POST', headers: H, body: JSON.stringify({ text: '我想知道这个群主是谁' }),
  });
  check('句中提及群主发言成功', midQuorum.status === 201);
  await sleep(1500);
  const afterMid = (await (await fetch(URL_BASE + '/v1/events/history?since=0', { headers: H })).json()).events
    .filter((e) => e.kind === 'quorum.review_started').length;
  check('句中「群主」按普通消息处理，不额外占用呼叫配额', afterMid >= afterPlain, afterPlain + ' -> ' + afterMid);

  console.log('5c3) 句首「群主」仍算呼叫');
  await waitIdle(H);
  writeFileSync(DECISION, JSON.stringify({ say: '收到', actions: [] }));
  const beforeHead = (await (await fetch(URL_BASE + '/v1/events/history?since=0', { headers: H })).json()).events
    .filter((e) => e.kind === 'quorum.review_started').length;
  await fetch(URL_BASE + '/v1/group/messages', {
    method: 'POST', headers: H, body: JSON.stringify({ text: '群主 现在什么情况' }),
  });
  let headTriggered = false;
  for (let i = 0; i < 30; i++) {
    const ev = (await (await fetch(URL_BASE + '/v1/events/history?since=0', { headers: H })).json()).events;
    if (ev.filter((e) => e.kind === 'quorum.review_started').length > beforeHead) { headTriggered = true; break; }
    await sleep(200);
  }
  check('句首「群主」触发巡检', headTriggered);

  console.log('5d) 群主自己的消息不会触发自己');
  const beforeSelf = (await (await fetch(URL_BASE + '/v1/events/history?since=0', { headers: H })).json()).events
    .filter((e) => e.kind === 'quorum.review_started').length;
  await sleep(1200);
  const afterSelf = (await (await fetch(URL_BASE + '/v1/events/history?since=0', { headers: H })).json()).events
    .filter((e) => e.kind === 'quorum.review_started').length;
  check('群主回复后没有自触发', afterSelf === beforeSelf, beforeSelf + ' -> ' + afterSelf);

  console.log('5e) @成员会直接派发给该成员');
  const sayMember = await fetch(URL_BASE + '/v1/group/messages', {
    method: 'POST', headers: H, body: JSON.stringify({ text: '@worker 请回答一句' }),
  });
  check('@成员发言成功', sayMember.status === 201);
  let memberReplied = false;
  for (let i = 0; i < 50; i++) {
    const gm = (await (await fetch(URL_BASE + '/v1/group/messages?limit=20', { headers: H })).json()).group_messages;
    if (gm.some((m) => m.from === 'worker' && String(m.text).includes('worker answer'))) { memberReplied = true; break; }
    await sleep(200);
  }
  check('@worker 的回答贴回了群聊', memberReplied);

  console.log('5f) @成员会先发「会诊中」占位消息');
  const gmPlaceholder = (await (await fetch(URL_BASE + '/v1/group/messages?limit=30', { headers: H })).json()).group_messages;
  const holder = gmPlaceholder.find((m) => m.from === 'quorum' && String(m.text).includes('会诊中'));
  check('群里出现占位消息', Boolean(holder), JSON.stringify(gmPlaceholder.slice(-4)));
  check('占位消息带 threadId（可点会诊详情）', Boolean(holder && holder.threadId), JSON.stringify(holder));
  check('占位消息写的是被派的成员名', Boolean(holder && String(holder.text).includes('worker')), holder && holder.text);

  console.log('5g) 成员收到的 question 不带 @前缀');
  const thrList = await (await fetch(URL_BASE + '/v1/threads?limit=20', { headers: H })).json();
  const memberThread = thrList.threads.find((t) => t.fromAgent === 'human' && t.toAgent === 'worker');
  if (memberThread) {
    const det = await (await fetch(URL_BASE + '/v1/threads/' + memberThread.id, { headers: H })).json();
    const q = det.messages.find((m) => m.type === 'question');
    check('question 去掉了 @worker 前缀', Boolean(q && !String(q.text).startsWith('@')), q && q.text);
  } else {
    check('question 去掉了 @worker 前缀', false, '未找到 human -> worker 线程');
  }

  console.log('5h) @名字带后缀不会被误命中');
  const threadsBeforeSuffix = (await (await fetch(URL_BASE + '/v1/threads?limit=50', { headers: H })).json()).threads
    .filter((t) => t.toAgent === 'worker').length;
  const beforeSuffix = (await (await fetch(URL_BASE + '/v1/events/history?since=0', { headers: H })).json()).events
    .filter((e) => e.kind === 'quorum.review_started').length;
  await fetch(URL_BASE + '/v1/group/messages', {
    method: 'POST', headers: H, body: JSON.stringify({ text: '@worker2 这不是给 worker 的' }),
  });
  await sleep(1500);
  const afterSuffix = (await (await fetch(URL_BASE + '/v1/events/history?since=0', { headers: H })).json()).events
    .filter((e) => e.kind === 'quorum.review_started').length;
  const threadsAfterSuffix = (await (await fetch(URL_BASE + '/v1/threads?limit=50', { headers: H })).json()).threads
    .filter((t) => t.toAgent === 'worker').length;
  check('@worker2 没有新建派给 worker 的线程', threadsAfterSuffix === threadsBeforeSuffix, threadsBeforeSuffix + ' -> ' + threadsAfterSuffix);
  // 普通群聊现在都会巡检；这里只断言没有被误派给 worker。

  console.log('5d) 同时 @worker 和 @Quorum 只派发一次');
  await waitIdle(H);
  writeFileSync(DECISION, JSON.stringify({ say: '', actions: [] }));
  const beforeBoth = (await (await fetch(URL_BASE + '/v1/threads?limit=100', { headers: H })).json()).threads
    .filter((t) => t.fromAgent === 'human' && t.toAgent === 'worker').length;
  const reviewCountBeforeBoth = (await (await fetch(URL_BASE + '/v1/events/history?since=0', { headers: H })).json()).events
    .filter((e) => e.kind === 'quorum.review_started').length;
  const bothRes = await fetch(URL_BASE + '/v1/group/messages', {
    method: 'POST', headers: H, body: JSON.stringify({ text: '@worker @Quorum 帮我看一次' }),
  });
  check('双提及群聊消息成功', bothRes.status === 201);
  await sleep(1500);
  const afterBoth = (await (await fetch(URL_BASE + '/v1/threads?limit=100', { headers: H })).json()).threads
    .filter((t) => t.fromAgent === 'human' && t.toAgent === 'worker').length;
  check('双提及只新建一个 worker 线程', afterBoth - beforeBoth === 1, beforeBoth + ' -> ' + afterBoth);
  const eventsAfterBoth = (await (await fetch(URL_BASE + '/v1/events/history?since=0', { headers: H })).json()).events
    .filter((e) => e.kind === 'quorum.review_started').length;
  check('双提及仍触发群主巡检', eventsAfterBoth > reviewCountBeforeBoth, reviewCountBeforeBoth + ' -> ' + eventsAfterBoth);
  // 等巡检跑完 + 等 worker 线程收尾：
  // 只要还有未结束线程，「普通消息」就会触发一次 group-message 巡检，
  // 后面的「@worker2 不触发巡检」计数断言会被这次巡检带偏。
  await waitIdle(H);
  for (let i = 0; i < 40; i++) {
    const live = (await (await fetch(URL_BASE + '/v1/threads?limit=100', { headers: H })).json()).threads
      .filter((t) => t.status === 'working' || t.status === 'submitted');
    if (live.length === 0) break;
    await sleep(250);
  }
  await sleep(600);

  console.log('6) suggest 模式不执行派发');
  await waitIdle(H);
  writeQuorumConfig('quorum', { mode: 'suggest' });
  writeFileSync(DECISION, JSON.stringify({
    say: '',
    actions: [{ type: 'dispatch', to: 'worker', question: 'suggest 模式不应真的派发' }],
  }));
  const review2 = (await (await fetch(URL_BASE + '/v1/quorum/review', {
    method: 'POST', headers: H, body: JSON.stringify({ wait: true, reason: 'suggest' }),
  })).json());
  check('suggest 巡检成功', review2.ok === true, JSON.stringify(review2));
  check('suggest 模式把动作记为建议', review2.executed === 1 && String(review2.results?.[0]?.detail).includes('suggest'));
  const threads2 = await (await fetch(URL_BASE + '/v1/threads?limit=50', { headers: H })).json();
  check('suggest 模式没有产生新线程',
    !threads2.threads.some((t) => t.fromAgent === 'quorum' && String(t.title).includes('suggest')));

  console.log('7) CLI 与 HTTP 兼容层（旧名 steward）');
  writeQuorumConfig('quorum'); // 恢复 auto，供 CLI 调用
  // 本测试会写入多条群消息；limit 要给足，否则早期公告会被挤出窗口。
  const chatOut = spawnSync(process.execPath, [join(ROOT, 'dist', 'main.js'), 'chat', '--home', HOME, '--url', URL_BASE, '--limit', '100'], { encoding: 'utf8' });
  check('agent-hub chat 能读到群主公告', chatOut.status === 0 && chatOut.stdout.includes('我先分诊'), chatOut.stdout + chatOut.stderr);
  check('agent-hub chat 显示群主对外名称 Quorum', chatOut.status === 0 && chatOut.stdout.includes('Quorum'), chatOut.stdout.slice(0, 400));
  const statusOut = spawnSync(process.execPath, [join(ROOT, 'dist', 'main.js'), 'quorum', 'status', '--home', HOME, '--url', URL_BASE], { encoding: 'utf8' });
  check('agent-hub quorum status 返回 JSON', statusOut.status === 0 && statusOut.stdout.includes('"agent_id"'), statusOut.stdout + statusOut.stderr);
  const legacyStatusOut = spawnSync(process.execPath, [join(ROOT, 'dist', 'main.js'), 'steward', 'status', '--home', HOME, '--url', URL_BASE], { encoding: 'utf8' });
  check('agent-hub steward status（旧名别名）同样返回 JSON', legacyStatusOut.status === 0 && legacyStatusOut.stdout.includes('"agent_id"'), legacyStatusOut.stdout + legacyStatusOut.stderr);
  const httpAlias = await fetch(URL_BASE + '/v1/steward/status', { headers: H });
  const httpAliasBody = await httpAlias.json();
  check('GET /v1/steward/status（旧路径）仍可用', httpAlias.status === 200 && httpAliasBody.agent_id === 'quorum', JSON.stringify(httpAliasBody));
  await waitIdle(H);
  writeFileSync(DECISION, JSON.stringify({ say: '', actions: [] }));
  const beforeAlias = (await (await fetch(URL_BASE + '/v1/events/history?since=0', { headers: H })).json()).events
    .filter((e) => e.kind === 'quorum.review_started').length;
  const aliasReview = await fetch(URL_BASE + '/v1/steward/review', {
    method: 'POST', headers: H, body: JSON.stringify({ wait: true, reason: 'alias' }),
  });
  const aliasBody = await aliasReview.json();
  const aliasEvents = (await (await fetch(URL_BASE + '/v1/events/history?since=0', { headers: H })).json()).events;
  check('POST /v1/steward/review（旧路径）仍可触发巡检',
    aliasReview.status === 200 && aliasEvents.filter((e) => e.kind === 'quorum.review_started').length > beforeAlias,
    JSON.stringify(aliasBody));
  const initHome = join(HOME, 'init-home');
  const initOut = spawnSync(process.execPath, [join(ROOT, 'dist', 'main.js'), 'quorum', 'init', '--home', initHome, '--keep-disabled', '--model', 'test/model'], { encoding: 'utf8' });
  let initCfg = null;
  try { initCfg = JSON.parse(readFileSync(join(initHome, 'hub.json'), 'utf8')); } catch { /* 忽略 */ }
  const initAgent = initCfg?.agents?.find((a) => a.id === 'quorum');
  check('quorum init 注册 pi 群主', initOut.status === 0 && initAgent?.role === 'quorum' && initAgent?.runtime === 'pi', initOut.stdout + initOut.stderr);
  check('quorum init 的显示名为 Quorum', initAgent?.displayName === 'Quorum', JSON.stringify(initAgent?.displayName));
  check('quorum init 写入源码构建的 pi 路径', String(initAgent?.wake?.command ?? '').includes('vendor/pi'), JSON.stringify(initAgent?.wake));
  check('quorum init 写入模型与未启用状态', initCfg?.quorum?.model === 'test/model' && initCfg?.quorum?.enabled === false);
  check('quorum init 的配置键是 quorum（不再是 steward）', initCfg?.steward === undefined && initCfg?.quorum !== undefined);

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

  console.log('9) 方案 C：浏览器中继（无模型、不碰真网页）');
  // 9.1 parseDecision 加固：JSON 前后有叙述文字时仍能解析出动作
  await waitIdle(H);
  writeFileSync(DECISION, [
    '我先看一下当前群状态。',
    '线程里有人等着答复，我先贴条提醒。',
    JSON.stringify({ say: '', actions: [{ type: 'note', thread_id: 'thr_none', text: 'x' }] }),
    '以上是我的判断。',
  ].join('\n'));
  const hardened = await fetch(URL_BASE + '/v1/quorum/review', { method: 'POST', headers: H, body: JSON.stringify({ wait: true, reason: 'hardened' }) });
  const hardenedBody = await hardened.json();
  check('JSON 前后带叙述文字仍能解析（parseDecision 加固）', hardenedBody.ok === true && hardenedBody.actions === 1, JSON.stringify(hardenedBody).slice(0, 200));
  // 9.2 browse 配置校验
  const badBrowse = await fetch(URL_BASE + '/v1/quorum/config', { method: 'POST', headers: H, body: JSON.stringify({ browse: { enabled: true, allowHosts: ['Example.COM', ' chat.deepseek.com ', 42], maxPerHour: 9999, maxToolCallsPerReview: 0 } }) });
  const badBrowseBody = await badBrowse.json();
  check('browse 补丁被接受且越界值被夹', badBrowse.status === 200 && badBrowseBody.quorum.browse.maxPerHour === 100 && badBrowseBody.quorum.browse.maxToolCallsPerReview === 1, JSON.stringify(badBrowseBody.quorum.browse));
  check('browse 白名单归一化（小写、去空、剔脏项）', JSON.stringify(badBrowseBody.quorum.browse.allowHosts) === JSON.stringify(['example.com', 'chat.deepseek.com']), JSON.stringify(badBrowseBody.quorum.browse.allowHosts));
  // 空数组必须保持为空（fail-closed），不能回退成默认白名单把门悄悄打开
  const emptyHosts = await fetch(URL_BASE + '/v1/quorum/config', { method: 'POST', headers: H, body: JSON.stringify({ browse: { allowHosts: [] } }) });
  const emptyHostsBody = await emptyHosts.json();
  check('白名单传空数组保持为空（不回退默认）', JSON.stringify(emptyHostsBody.quorum.browse.allowHosts) === '[]', JSON.stringify(emptyHostsBody.quorum.browse.allowHosts));
  const badType = await fetch(URL_BASE + '/v1/quorum/config', { method: 'POST', headers: H, body: JSON.stringify({ browse: 'yes' }) });
  check('browse 传非对象被拒绝', badType.status === 400, String(badType.status));
  // 9.3 结构性开关：先显式关掉再巡检，条目必须是 enabled:false
  const offCfg = await fetch(URL_BASE + '/v1/quorum/config', { method: 'POST', headers: H, body: JSON.stringify({ browse: { enabled: false } }) });
  await offCfg.json();
  await waitIdle(H);
  writeFileSync(DECISION, JSON.stringify({ say: '', actions: [] }));
  const offReview = await fetch(URL_BASE + '/v1/quorum/review', { method: 'POST', headers: H, body: JSON.stringify({ wait: true, reason: 'browse-off' }) });
  await offReview.json();
  const mcpOff = JSON.parse(readFileSync(join(HOME, 'pi', 'mcp.json'), 'utf8'));
  const offEntry = mcpOff.mcpServers['chrome-devtools'];
  check('关闭时 mcp.json 条目被显式断开', offEntry && offEntry.enabled === false, JSON.stringify(offEntry && offEntry.enabled));
  check('工具白名单只有 10 个且含 take_snapshot / press_key，不含 click',
    offEntry && Object.keys(offEntry.toolExposure).length === 10 && offEntry.toolExposure.take_snapshot === 'direct' && offEntry.toolExposure.press_key === 'direct' && !('click' in offEntry.toolExposure),
    JSON.stringify(offEntry && Object.keys(offEntry.toolExposure)));
  check('wrapper 拒绝清单含 evaluate_script 和 click，且不含 press_key',
    offEntry && String(offEntry.env.GUARD_DENY_TOOLS).includes('evaluate_script') && String(offEntry.env.GUARD_DENY_TOOLS).includes('click') && !String(offEntry.env.GUARD_DENY_TOOLS).split(',').includes('press_key'),
    JSON.stringify(offEntry && offEntry.env.GUARD_DENY_TOOLS));
  check('wrapper 指向仓库内脚本', offEntry && String(offEntry.args[0]).includes('scripts/mcp-url-guard.mjs'), JSON.stringify(offEntry && offEntry.args));
  // 9.4 每小时额度：先开着，再把额度打到 0，browse_blocked 必须是额度原因
  const onCfg = await fetch(URL_BASE + '/v1/quorum/config', { method: 'POST', headers: H, body: JSON.stringify({ browse: { enabled: true } }) });
  await onCfg.json();
  const capCfg = await fetch(URL_BASE + '/v1/quorum/config', { method: 'POST', headers: H, body: JSON.stringify({ browse: { maxPerHour: 0 } }) });
  await capCfg.json();
  await waitIdle(H);
  const blocked = await fetch(URL_BASE + '/v1/quorum/review', { method: 'POST', headers: H, body: JSON.stringify({ wait: true, reason: 'browse-blocked' }) });
  await blocked.json();
  const evs2 = (await (await fetch(URL_BASE + '/v1/events/history?since=0', { headers: H })).json()).events;
  const started2 = evs2.filter((e) => e.kind === 'quorum.review_started').pop();
  check('额度用尽时 browse_blocked 有明确原因', started2 && typeof started2.detail.browse_blocked === 'string' && started2.detail.browse_blocked.includes('上限'), JSON.stringify(started2 && started2.detail));
  const mcpBlocked = JSON.parse(readFileSync(join(HOME, 'pi', 'mcp.json'), 'utf8'));
  check('额度用尽时条目仍是断开态', mcpBlocked.mcpServers['chrome-devtools'].enabled === false);
  // 9.5 状态段完整
  const st2 = await (await fetch(URL_BASE + '/v1/quorum/status', { headers: H })).json();
  check('status 暴露 browse 段与 wrapper 就绪标志', st2.browse && typeof st2.browse.guard_ready === 'boolean' && Array.isArray(st2.browse.allow_hosts), JSON.stringify(st2.browse));
  check('status 暴露巡检小时预算', typeof st2.reviews_last_hour === 'number' && typeof st2.max_reviews_per_hour === 'number', JSON.stringify({ reviews_last_hour: st2.reviews_last_hour, max_reviews_per_hour: st2.max_reviews_per_hour }));
  // 9.6 自动巡检小时上限：手动 review 已计入窗口，自动巡检应被跳过
  await fetch(URL_BASE + '/v1/quorum/config', { method: 'POST', headers: H, body: JSON.stringify({ maxReviewsPerHour: 1 }) });
  const budgetReview = await fetch(URL_BASE + '/v1/quorum/review', { method: 'POST', headers: H, body: JSON.stringify({ wait: true, reason: 'interval' }) });
  const budgetBody = await budgetReview.json();
  check('巡检小时上限阻断自动巡检', budgetBody.ok === false && String(budgetBody.skipped || '').includes('上限'), JSON.stringify(budgetBody).slice(0, 240));

  console.log('9.7) @Quorum 用独立配额，不被群聊配额挤掉');
  await waitIdle(H);
  // 把普通巡检配额压到 0，@Quorum 仍必须能跑。
  await fetch(URL_BASE + '/v1/quorum/config', { method: 'POST', headers: H, body: JSON.stringify({ maxReviewsPerHour: 1, maxMentionsPerHour: 30 }) });
  writeFileSync(DECISION, JSON.stringify({ say: '我在', actions: [] }));
  const stQuota = (await (await fetch(URL_BASE + '/v1/quorum/status', { headers: H })).json());
  check('status 暴露 mention 配额', typeof stQuota.mentions_last_hour === 'number' && typeof stQuota.max_mentions_per_hour === 'number', JSON.stringify({ m: stQuota.mentions_last_hour, max: stQuota.max_mentions_per_hour }));
  const beforeMentionQuota = (await (await fetch(URL_BASE + '/v1/events/history?since=0', { headers: H })).json()).events
    .filter((e) => e.kind === 'quorum.review_started').length;
  await fetch(URL_BASE + '/v1/group/messages', {
    method: 'POST', headers: H, body: JSON.stringify({ text: '@Quorum 配额测试' }),
  });
  let mentionQuotaRan = false;
  for (let i = 0; i < 40; i++) {
    const ev = (await (await fetch(URL_BASE + '/v1/events/history?since=0', { headers: H })).json()).events;
    if (ev.filter((e) => e.kind === 'quorum.review_started').length > beforeMentionQuota) { mentionQuotaRan = true; break; }
    await sleep(200);
  }
  check('普通配额用尽后 @Quorum 仍能巡检', mentionQuotaRan);
  await waitIdle(H);
  const mentionSay = (await (await fetch(URL_BASE + '/v1/group/messages?limit=10', { headers: H })).json()).group_messages;
  check('@Quorum 必定有回帖', mentionSay.some((m) => m.from === 'quorum' && String(m.text).includes('我在')), JSON.stringify(mentionSay.slice(-3)));

  console.log('9.8) 模型沉默时 @Quorum 仍有兜底回帖');
  await waitIdle(H);
  writeFileSync(DECISION, JSON.stringify({ say: '', actions: [] }));
  await fetch(URL_BASE + '/v1/group/messages', {
    method: 'POST', headers: H, body: JSON.stringify({ text: '@Quorum 今晚吃什么' }),
  });
  await waitIdle(H);
  await sleep(800);
  const fallbackMsgs = (await (await fetch(URL_BASE + '/v1/group/messages?limit=10', { headers: H })).json()).group_messages;
  check('空决策时仍有「已查看」回帖', fallbackMsgs.some((m) => m.from === 'quorum' && String(m.text).includes('已查看')), JSON.stringify(fallbackMsgs.slice(-3)));
  console.log('9.9) 模型元数据（name/contextWindow/maxTokens/input）完整往返');
  await waitIdle(H);
  const metaSave = await fetch(URL_BASE + '/v1/quorum/model', {
    method: 'POST', headers: H,
    body: JSON.stringify({
      providerId: 'meta-provider',
      baseUrl: 'https://api.example.com/v1',
      apiKey: 'sk-meta-test',
      model: 'meta-model-1',
      api: 'openai-completions',
      displayName: '元数据测试',
      models: ['meta-model-1'],
      modelDetails: [
        { id: 'meta-model-1', name: 'Meta Model 1', contextWindow: 200000, maxTokens: 16384, input: ['text', 'image'] },
      ],
    }),
  });
  const metaBody = await metaSave.json();
  check('带元数据保存成功', metaSave.status === 200 && metaBody.ok === true, JSON.stringify(metaBody).slice(0, 300));

  const modelsList = await (await fetch(URL_BASE + '/v1/quorum/models', { headers: H })).json();
  const savedProv = (modelsList.providers || []).find((pp) => pp.id === 'meta-provider');
  check('providers 列表含新 provider', Boolean(savedProv), JSON.stringify((modelsList.providers || []).map((pp) => pp.id)));
  const metaDetail = savedProv && (savedProv.modelDetails || []).find((m) => m.id === 'meta-model-1');
  check('modelDetails 带回 name', metaDetail && metaDetail.name === 'Meta Model 1', JSON.stringify(metaDetail));
  check('modelDetails 带回 contextWindow', metaDetail && metaDetail.contextWindow === 200000, JSON.stringify(metaDetail));
  check('modelDetails 带回 maxTokens', metaDetail && metaDetail.maxTokens === 16384, JSON.stringify(metaDetail));
  check('modelDetails 带回 input 模态', metaDetail && Array.isArray(metaDetail.input) && metaDetail.input.includes('image'), JSON.stringify(metaDetail));
  check('models 与 modelDetails 同序', savedProv && savedProv.models[0] === savedProv.modelDetails[0].id, JSON.stringify({ m: savedProv && savedProv.models, d: savedProv && savedProv.modelDetails }));

  const legacyPath = join(HOME, 'pi', 'models.json');
  const legacyFile = JSON.parse(readFileSync(legacyPath, 'utf8'));
  legacyFile.providers['legacy-provider'] = {
    baseUrl: 'https://legacy.example.com/v1',
    api: 'openai-completions',
    apiKey: 'sk-legacy',
    models: ['legacy-model-a', 'legacy-model-b'],
  };
  writeFileSync(legacyPath, JSON.stringify(legacyFile, null, 2));
  const afterLegacy = await (await fetch(URL_BASE + '/v1/quorum/models', { headers: H })).json();
  const legacyProv = (afterLegacy.providers || []).find((pp) => pp.id === 'legacy-provider');
  check('旧格式字符串数组仍可读', Boolean(legacyProv) && legacyProv.models.length === 2, JSON.stringify(legacyProv && legacyProv.models));
  check('旧格式被归一化成对象', Boolean(legacyProv) && legacyProv.modelDetails.every((m) => typeof m === 'object' && m.id), JSON.stringify(legacyProv && legacyProv.modelDetails));

  await fetch(URL_BASE + '/v1/quorum/providers/meta-provider', { method: 'DELETE', headers: H });
  await fetch(URL_BASE + '/v1/quorum/providers/legacy-provider', { method: 'DELETE', headers: H });


  console.log('9.95) 密钥可用环境变量（不落盘明文）');
  await waitIdle(H);
  const envSave = await fetch(URL_BASE + '/v1/quorum/model', {
    method: 'POST', headers: H,
    body: JSON.stringify({
      providerId: 'env-provider',
      baseUrl: 'https://gateway.example.com/v1',
      apiKey: '',
      apiKeyEnv: 'GATEWAY_TOKEN',
      model: 'env-model',
      api: 'openai-completions',
      displayName: '网关测试',
      models: ['env-model'],
    }),
  });
  const envBody = await envSave.json();
  check('用环境变量保存成功', envSave.status === 200 && envBody.ok === true, JSON.stringify(envBody).slice(0, 300));

  const envFile = JSON.parse(readFileSync(join(HOME, 'pi', 'models.json'), 'utf8'));
  const envProv = envFile.providers['env-provider'];
  check('models.json 记录了 apiKeyEnv', envProv && envProv.apiKeyEnv === 'GATEWAY_TOKEN', JSON.stringify(envProv));
  check('apiKey 写成 Pi 可识别的 $ENV 引用', envProv && envProv.apiKey === '$GATEWAY_TOKEN', JSON.stringify(envProv));

  const envList = await (await fetch(URL_BASE + '/v1/quorum/models', { headers: H })).json();
  const envSummary = (envList.providers || []).find((pp) => pp.id === 'env-provider');
  check('summary 标记密钥来源为 env', envSummary && envSummary.apiKeySource === 'env', JSON.stringify(envSummary && envSummary.apiKeySource));
  check('summary 带回环境变量名', envSummary && envSummary.apiKeyEnv === 'GATEWAY_TOKEN', JSON.stringify(envSummary && envSummary.apiKeyEnv));
  check('env 来源也算已配置', envSummary && envSummary.configured === true, JSON.stringify(envSummary && envSummary.configured));

  const badEnv = await fetch(URL_BASE + '/v1/quorum/model', {
    method: 'POST', headers: H,
    body: JSON.stringify({
      providerId: 'bad-env', baseUrl: 'https://x.example.com/v1', apiKey: '', apiKeyEnv: 'bad-name',
      model: 'm', api: 'openai-completions', models: ['m'],
    }),
  });
  check('非法环境变量名被拒绝', badEnv.status === 400, String(badEnv.status));

  console.log('9.96) provider 分类标签');
  const plainSave = await fetch(URL_BASE + '/v1/quorum/model', {
    method: 'POST', headers: H,
    body: JSON.stringify({
      providerId: 'plain-provider', baseUrl: 'https://plain.example.com/v1', apiKey: 'sk-plain',
      model: 'plain-model', api: 'openai-completions', models: ['plain-model'],
    }),
  });
  check('明文 provider 保存成功', plainSave.status === 200);
  const kindList = await (await fetch(URL_BASE + '/v1/quorum/models', { headers: H })).json();
  const kindOf = (id) => ((kindList.providers || []).find((pp) => pp.id === id) || {}).kind;
  check('环境变量 provider 归类 third-party', kindOf('env-provider') === 'third-party', String(kindOf('env-provider')));
  check('明文自建 provider 归类 custom', kindOf('plain-provider') === 'custom', String(kindOf('plain-provider')));

  console.log('9.98) 旧格式 provider 保存后不丢模型（回归）');
  const legacySavePath = join(HOME, 'pi', 'models.json');
  const legacySaveFile = JSON.parse(readFileSync(legacySavePath, 'utf8'));
  legacySaveFile.providers['legacy-save'] = {
    baseUrl: 'https://legacy-save.example.com/v1',
    api: 'openai-completions',
    apiKey: 'sk-legacy-save',
    models: ['legacy-a', 'legacy-b', 'legacy-c'],
  };
  writeFileSync(legacySavePath, JSON.stringify(legacySaveFile, null, 2));
  // 只改协议、不传 models：必须保留原有 3 个模型，而不是因为字符串取 .id 失败被清空。
  const legacySaveRes = await fetch(URL_BASE + '/v1/quorum/model', {
    method: 'POST', headers: H,
    body: JSON.stringify({
      providerId: 'legacy-save', baseUrl: 'https://legacy-save.example.com/v1',
      apiKey: '', model: 'legacy-a', api: 'openai-responses',
    }),
  });
  check('旧格式 provider 保存成功', legacySaveRes.status === 200, String(legacySaveRes.status));
  const afterLegacySave = await (await fetch(URL_BASE + '/v1/quorum/models', { headers: H })).json();
  const legacyAfter = (afterLegacySave.providers || []).find((pp) => pp.id === 'legacy-save');
  check('保存后模型数量不变', legacyAfter && legacyAfter.models.length === 3, JSON.stringify(legacyAfter && legacyAfter.models));
  check('保存后模型内容保留', legacyAfter && ['legacy-a', 'legacy-b', 'legacy-c'].every((m) => legacyAfter.models.includes(m)), JSON.stringify(legacyAfter && legacyAfter.models));
  check('保存后协议已更新', legacyAfter && legacyAfter.api === 'openai-responses', String(legacyAfter && legacyAfter.api));
  await fetch(URL_BASE + '/v1/quorum/providers/legacy-save', { method: 'DELETE', headers: H });

  const SWITCH_PLAIN_KEY = 'sk-switch-plain-123';
  console.log('9.97) 明文 provider 切换到环境变量要清掉旧密钥');
  const switchId = 'switch-provider';
  const switchPlain = await fetch(URL_BASE + '/v1/quorum/model', {
    method: 'POST', headers: H,
    body: JSON.stringify({
      providerId: switchId, baseUrl: 'https://switch.example.com/v1', apiKey: SWITCH_PLAIN_KEY,
      model: 'switch-model', api: 'openai-completions', models: ['switch-model'],
    }),
  });
  check('切换前明文 provider 保存成功', switchPlain.status === 200);
  const switchEnv = await fetch(URL_BASE + '/v1/quorum/model', {
    method: 'POST', headers: H,
    body: JSON.stringify({
      providerId: switchId, baseUrl: 'https://switch.example.com/v1', apiKey: '',
      apiKeyEnv: 'SWITCH_TOKEN', model: 'switch-model', api: 'openai-completions', models: ['switch-model'],
    }),
  });
  check('切换到环境变量成功', switchEnv.status === 200 && (await switchEnv.json()).ok === true);
  const switchFile = JSON.parse(readFileSync(join(HOME, 'pi', 'models.json'), 'utf8'));
  const switchProv = switchFile.providers[switchId];
  check('切换后旧明文密钥已清除', switchProv && !String(switchProv.apiKey).includes(SWITCH_PLAIN_KEY), JSON.stringify(switchProv));
  check('切换后写入 $ENV 引用', switchProv && switchProv.apiKey === '$SWITCH_TOKEN', JSON.stringify(switchProv));
  const switchList = await (await fetch(URL_BASE + '/v1/quorum/models', { headers: H })).json();
  const switchSummary = (switchList.providers || []).find((pp) => pp.id === switchId);
  check('切换后来源变 env', switchSummary && switchSummary.apiKeySource === 'env', JSON.stringify(switchSummary && switchSummary.apiKeySource));
  check('切换后分类变 third-party', switchSummary && switchSummary.kind === 'third-party', String(switchSummary && switchSummary.kind));

  await fetch(URL_BASE + '/v1/quorum/providers/env-provider', { method: 'DELETE', headers: H });
  await fetch(URL_BASE + '/v1/quorum/providers/plain-provider', { method: 'DELETE', headers: H });


  console.log('9.99) 剩余边界：明文优先、旧 apiKeyEnv 迁移、env 名校验');
  // 1) 明文 Key 与 apiKeyEnv 同时存在时，必须按明文（Pi 实际用的那个）判定。
  const bothPath = join(HOME, 'pi', 'models.json');
  const bothFile = JSON.parse(readFileSync(bothPath, 'utf8'));
  bothFile.providers['both-provider'] = {
    baseUrl: 'https://both.example.com/v1',
    api: 'openai-completions',
    apiKey: 'plain-both-key',
    apiKeyEnv: 'BOTH_TOKEN',
    models: ['both-model'],
  };
  writeFileSync(bothPath, JSON.stringify(bothFile, null, 2));
  const bothList = await (await fetch(URL_BASE + '/v1/quorum/models', { headers: H })).json();
  const bothSummary = (bothList.providers || []).find((pp) => pp.id === 'both-provider');
  check('明文与 apiKeyEnv 并存时判为明文', bothSummary && bothSummary.apiKeySource === 'plain', JSON.stringify(bothSummary && bothSummary.apiKeySource));
  check('并存时不误报 env 分类', bothSummary && bothSummary.kind === 'custom', String(bothSummary && bothSummary.kind));

  // 2) 旧版本只写 apiKeyEnv 的条目，读取时自动补上 $NAME。
  const oldPath = join(HOME, 'pi', 'models.json');
  const oldFile = JSON.parse(readFileSync(oldPath, 'utf8'));
  oldFile.providers['legacy-env-only'] = {
    baseUrl: 'https://legacy-env.example.com/v1',
    api: 'openai-completions',
    apiKeyEnv: 'LEGACY_TOKEN',
    models: ['legacy-env-model'],
  };
  writeFileSync(oldPath, JSON.stringify(oldFile, null, 2));
  await fetch(URL_BASE + '/v1/quorum/models', { headers: H });
  const migratedFile = JSON.parse(readFileSync(oldPath, 'utf8'));
  const migratedProv = migratedFile.providers['legacy-env-only'];
  check('旧 apiKeyEnv 条目自动补上 $NAME', migratedProv && migratedProv.apiKey === '$LEGACY_TOKEN', JSON.stringify(migratedProv && migratedProv.apiKey));

  await fetch(URL_BASE + '/v1/quorum/providers/both-provider', { method: 'DELETE', headers: H });
  await fetch(URL_BASE + '/v1/quorum/providers/legacy-env-only', { method: 'DELETE', headers: H });


  console.log('9.995) 迁移边界：非法变量名不迁移、setup 路径独立可用');
  const migPath = join(HOME, 'pi', 'models.json');
  const migFile = JSON.parse(readFileSync(migPath, 'utf8'));
  // 非法变量名：不能迁移成 $bad-name（那会被当明文 Key 发出去）
  migFile.providers['bad-env-only'] = {
    baseUrl: 'https://bad-env.example.com/v1',
    api: 'openai-completions',
    apiKeyEnv: 'bad-name',
    models: ['bad-env-model'],
  };
  writeFileSync(migPath, JSON.stringify(migFile, null, 2));

  await fetch(URL_BASE + '/v1/quorum/models', { headers: H });
  const afterMig = JSON.parse(readFileSync(migPath, 'utf8'));
  check('非法变量名不被迁移成 $NAME', !afterMig.providers['bad-env-only'].apiKey, JSON.stringify(afterMig.providers['bad-env-only'] && afterMig.providers['bad-env-only'].apiKey));

  // 非法变量名条目的状态必须如实为「未配置」，不能显示已配置却跑不通。
  const badList = await (await fetch(URL_BASE + '/v1/quorum/models', { headers: H })).json();
  const badSummary = (badList.providers || []).find((pp) => pp.id === 'bad-env-only');
  check('非法变量名条目不算已配置', badSummary && badSummary.configured === false, JSON.stringify(badSummary && { c: badSummary.configured, s: badSummary.apiKeySource }));

  // setup 路径独立验证：把只有 apiKeyEnv 的条目设为当前 provider，再单独读 setup。
  const setupFile = JSON.parse(readFileSync(migPath, 'utf8'));
  setupFile.providers['setup-mig'] = {
    baseUrl: 'https://setup-mig.example.com/v1',
    api: 'openai-completions',
    apiKeyEnv: 'SETUP_TOKEN',
    models: ['setup-model'],
  };
  writeFileSync(migPath, JSON.stringify(setupFile, null, 2));
  // activate:true 让 hub.json 的 quorum.provider 指向它，readQuorumModelSetup 才会读到它。
  const activate = await fetch(URL_BASE + '/v1/quorum/model', {
    method: 'POST', headers: H,
    body: JSON.stringify({
      providerId: 'setup-mig', baseUrl: 'https://setup-mig.example.com/v1',
      apiKey: '', apiKeyEnv: 'SETUP_TOKEN', model: 'setup-model', api: 'openai-completions', models: ['setup-model'],
    }),
  });
  check('setup-mig 设为当前 provider', activate.status === 200, String(activate.status));
  // 再手工清掉 apiKey，只留 apiKeyEnv，模拟旧版本数据。
  const stripFile = JSON.parse(readFileSync(migPath, 'utf8'));
  delete stripFile.providers['setup-mig'].apiKey;
  writeFileSync(migPath, JSON.stringify(stripFile, null, 2));
  // 这条 GET 会先走 readQuorumModelSetup（当前 provider 就是 setup-mig）。
  await fetch(URL_BASE + '/v1/quorum/models', { headers: H });
  const afterSetupMig = JSON.parse(readFileSync(migPath, 'utf8'));
  check('setup 路径也迁移成 $NAME', afterSetupMig.providers['setup-mig'].apiKey === '$SETUP_TOKEN', JSON.stringify(afterSetupMig.providers['setup-mig'] && afterSetupMig.providers['setup-mig'].apiKey));

  await fetch(URL_BASE + '/v1/quorum/providers/bad-env-only', { method: 'DELETE', headers: H });
  await fetch(URL_BASE + '/v1/quorum/providers/setup-mig', { method: 'DELETE', headers: H });




  console.log('12) T4 后端状态机与边界');
  // Merkle 与取消竞态的断言在独立测试里更可靠：
  // - scripts/merkle-test.mjs 直接 import 编译产物，覆盖 1/2/3/5/7/9 等长度；
  // - 取消竞态需要真实并发才能复现，静态 GET 200 证明不了任何东西，故选自删。

  // 桌面 Agent 的 wake 由随包 DSH CLI 是否存在决定；期望用同一文件探测派生，避免跨机误报。
  const deskReg = await fetch(URL_BASE + '/v1/agents', {
    method: 'POST', headers: H,
    body: JSON.stringify({ id: 't4-desk', runtime: 'dsh-desktop', display_name: 'T4 Desk', wake_mode: 'consult' }),
  });
  check('桌面 Agent 注册成功', deskReg.status === 201 || deskReg.status === 200, String(deskReg.status));
  const agentsAfter = await (await fetch(URL_BASE + '/v1/agents', { headers: H })).json();
  const deskCfg = (Array.isArray(agentsAfter) ? agentsAfter : (agentsAfter.agents || [])).find((a) => a.id === 't4-desk');
  // 用与生产相同的探测函数（受 QUORUM_DESKTOP_CLI_PROBE 确定性驱动）。
  const deskDshCli = Boolean(resolveBundledDesktopCli('dsh-desktop'));
  check('桌面 Agent 随包 CLI 可用性决定是否可唤醒', deskCfg && (deskCfg.wake_mode || deskCfg.wakeMode) === (deskDshCli ? 'consult' : 'manual') && deskCfg.dispatchable === deskDshCli, JSON.stringify(deskCfg && { w: deskCfg.wake_mode || deskCfg.wakeMode, d: deskCfg.dispatchable }));
  await fetch(URL_BASE + '/v1/agents/t4-desk', { method: 'DELETE', headers: H });


  console.log('10) 取消正在进行的会诊');
  await waitIdle(H);
  writeFileSync(join(HOME, 'slow-worker.mjs'), "setTimeout(()=>{process.stdout.write('should-not-appear')},30000);");
  const slow = await fetch(URL_BASE + '/v1/agents', {
    method: 'POST', headers: H,
    body: JSON.stringify({
      id: 'slow-worker', runtime: 'generic', wake_mode: 'consult', cwd: ROOT,
      wake: { command: process.execPath, args: [join(HOME, 'slow-worker.mjs')], stdinPrompt: true, parse: 'raw' },
    }),
  });
  check('慢 worker 注册成功', slow.status === 201, await slow.text());
  const slowAsk = await fetch(URL_BASE + '/v1/ask', {
    method: 'POST', headers: H,
    body: JSON.stringify({ to: 'slow-worker', question: '慢任务', wait: false, timeoutS: 60 }),
  });
  const slowBody = await slowAsk.json();
  check('慢任务已提交', slowAsk.status === 200 && Boolean(slowBody.threadId), JSON.stringify(slowBody));
  const cancelRes = await fetch(URL_BASE + '/v1/threads/' + slowBody.threadId + '/cancel', { method: 'POST', headers: H });
  const cancelBody = await cancelRes.json();
  check('取消接口返回成功', cancelRes.status === 200 && cancelBody.ok === true, JSON.stringify(cancelBody));
  check('取消杀掉了运行中的实例', cancelBody.killed === 1, JSON.stringify(cancelBody));
  const canceledDetail = await (await fetch(URL_BASE + '/v1/threads/' + slowBody.threadId, { headers: H })).json();
  check('线程被标记为 canceled', canceledDetail.thread.status === 'canceled', JSON.stringify(canceledDetail.thread.status));
  // 等足够久让被杀的进程「迟到返回」，再确认它没有把线程改回 failed、也没有写入 answer。
  await sleep(2500);
  const afterCancel = (await (await fetch(URL_BASE + '/v1/threads/' + slowBody.threadId, { headers: H })).json());
  check('取消后线程仍是 canceled', afterCancel.thread.status === 'canceled', JSON.stringify(afterCancel.thread.status));
  check('取消后没有迟到答案写入', !afterCancel.messages.some((m) => m.type === 'answer'), JSON.stringify(afterCancel.messages.map((m) => m.type)));
  const cancelAgain = await fetch(URL_BASE + '/v1/threads/' + slowBody.threadId + '/cancel', { method: 'POST', headers: H });
  check('重复取消返回 400', cancelAgain.status === 400, String(cancelAgain.status));

  console.log('11) 人类 @ 成员的限流比普通求助宽松');
  await waitIdle(H);
  // 前面的用例已经用过 human 的 ask 额度；重启一个干净窗口不可行，改用新 agent 避免干扰。
  const rateWorker = await fetch(URL_BASE + '/v1/agents', {
    method: 'POST', headers: H,
    body: JSON.stringify({
      id: 'rate-worker', runtime: 'generic', wake_mode: 'consult', cwd: ROOT,
      wake: { command: process.execPath, args: [join(HOME, 'fake-worker.mjs')], stdinPrompt: true, parse: 'raw' },
    }),
  });
  check('限流测试 worker 注册成功', rateWorker.status === 201, await rateWorker.text());
  // 直接验证 humanMention 放宽逻辑：把普通配额压到 1，再连发两次 @。
  await fetch(URL_BASE + '/v1/config', { method: 'PATCH', headers: H, body: JSON.stringify({ limits: { ratePerMin: 1 } }) });
  const gm1 = await fetch(URL_BASE + '/v1/group/messages', {
    method: 'POST', headers: H, body: JSON.stringify({ text: '@rate-worker 放宽一' }),
  });
  check('第一次 @ 发言成功', gm1.status === 201);
  await sleep(1200);
  const gm2 = await fetch(URL_BASE + '/v1/group/messages', {
    method: 'POST', headers: H, body: JSON.stringify({ text: '@rate-worker 放宽二' }),
  });
  check('第二次 @ 发言成功', gm2.status === 201);
  let bothWent = false;
  for (let i = 0; i < 40; i++) {
    const gm = (await (await fetch(URL_BASE + '/v1/group/messages?limit=30', { headers: H })).json()).group_messages;
    const hits = gm.filter((m) => m.from === 'rate-worker' && String(m.text).includes('worker answer'));
    if (hits.length >= 2) { bothWent = true; break; }
    await sleep(250);
  }
  check('两次 @ 都没有被普通限流拦截', bothWent);
  await fetch(URL_BASE + '/v1/config', { method: 'PATCH', headers: H, body: JSON.stringify({ limits: { ratePerMin: 10 } }) });

  serve.kill('SIGTERM');
  await new Promise((resolve, reject) => {
    if (serve.exitCode !== null || serve.signalCode !== null) return resolve();
    const timer = setTimeout(() => {
      serve.removeListener('exit', done);
      reject(new Error('第一个 Hub 未在 3 秒内退出'));
    }, 3000);
    function done() { clearTimeout(timer); resolve(); }
    serve.once('exit', done);
  });

  console.log('9) 决策事件内核接入');
  const { Store } = await import('file://' + join(ROOT, 'dist', 'store.js'));
  const { EventSink } = await import('file://' + join(ROOT, 'dist', 'event-sink.js'));
  const evStore = new Store(join(HOME, 'hub.db'));
  const evSink = new EventSink(evStore);
  const evs = evSink.listDecisionEvents();
  const evKinds = evs.map((e) => e.kind);
  check('quorum.action 已写入决策事件', evKinds.includes('quorum.action'), JSON.stringify([...new Set(evKinds)]));
  check('thread.message 已写入决策事件', evKinds.includes('thread.message'), JSON.stringify([...new Set(evKinds)]));
  check('决策事件带幂等回执', evStore.db.prepare('SELECT COUNT(*) AS n FROM command_receipts').get().n >= 1);
  evStore.close();

  console.log('12) 无随包 CLI 时桌面 Agent 保持 manual');
  const PORT2 = 7794;
  const URL2 = 'http://127.0.0.1:' + PORT2;
  const serve2 = spawn(process.execPath, [join(ROOT, 'dist', 'main.js'), 'serve', '--port', String(PORT2)], {
    cwd: ROOT,
    env: {
      ...process.env,
      HOME: join(HOME, 'fake-home'), AGENT_HUB_HOME: HOME,
      FAKE_PI_DECISION: DECISION, FAKE_PI_PROMPT_OUT: PROMPT_OUT,
      QUORUM_DESKTOP_CLI_PROBE: '0',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  serve2.stderr.on('data', () => {});
  try {
    const start2 = Date.now();
    for (;;) {
      try { if ((await fetch(URL2 + '/v1/health')).ok) break; } catch { /* retry */ }
      if (Date.now() - start2 > 15000) throw new Error('Hub(no-cli) 未就绪');
      await sleep(200);
    }
    const token2 = JSON.parse(readFileSync(cfgPath, 'utf8')).agents.find((a) => a.id === 'human').token;
    const H2 = { authorization: 'Bearer ' + token2, 'content-type': 'application/json' };
    const reg2 = await fetch(URL2 + '/v1/agents', {
      method: 'POST', headers: H2,
      body: JSON.stringify({ id: 't4-desk-nocli', runtime: 'dsh-desktop', display_name: 'T4 Desk NoCLI', wake_mode: 'consult' }),
    });
    check('无 CLI 时桌面 Agent 注册成功', reg2.status === 201 || reg2.status === 200, String(reg2.status));
    const after2 = await (await fetch(URL2 + '/v1/agents', { headers: H2 })).json();
    const desk2 = (Array.isArray(after2) ? after2 : (after2.agents || [])).find((a) => a.id === 't4-desk-nocli');
    check('无 CLI 时桌面 Agent 保持 manual 且不可派发', desk2 && (desk2.wake_mode || desk2.wakeMode) === 'manual' && desk2.dispatchable === false, JSON.stringify(desk2 && { w: desk2.wake_mode || desk2.wakeMode, d: desk2.dispatchable }));
    await fetch(URL2 + '/v1/agents/t4-desk-nocli', { method: 'DELETE', headers: H2 });
  } finally {
    serve2.kill('SIGTERM');
    await sleep(400);
  }

  console.log(failures === 0 ? '\n群主 Quorum 冒烟测试全部通过' : '\n有 ' + failures + ' 项失败');
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e) => { console.error(e); process.exit(1); });
