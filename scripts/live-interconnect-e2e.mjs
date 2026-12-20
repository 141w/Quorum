#!/usr/bin/env node
/**
 * 真实异构 Agent 端到端联调（opt-in，不在 npm run smoke/verify 里）。
 *
 * 为什么单独跑：真实链路要调用本机已装的 CLI Agent 与真实模型，受额度与网络影响，
 * 不能进无模型回归。无模型回归请用 mcp-http-smoke / delegate-smoke / thread-send-smoke。
 *
 * 用法：
 *   node scripts/live-interconnect-e2e.mjs --dry-run   仅验证管道（起 Hub / 签发 / 能力表 / 探测），不调模型
 *   node scripts/live-interconnect-e2e.mjs             真实链路（需要本机已装 claude / pi / opencode 且可用模型）
 *   node scripts/live-interconnect-e2e.mjs --keep      失败时保留临时目录便于排查
 */
import { spawn } from 'node:child_process';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url)).replace(/\/$/, '');
const PORT_ENV = process.env.E2E_LIVE_PORT;
let PORT = 0;
let URL_BASE = '';
const DRY_RUN = process.argv.includes('--dry-run');
const KEEP = process.argv.includes('--keep');
const TURN_TIMEOUT_MS = Number(process.env.E2E_LIVE_TIMEOUT_MS ?? 240000);

let failures = 0;
let checks = 0;
/** 真实回合未跑通时置位：退出码 2（INCONCLUSIVE），区别于 0 通过 / 1 失败。 */
let inconclusive = false;
function check(name, cond, extra) {
  checks++;
  console.log((cond ? '  PASS ' : '  FAIL ') + name);
  if (!cond) {
    failures++;
    if (extra !== undefined) console.log('        -> ' + String(typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 400));
  }
}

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
  await Promise.race([exited, new Promise((r) => setTimeout(r, 3000))]);
  signalChild(child, 'SIGKILL');
  await Promise.race([exited, new Promise((r) => setTimeout(r, 1000))]);
}

function withTimeout(promise, ms, label) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(label + ' 超时（' + ms + 'ms）')), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/** 起一个隔离 Hub；返回 { proc, home, token, stop() }。 */
async function startHub(home) {
  mkdirSync(home, { recursive: true });
  const proc = spawn(process.execPath, [join(ROOT, 'dist', 'main.js'), 'serve', '--port', String(PORT)], {
    cwd: ROOT,
    env: { ...process.env, HOME: join(home, 'fake-home'), AGENT_HUB_HOME: home },
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: process.platform !== 'win32',
  });
  let logs = '';
  proc.stdout.on('data', (b) => { logs = (logs + String(b)).slice(-4000); });
  proc.stderr.on('data', (b) => { logs = (logs + String(b)).slice(-4000); });
  proc.on('error', (err) => { logs += String(err); });

  const stop = () => stopChild(proc);

  const t0 = Date.now();
  // 必须同时看到本子进程的启动标识和健康响应，不能把占用同一端口的外部 Hub 当成本次实例。
  try {
    for (;;) {
      if (proc.exitCode !== null || proc.signalCode !== null) throw new Error('Hub 提前退出：' + logs);
      try {
        const res = await fetch(URL_BASE + '/v1/health', { signal: AbortSignal.timeout(500) });
        const json = await res.json();
        if (res.ok && json.ok === true && json.agents === 1 && logs.includes('home=' + home)) break;
      } catch { /* 还没起来 */ }
      if (Date.now() - t0 > 20000) throw new Error('Hub 未就绪（20s）：' + logs);
      await new Promise((r) => setTimeout(r, 100));
    }

    const hubJsonPath = join(home, 'hub.json');
    if (!existsSync(hubJsonPath)) throw new Error('hub.json 未生成');
    const hubJson = JSON.parse(readFileSync(hubJsonPath, 'utf8'));
    const human = (hubJson.agents ?? []).find((a) => a.id === 'human');
    if (!human?.token) throw new Error('hub.json 里没有 human token');
    return { proc, home, token: human.token, stop, logs: () => logs };
  } catch (err) {
    await stop();
    throw err;
  }
}

function makeRpc(token) {
  return async (method, params) => {
    const body = { jsonrpc: '2.0', id: Math.floor(Math.random() * 1e6), method, ...(params === undefined ? {} : { params }) };
    const res = await fetch(URL_BASE + '/mcp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TURN_TIMEOUT_MS + 5000),
    });
    let json = null;
    try { json = await res.json(); } catch { /* 202 空体 */ }
    return { status: res.status, json };
  };
}

function isToolSuccess(rpcResult) {
  return rpcResult?.status === 200 && !rpcResult.json?.error && rpcResult.json?.result?.isError !== true;
}

/** MCP tools/call 的 content[0].text 通常是 JSON 字符串。 */
function parseToolPayload(rpcResult) {
  const text = rpcResult?.json?.result?.content?.[0]?.text;
  if (typeof text !== 'string') return null;
  try { return JSON.parse(text); } catch { return { raw: text }; }
}

async function readAllPages(rpc, threadId, limit = 2) {
  const messages = [];
  const seenCursors = new Set();
  let cursor = null;
  let thread = null;
  let pages = 0;
  do {
    const res = await withTimeout(rpc('tools/call', { name: 'thread_read', arguments: { thread_id: threadId, limit, ...(cursor ? { cursor } : {}) } }), 10000, 'thread_read');
    if (!isToolSuccess(res)) throw new Error('thread_read MCP 失败: ' + JSON.stringify(res.json));
    const page = parseToolPayload(res);
    if (!page || !Array.isArray(page.messages) || page.thread?.id !== threadId) throw new Error('thread_read 返回形状无效');
    thread = page.thread;
    messages.push(...page.messages);
    pages++;
    if (!page.nextCursor) break;
    if (seenCursors.has(page.nextCursor)) throw new Error('thread_read 游标未前进');
    seenCursors.add(page.nextCursor);
    cursor = page.nextCursor;
    if (pages > 100) throw new Error('thread_read 分页过多');
  } while (cursor);
  return { thread, messages, pages };
}

async function main() {
  if (PORT_ENV) {
    PORT = Number(PORT_ENV);
    if (!Number.isInteger(PORT) || PORT <= 0 || PORT > 65535) throw new Error('E2E_LIVE_PORT 必须是 1–65535');
  } else {
    PORT = await freePort();
  }
  URL_BASE = 'http://127.0.0.1:' + PORT;
  if (!Number.isInteger(TURN_TIMEOUT_MS) || TURN_TIMEOUT_MS <= 0) throw new Error('E2E_LIVE_TIMEOUT_MS 必须是正整数毫秒');
  const t00 = Date.now();
  const home = mkdtempSync(join(tmpdir(), 'quorum-live-e2e-'));
  const workRoot = join(home, 'work');
  mkdirSync(workRoot, { recursive: true });
  let hub = null;
  const timings = [];
  const step = async (label, fn) => {
    const t = Date.now();
    const out = await fn();
    const ms = Date.now() - t;
    timings.push({ step: label, ms });
    console.log('  [step] ' + label + ' · ' + ms + 'ms');
    return out;
  };

  console.log(DRY_RUN ? '== LIVE E2E（dry-run：只验管道）==' : '== LIVE E2E（真实模型链路）==');
  console.log('home: ' + home);

  try {
    hub = await step('起隔离 Hub', () => startHub(home));
    const token = hub.token;
    const rpc = makeRpc(token);

    await step('initialize', async () => {
      const init = await rpc('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'live-e2e', version: '1' } });
      check('POST /mcp initialize 200', init.status === 200, init.status);
      await rpc('notifications/initialized', {});
    });

    await step('tools/list 全量', async () => {
      const list = await rpc('tools/list', {});
      const names = (list.json?.result?.tools ?? []).map((t) => t.name);
      check('工具目录 19 个', names.length === 19, names.length);
      for (const need of ['orchestrator_capabilities', 'delegate_task', 'thread_send', 'thread_read', 'handoff_create']) {
        check('目录含 ' + need, names.includes(need));
      }
    });

    await step('orchestrator_capabilities 真实能力表', async () => {
      const caps = await rpc('tools/call', { name: 'orchestrator_capabilities', arguments: {} });
      const obj = parseToolPayload(caps);
      check('能力表可解析', !!obj && Array.isArray(obj.agents), obj);
      check('能力表含 human', Array.isArray(obj?.agents) && obj.agents.some((a) => a.id === 'human'));
      check('能力表带 limits', !!obj?.limits, obj?.limits);
    });

    const hosts = await step('/v1/hosts 本机探测', async () => {
      const res = await fetch(URL_BASE + '/v1/hosts', { headers: { Authorization: 'Bearer ' + token } });
      const json = await res.json();
      check('/v1/hosts 200', res.ok, res.status);
      return json;
    });

    const installed = (hosts?.agents ?? []).filter((a) => a.installed).map((a) => a.id);
    console.log('  本机已装 CLI：' + (installed.length ? installed.join(', ') : '（无）'));
    // dry-run 只验管道：没装 CLI 也应通过（干净的 CI 机器就是这种情况），这里只提示。
    // 非 dry-run 才把它当硬条件——但只计一次失败，避免下面再 failures++ 重复计数。
    if (DRY_RUN) {
      if (!installed.length) console.log('  NOTE 未探测到已装 CLI；dry-run 不要求，真实链路需要先安装。');
    } else {
      check('至少探测到一个已装 Agent CLI', installed.length > 0, installed);
    }

    if (DRY_RUN) {
      await step('会话令牌签发（dry-run）', async () => {
        const res = await fetch(URL_BASE + '/v1/sessions', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
          body: JSON.stringify({ capabilities: ['read', 'orchestrate'] }),
        });
        const json = await res.json();
        check('POST /v1/sessions 200', res.ok, res.status);
        check('返回 token 与 capabilities', typeof json?.token === 'string' && Array.isArray(json?.capabilities), Object.keys(json ?? {}));
      });
      console.log('\n  dry-run 结束：管道可跑通。去掉 --dry-run 并确保已装 CLI 有可用模型，即可跑真实链路。');
    } else {
      if (installed.length === 0) {
        // 失败已在上面 check() 计过一次，这里只给结论，不再重复计数。
        console.error('\n  没有可用 Agent CLI，无法跑真实链路。先安装 claude / pi / opencode 之一，或加 --dry-run 只验管道。');
      } else {
        const ran = await runRealPath({ home, workRoot, token, rpc, installed, step });
        // 真实路径只有第一个回合真的产出内容，后续断言才有意义；
        // 首个回合没跑通（多半是 CLI 未登录/无额度）时，只报一条原因，不散落成一堆 FAIL。
        if (!ran.turnOk) {
          console.log('\n  [结论] INCONCLUSIVE：真实委派回合未成功——通常是本机 CLI 未登录或无可用模型额度。');
          console.log('         管道部分（Hub / 令牌 / 能力表 / 探测）已全部通过；这不是成功，也不是代码缺陷。');
          inconclusive = true;
        }
      }
    }
  } finally {
    if (hub) await hub.stop();
    const total = Date.now() - t00;
    console.log('\n== 耗时 ==');
    for (const t of timings) console.log('  ' + t.step.padEnd(34) + t.ms + 'ms');
    console.log('  总计'.padEnd(34) + total + 'ms');
    console.log('\n结果：' + checks + ' 项断言，' + failures + ' 项失败');
    if (KEEP) console.log('保留临时目录：' + home);
    else rmSync(home, { recursive: true, force: true });
  }

  if (failures === 0 && inconclusive) {
    console.log('\nlive-interconnect-e2e: INCONCLUSIVE（管道通过，真实回合未验证）');
    process.exit(2);
  }
  console.log(failures === 0 ? '\nlive-interconnect-e2e: 全部通过' : '\nlive-interconnect-e2e: ' + failures + ' 项失败');
  process.exit(failures === 0 ? 0 : 1);
}

/** 真实链路：注册目标 Agent → worktree 隔离委派 → 多轮追问 → 分页读 → 交接包。 */
async function runRealPath({ home, workRoot, token, rpc, installed, step }) {
  const targetCli = installed.includes('claude') ? 'claude' : installed.includes('opencode') ? 'opencode' : installed[0];

  // 临时 git 仓库：用来验证 worktree 隔离与主工作区干净
  const repo = join(workRoot, 'repo');
  mkdirSync(repo, { recursive: true });
  const git = (...args) => execFileSync('git', args, { cwd: repo, encoding: 'utf8' });
  git('init', '-q');
  git('config', 'user.email', 'e2e@example.invalid');
  git('config', 'user.name', 'e2e');
  writeFileSync(join(repo, 'README.md'), 'live e2e temp repo\n');
  // worktree 会把 .agent-hub/ 留在主仓库里；不忽略它，「主工作区干净」断言永远不可能通过。
  writeFileSync(join(repo, '.gitignore'), '.agent-hub/\n');
  git('add', '.');
  git('commit', '-q', '-m', 'init');

  const agentSpec = {
    id: 'e2e-' + targetCli,
    runtime: targetCli,
    wake_mode: 'consult',
    cwd: repo,
    // 隔离 HOME 只给 Hub 子进程用（防止 F26 把 MCP 写进真实 ~/.claude.json）；
    // 真实 CLI 必须从真实 HOME 读登录凭据，否则真实回合必然 INCONCLUSIVE。
    wake: { ...wakeFor(targetCli), env: { HOME: process.env.HOME ?? '/tmp' } },
  };

  await step('注册目标 Agent（' + targetCli + '）', async () => {
    const res = await fetch(URL_BASE + '/v1/agents', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      body: JSON.stringify(agentSpec),
    });
    check('注册 Agent 201', res.status === 201, await res.clone().text().catch(() => res.status));
  });

  const marker = 'QUORUM_E2E_' + Date.now().toString(36);
  let childThreadId = null;
  let turnOk = false;

  await step('delegate_task（worktree 隔离 + wait）', async () => {
    const res = await withTimeout(
      rpc('tools/call', {
        name: 'delegate_task',
        arguments: {
          to: agentSpec.id,
          role: 'implementation',
          isolation: 'worktree',
          mode: 'wait',
          task: '在当前目录创建 hello.txt，内容只有一行：' + marker,
          clientRequestId: 'live-e2e-1',
        },
      }),
      TURN_TIMEOUT_MS,
      'delegate_task',
    );
    const obj = parseToolPayload(res);
    const callOk = isToolSuccess(res);
    childThreadId = obj?.childThreadId ?? obj?.threadId ?? null;
    check('delegate_task MCP 成功', callOk, res.json);
    check('委派终态 completed', obj?.status === 'completed' && typeof obj?.taskId === 'string', obj);
    check('返回 childThreadId', typeof childThreadId === 'string' && childThreadId.length > 0, obj);

    // 隔离 worktree 建在 <agent.cwd>/.agent-hub/worktrees/<taskId>（见 src/worktree.ts）。
    const wtRoot = join(repo, '.agent-hub', 'worktrees');
    let found = [];
    if (existsSync(wtRoot)) {
      for (const d of readdirSync(wtRoot)) {
        const f = join(wtRoot, d, 'hello.txt');
        if (existsSync(f)) found.push({ path: f, text: readFileSync(f, 'utf8') });
      }
    }
    check('隔离 worktree 内生成 hello.txt', found.length > 0, { wtRoot, entries: existsSync(wtRoot) ? readdirSync(wtRoot) : null });
    if (found.length) check('hello.txt 含约定校验串', found[0].text.includes(marker), found[0].text.slice(0, 200));

    // 主工作区保持干净
    const status = git('status', '--porcelain');
    check('主工作区 git status 干净', status.trim() === '', status);
    turnOk = callOk && obj?.status === 'completed' && found[0]?.text.includes(marker) === true && status.trim() === '';
  });

  if (!turnOk) return { turnOk: false };

  if (childThreadId) {
    await step('thread_send 多轮续接（分页 + 终态）', async () => {
      const followUp = '请在 hello.txt 追加一行：CONFIRMED';
      const baseline = await readAllPages(rpc, childThreadId, 200);
      const baselineIds = new Set(baseline.messages.map((m) => m.id));
      const res = await withTimeout(
        rpc('tools/call', {
          name: 'thread_send',
          arguments: { thread_id: childThreadId, message: followUp, sendMode: 'auto' },
        }),
        TURN_TIMEOUT_MS,
        'thread_send',
      );
      const obj = parseToolPayload(res);
      check('thread_send MCP 成功', isToolSuccess(res) && ['sending', 'queued', 'steered', 'restarted'].includes(obj?.status), obj ?? res.json);

      let finalPage = null;
      let lastError = null;
      const deadline = Date.now() + TURN_TIMEOUT_MS;
      while (Date.now() < deadline) {
        try {
          finalPage = await readAllPages(rpc, childThreadId, 2);
          const messages = finalPage.messages;
          const followUpSeen = messages.some((m) => m.type === 'question' && m.from === 'human' && m.text === followUp);
          const newAnswer = messages.some((m) => m.type === 'answer' && !baselineIds.has(m.id));
          const terminal = ['completed', 'failed', 'canceled', 'expired', 'superseded'].includes(finalPage.thread?.status);
          if (terminal && (finalPage.thread.status !== 'completed' || (followUpSeen && newAnswer))) break;
        } catch (e) {
          lastError = e;
        }
        await new Promise((r) => setTimeout(r, 250));
      }
      check('thread_read 实际跨游标分页', (finalPage?.pages ?? 0) > 1, lastError?.message ?? finalPage?.pages);
      check('分页结果含 human 的追问原句', (finalPage?.messages ?? []).some((m) => m.type === 'question' && m.from === 'human' && m.text === followUp));
      check('追问产生新的 answer', (finalPage?.messages ?? []).some((m) => m.type === 'answer' && !baselineIds.has(m.id)));
      check('续接线程终态 completed', finalPage?.thread?.status === 'completed', finalPage?.thread);

      const wtRoot = join(repo, '.agent-hub', 'worktrees');
      let confirmed = false;
      if (existsSync(wtRoot)) {
        for (const d of readdirSync(wtRoot)) {
          const f = join(wtRoot, d, 'hello.txt');
          if (existsSync(f) && readFileSync(f, 'utf8').includes('CONFIRMED')) confirmed = true;
        }
      }
      check('追问实际修改 worktree 的 hello.txt', confirmed);
    });

    await step('handoff_create', async () => {
      const res = await rpc('tools/call', { name: 'handoff_create', arguments: { thread_id: childThreadId } });
      const obj = parseToolPayload(res);
      check('交接包结构有效', isToolSuccess(res) && obj?.threadId === childThreadId && typeof obj?.threadRef === 'string' && Array.isArray(obj?.exchanges), obj ?? res.json);
    });
  }
  return { turnOk: true };
}

/** 各 CLI 的 wake 配置（沿用 Hub 既有约定的最小形态）。 */
function wakeFor(cli) {
  // acceptEdits 是必须的：无头模式下不给它，模型会因「写文件需批准」而停下并上浮提问，
  // 委派回合永远产不出文件（实测：不加时 pending_question = 写入权限被拒）。
  if (cli === 'claude') {
    return { command: 'claude', args: ['-p', '--output-format', 'json', '--permission-mode', 'acceptEdits'], stdinPrompt: true, parse: 'claude-json' };
  }
  if (cli === 'opencode') return { command: 'opencode', args: ['run', '--print'], stdinPrompt: true, parse: 'raw' };
  return { command: cli, args: [], stdinPrompt: true, parse: 'raw' };
}

main().catch((err) => {
  console.error('\nFATAL: ' + (err?.message ?? err));
  process.exit(1);
});
