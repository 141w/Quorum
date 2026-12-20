#!/usr/bin/env node
/**
 * PortableContextHandoff 冒烟：预算内确定性提取、原文保留、引用链接。
 * 运行：node scripts/handoff-smoke.mjs
 */
import { spawn } from 'node:child_process';
import { mkdirSync, rmSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url)).replace(/\/$/, '');
const HOME = join(ROOT, '.handoff-smoke-home');
const PORT = 7798;
const URL_BASE = 'http://127.0.0.1:' + PORT;

let failures = 0;
function check(name, cond, extra) {
  console.log((cond ? '  PASS ' : '  FAIL ') + name);
  if (!cond) { failures++; if (extra !== undefined) console.log('        -> ' + JSON.stringify(extra).slice(0, 300)); }
}

async function main() {
  rmSync(HOME, { recursive: true, force: true });
  mkdirSync(HOME, { recursive: true });

  // 直接用存储层造一条 20 条消息的长线程（跳数上限不挡路）
  const { Store } = await import(join(ROOT, 'dist', 'store.js'));
  const store = new Store(join(HOME, 'hub.db'));
  const threadId = 'thr_handoff01';
  const now = new Date('2026-11-22T08:00:00Z');
  store.insertThread({
    id: threadId, fromAgent: 'claude-main', toAgent: 'deepseek', title: '会诊：异步轮询断联防御',
    status: 'completed', hop: 10, tokensUsed: 12345, resolution: '', createdAt: now.toISOString(), updatedAt: now.toISOString(),
  });
  for (let i = 0; i < 10; i++) {
    const ts = new Date(now.getTime() + i * 60000).toISOString();
    store.insertMessage({
      id: 'msg_q' + i, threadId, from: 'claude-main', to: ['deepseek'], type: 'question',
      text: '第 ' + i + ' 轮问题：' + '背景'.repeat(300) + ' 相关文件 src/poll/client.ts 与 src/hub/waker.ts',
      context: i === 0 ? { task_summary: '修断联', question_focus: '重连策略', files: ['src/poll/client.ts'], tried: [], constraints: [] } : null,
      hop: i + 1, status: 'answered', createdAt: ts,
    });
    store.insertMessage({
      id: 'msg_a' + i, threadId, from: 'deepseek', to: ['claude-main'], type: 'answer',
      text: '第 ' + i + ' 轮答复：' + '结论'.repeat(300) + '\nexit code 1 失败过一次\nPASS 3 个用例\n详见 src/poll/client.ts:142',
      context: null, hop: i + 1, status: 'answered', createdAt: new Date(now.getTime() + i * 60000 + 30000).toISOString(),
    });
  }
  store.close();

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

  console.log('1) 默认预算（16000 token）');
  const h1 = await (await fetch(URL_BASE + '/v1/threads/' + threadId + '/handoff', { method: 'POST', headers: H })).json();
  check('threadRef 形如 <quorum-thread://thr_xxx>', h1.threadRef === '<quorum-thread://' + threadId + '>', h1.threadRef);
  check('token 估算不超 16000 预算', h1.tokensEstimated <= 16000, h1.tokensEstimated);
  check('原始需求取自首条 question', typeof h1.requirement === 'string' && h1.requirement.startsWith('第 0 轮问题'), h1.requirement?.slice(0, 40));
  check('问答对最多 10 对且每条截断', Array.isArray(h1.exchanges) && h1.exchanges.length <= 10 && h1.exchanges.every((e) => e.q.length <= 420 && e.a.length <= 620), h1.exchanges?.length);
  check('关键结果行不超过 240 字符', Array.isArray(h1.keyResults) && h1.keyResults.every((l) => l.length <= 245), h1.keyResults?.[0]?.length);
  check('关键结果抓到了 exit code / PASS 行', h1.keyResults.some((l) => l.includes('exit code')) && h1.keyResults.some((l) => l.includes('PASS')), h1.keyResults?.slice(0, 3));
  check('文件清单含上下文包与正文路径', h1.files.includes('src/poll/client.ts') && h1.files.includes('src/hub/waker.ts'), h1.files);

  console.log('2) 小预算压限');
  const h2 = await (await fetch(URL_BASE + '/v1/threads/' + threadId + '/handoff?budget=200', { method: 'POST', headers: H })).json();
  check('budget=200 时最终 token 估算不超预算', h2.tokensEstimated <= 200, h2.tokensEstimated);
  check('小预算的 token 估算显著小于默认', h2.tokensEstimated < h1.tokensEstimated, [h2.tokensEstimated, h1.tokensEstimated]);

  console.log('3) 原文仍可按游标取回');
  const detail = await (await fetch(URL_BASE + '/v1/threads/' + threadId, { headers: H })).json();
  check('20 条消息一条不少', detail.messages.length === 20, detail.messages.length);
  check('被省略的长文仍在原文里（651 字符原文）', detail.messages[0].text.length > 600, detail.messages[0].text.length);

  serve.kill('SIGTERM');
  console.log(failures === 0 ? '\nhandoff-smoke: 全部通过' : '\nhandoff-smoke: ' + failures + ' 项失败');
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err) => { console.error(err); process.exit(1); });
