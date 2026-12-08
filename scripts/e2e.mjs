#!/usr/bin/env node
/**
 * P0 端到端验收脚本（方案 7 P0）：
 *   Agent A = 一个真实的 claude 会话（经 MCP 垫片接入 Hub）
 *   Agent B = Hub 拉起的无头 claude 会诊实例
 * A 通过 ask_agent 向 B 求助，B 在只读约束下作答，答案回到 A。
 * 运行：node scripts/e2e.mjs   （需要先 npm run build；会消耗少量模型额度）
 */
import { spawn } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url)).replace(/\/$/, '');
const HOME = join(ROOT, '.e2e-home');
const PORT = 7793;
const URL_BASE = 'http://127.0.0.1:' + PORT;
const SHIM = join(ROOT, 'dist', 'mcp-shim.js');

function sh(cmd, args, opts = {}) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { cwd: ROOT, ...opts });
    let out = '', err = '';
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { err += d; });
    p.on('error', reject);
    p.on('close', (code) => resolve({ code, out, err }));
  });
}

async function waitHealthy(ms = 15000) {
  const t0 = Date.now();
  for (;;) {
    try {
      const r = await fetch(URL_BASE + '/v1/health');
      if (r.ok) return await r.json();
    } catch { /* 还没起来 */ }
    if (Date.now() - t0 > ms) throw new Error('Hub 未在 ' + ms + 'ms 内就绪');
    await new Promise((r) => setTimeout(r, 300));
  }
}

async function main() {
  rmSync(HOME, { recursive: true, force: true });
  mkdirSync(HOME, { recursive: true });

  console.log('== 1. 启动 Hub（隔离 home：' + HOME + '）==');
  const serve = spawn(process.execPath, [join(ROOT, 'dist', 'main.js'), 'serve', '--port', String(PORT)],
    { cwd: ROOT, env: { ...process.env, AGENT_HUB_HOME: HOME }, stdio: ['ignore', 'pipe', 'pipe'] });
  serve.stdout.on('data', (d) => process.stdout.write('   [hub] ' + d));
  serve.stderr.on('data', (d) => process.stderr.write('   [hub!] ' + d));
  const health = await waitHealthy();
  console.log('   health:', JSON.stringify(health));

  const hubJson = JSON.parse(readFileSync(join(HOME, 'hub.json'), 'utf8'));
  const humanToken = hubJson.agents.find((a) => a.id === 'human').token;

  console.log('== 2. 注册会诊 Agent：claude-consult（无头 claude，只读） ==');
  const addRes = await fetch(URL_BASE + '/v1/agents', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + humanToken },
    body: JSON.stringify({ id: 'claude-consult', runtime: 'claude', display_name: 'Claude 会诊实例', cwd: ROOT, skills: ['代码评审', '第二意见'] }),
  });
  console.log('   ', JSON.stringify(await addRes.json()));

  console.log('== 3. 给求助方写 MCP 配置（stdio 垫片） ==');
  const mcpCfg = join(HOME, 'mcp-config.json');
  writeFileSync(mcpCfg, JSON.stringify({
    mcpServers: {
      agenthub: {
        type: 'stdio',
        command: process.execPath,
        args: [SHIM],
        env: { AGENT_HUB_URL: URL_BASE, AGENT_HUB_TOKEN: humanToken },
      },
    },
  }, null, 2));

  console.log('== 4. Agent A（claude 会话）经 MCP 调用 ask_agent ==');
  const question = '这个仓库里，会诊实例的超时强杀是在哪个文件、哪个函数里实现的？它杀的是子进程还是整个进程组？';
  const askPrompt = [
    '你是 Agent A，正在开发 Agent Hub 项目（当前目录就是仓库根）。',
    '请使用 MCP 工具 mcp__agenthub__ask_agent 向 Agent "claude-consult" 请教下面这个问题，',
    '并在 context 里给出结构化上下文（task_summary / question_focus / files / tried / constraints）：',
    '',
    '问题：' + question,
    '',
    '拿到答复后，原样转述答复内容，并用一句话说明你是否采纳。',
  ].join('\n');

  const t0 = Date.now();
  const askRun = await sh('claude', [
    '-p', askPrompt,
    '--mcp-config', mcpCfg,
    '--output-format', 'json',
    // ask_agent 是异步的：不授权 check_thread / thread_wait 就取不到答案，
    // 脚本会一直等到超时，看起来像「Agent 不回话」。
    '--allowedTools', 'mcp__agenthub__ask_agent,mcp__agenthub__list_agents,mcp__agenthub__check_thread,mcp__agenthub__thread_wait',
  ], { env: { ...process.env } });
  console.log('   claude exit=' + askRun.code + ' 总耗时=' + (Date.now() - t0) + 'ms');
  let askOut = askRun.out;
  try {
    const j = JSON.parse(askRun.out.trim().split('\n').pop() ?? '{}');
    askOut = j.result ?? askRun.out;
    console.log('   成本 $' + (j.total_cost_usd ?? '?'));
  } catch { /* 非 JSON 输出 */ }
  console.log('   --- Agent A 的最终输出 ---');
  console.log('   ' + String(askOut).split('\n').join('\n   '));

  console.log('== 5. Hub 群聊日志（线程视角） ==');
  const threads = await (await fetch(URL_BASE + '/v1/threads', { headers: { Authorization: 'Bearer ' + humanToken } })).json();
  for (const t of threads.threads) {
    console.log('   线程 ' + t.id + ' [' + t.status + '] ' + t.fromAgent + ' -> ' + t.toAgent + ' · tokens≈' + t.tokensUsed);
    const detail = await (await fetch(URL_BASE + '/v1/threads/' + t.id, { headers: { Authorization: 'Bearer ' + humanToken } })).json();
    for (const m of detail.messages) {
      console.log('     [' + m.type + '] ' + m.from + ': ' + String(m.text).slice(0, 400).replace(/\n/g, ' '));
    }
  }

  console.log('== 6. 急停与退出 ==');
  await fetch(URL_BASE + '/v1/stop', { method: 'POST', headers: { Authorization: 'Bearer ' + humanToken } });
  serve.kill('SIGTERM');
  await new Promise((r) => setTimeout(r, 500));
  console.log('完成。');
}

main().catch((err) => { console.error('E2E 失败:', err); process.exit(1); });
