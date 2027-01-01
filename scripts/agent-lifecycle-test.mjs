#!/usr/bin/env node
/**
 * Agent 添加/注销生命周期、事件广播、MCP 同步/刷新/冲突检测、CLI 一致性与无头隔离回归测试。
 * 用隔离 HOME 与临时 Hub home，不碰用户真实配置。
 * 运行：node scripts/agent-lifecycle-test.mjs（需先 npm run build）
 */
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url)).replace(/\/$/, '');
const WORK = join(ROOT, '.agent-lifecycle-test-home');
const HUB_HOME = join(WORK, 'hub-home');
const FAKE_HOME = join(WORK, 'fake-home');
let PORT = 0;
let URL_BASE = '';
const MAIN = join(ROOT, 'dist', 'main.js');

let failures = 0;
function check(name, cond, extra) {
  console.log((cond ? '  PASS ' : '  FAIL ') + name);
  if (!cond) {
    failures++;
    if (extra !== undefined) console.log('        -> ' + JSON.stringify(extra).slice(0, 500));
  }
}

function runCli(args, env) {
  const res = spawnSync(process.execPath, [MAIN, ...args], {
    cwd: ROOT,
    encoding: 'utf8',
    env: { ...process.env, ...env },
  });
  return { status: res.status, stdout: res.stdout ?? '', stderr: res.stderr ?? '' };
}

async function waitForHealth(serve, stderrRef) {
  const deadline = Date.now() + 15_000;
  for (;;) {
    if (serve.exitCode !== null || serve.signalCode !== null) {
      const detail = stderrRef && stderrRef.text ? '：' + stderrRef.text.trim() : '';
      throw new Error('Hub 提前退出: ' + String(serve.exitCode ?? serve.signalCode) + detail);
    }
    try { if ((await fetch(URL_BASE + '/v1/health')).ok) return; } catch { /* retry */ }
    if (Date.now() > deadline) throw new Error('Hub 启动超时');
    await new Promise((r) => setTimeout(r, 150));
  }
}

async function stopChild(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  child.kill('SIGTERM');
  await new Promise((resolve) => {
    const t = setTimeout(() => { try { child.kill('SIGKILL'); } catch { /* ignore */ } resolve(); }, 2000);
    child.once('exit', () => { clearTimeout(t); resolve(); });
  });
}

async function openSseCollector(token) {
  const ac = new AbortController();
  const events = [];
  const res = await fetch(URL_BASE + '/v1/events', {
    headers: { Authorization: 'Bearer ' + token },
    signal: ac.signal,
  });
  assert.equal(res.status, 200, 'SSE 连接应返回 200');
  if (!res.body) throw new Error('SSE 响应缺少 body');
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  const pump = (async () => {
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        for (;;) {
          // SSE 帧分隔符允许 \r\n\r\n / \n\n / \r\r 三种换行风格。
          const sep = /\r\n\r\n|\n\n|\r\r/.exec(buf);
          if (!sep) break;
          const frame = buf.slice(0, sep.index);
          buf = buf.slice(sep.index + sep[0].length);
          for (const line of frame.split(/\r\n|\n|\r/)) {
            if (line.startsWith('data: ')) {
              try { events.push(JSON.parse(line.slice(6))); } catch { /* ignore */ }
            }
          }
        }
      }
    } catch { /* abort */ }
  })();
  const waitFor = async (predicate, timeoutMs = 4000) => {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const hit = events.find(predicate);
      if (hit) return hit;
      await new Promise((r) => setTimeout(r, 50));
    }
    return null;
  };
  return { events, waitFor, close: async () => { ac.abort(); await pump.catch(() => {}); } };
}

async function main() {
  rmSync(WORK, { recursive: true, force: true });
  mkdirSync(HUB_HOME, { recursive: true });
  mkdirSync(FAKE_HOME, { recursive: true });
  // 优先向系统要一个空闲端口，避免固定 7831 与其他并发测试冲突。
  PORT = await new Promise((resolvePort, rejectPort) => {
    const srv = createServer();
    srv.on('error', rejectPort);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = addr && typeof addr === 'object' ? addr.port : 0;
      srv.close(() => resolvePort(port));
    });
  });
  URL_BASE = 'http://127.0.0.1:' + PORT;
  const env = { AGENT_HUB_HOME: HUB_HOME, HOME: FAKE_HOME, USERPROFILE: FAKE_HOME };

  const previousHome = process.env.HOME;
  const previousUserProfile = process.env.USERPROFILE;
  process.env.HOME = FAKE_HOME;
  // Windows 上 os.homedir() 优先读 USERPROFILE，必须一起隔离，否则会读写真实用户配置。
  process.env.USERPROFILE = FAKE_HOME;

  let serve = null;
  let sse = null;
  try {
    const { mcpEntryUrlConflict, mcpEntryMatchesToken, isMcpInstalled, mcpInfoForAgent } = await import('../dist/mcp-info.js');
    const { installMcp, agentMcpKey } = await import('../dist/installers.js');
    const { applyHeadlessMcpIsolation } = await import('../dist/waker.js');

    console.log('1) mcpEntryUrlConflict 精确段/字段校验（opencode stdio environment / codex / dsh 多条目）');
    const mk = (id, runtime, token = 'tok-' + id) => ({
      id, runtime, token, cwd: ROOT, skills: [],
      wakeMode: 'consult', wake: { command: '', args: [], stdinPrompt: true, parse: 'raw' },
      role: 'member', dispatchable: true, createdAt: '',
    });
    // opencode stdio writes `environment.AGENT_HUB_URL`, not `env.AGENT_HUB_URL`
    installMcp({ target: 'opencode', agent: mk('oc-stdio', 'opencode'), hubUrl: 'http://127.0.0.1:7676', transport: 'stdio' });
    check('opencode stdio 同 Hub 无冲突', mcpEntryUrlConflict('opencode', 'desktop', 'oc-stdio', 'http://127.0.0.1:7676') === null);
    check('opencode stdio 跨 Hub 检出冲突', mcpEntryUrlConflict('opencode', 'desktop', 'oc-stdio', 'http://127.0.0.1:8888') === 'http://127.0.0.1:7676');
    check('opencode stdio token 匹配校验', mcpEntryMatchesToken('opencode', 'desktop', 'oc-stdio', 'tok-oc-stdio') === true && mcpEntryMatchesToken('opencode', 'desktop', 'oc-stdio', 'wrong') === false);

    // codex multi-hub entries in same file: key A on 7676, key B on 8888
    installMcp({ target: 'codex', agent: mk('cx-a', 'codex'), hubUrl: 'http://127.0.0.1:7676' });
    installMcp({ target: 'codex', agent: mk('cx-b', 'codex'), hubUrl: 'http://127.0.0.1:8888' });
    check('codex 多 Hub 同文件：检查 cx-a 对 8888 仍准确报冲突',
      mcpEntryUrlConflict('codex', 'desktop', 'cx-a', 'http://127.0.0.1:8888') === 'http://127.0.0.1:7676/mcp?profile=standard');
    check('codex 多 Hub 同文件：检查 cx-b 对 8888 无冲突',
      mcpEntryUrlConflict('codex', 'desktop', 'cx-b', 'http://127.0.0.1:8888') === null);
    check('codex token 精确校验', mcpEntryMatchesToken('codex', 'desktop', 'cx-a', 'tok-cx-a') === true && mcpEntryMatchesToken('codex', 'desktop', 'cx-a', 'tok-cx-b') === false);

    // dsh multi-hub entries in same cordis.patch.yml
    installMcp({ target: 'dsh', agent: mk('dsh-a', 'dsh'), hubUrl: 'http://127.0.0.1:7676' });
    installMcp({ target: 'dsh', agent: mk('dsh-b', 'dsh'), hubUrl: 'http://127.0.0.1:8888' });
    check('dsh 多 Hub 同文件：检查 dsh-a 对 8888 准确报冲突',
      mcpEntryUrlConflict('dsh', 'desktop', 'dsh-a', 'http://127.0.0.1:8888') === 'http://127.0.0.1:7676');
    check('dsh 多 Hub 同文件：检查 dsh-b 对 8888 无冲突',
      mcpEntryUrlConflict('dsh', 'desktop', 'dsh-b', 'http://127.0.0.1:8888') === null);
    check('dsh token 精确校验', mcpEntryMatchesToken('dsh', 'desktop', 'dsh-a', 'tok-dsh-a') === true && mcpEntryMatchesToken('dsh', 'desktop', 'dsh-a', 'stale') === false);

    // 零散（非 agent-hub 托管）dsh 条目：token/URL 必须只取该 serverName 自己的段，不串用其他 Agent。
    const dshFile = join(FAKE_HOME, '.dsh', 'profiles', 'desktop', 'cordis.patch.yml');
    const looseTokA = 'tok-' + 'loose-a';
    const looseTokB = 'tok-' + 'loose-b';
    writeFileSync(dshFile, readFileSync(dshFile, 'utf8') + '\n- insert:\n    - id: custom-loose\n      serverName: ' + agentMcpKey('loose-a') + '\n      env:\n        AGENT_HUB_URL: http://127.0.0.1:8888\n        AGENT_HUB_TOKEN: ' + looseTokA + '\n');
    check('dsh 零散条目 token 校验读取自身段',
      mcpEntryMatchesToken('dsh', 'desktop', 'loose-a', looseTokA) === true &&
      mcpEntryMatchesToken('dsh', 'desktop', 'loose-a', 'tok-dsh-b') === false);
    check('dsh 零散条目 URL 冲突不串用其他 Agent',
      mcpEntryUrlConflict('dsh', 'desktop', 'loose-a', 'http://127.0.0.1:7676') === 'http://127.0.0.1:8888');

    // dsh 真实零散形状：serverName 挂在 config: 下，transport/command 夹在中间，env 在条目外层。
    writeFileSync(dshFile, readFileSync(dshFile, 'utf8') + '\n- insert:\n    - id: custom-loose2\n      config:\n        serverName: ' + agentMcpKey('loose-b') + '\n        transport: stdio\n        command: node\n      env:\n        AGENT_HUB_URL: http://127.0.0.1:9999\n        AGENT_HUB_TOKEN: ' + looseTokB + '\n');
    check('dsh 嵌套零散条目仍读取自身 token/URL',
      mcpEntryMatchesToken('dsh', 'desktop', 'loose-b', looseTokB) === true &&
      mcpEntryUrlConflict('dsh', 'desktop', 'loose-b', 'http://127.0.0.1:7676') === 'http://127.0.0.1:9999');
    // loose-b（9999）在文件末尾：若解析退化成“整文件取最后一个”，只有这条能发现串读。
    check('dsh 两条零散条目互不串读（loose-a 仍读自身 8888 与自身 token）',
      mcpEntryMatchesToken('dsh', 'desktop', 'loose-a', looseTokA) === true &&
      mcpEntryUrlConflict('dsh', 'desktop', 'loose-a', 'http://127.0.0.1:7676') === 'http://127.0.0.1:8888');

    // pi mcpInfoForAgent mode/tokenNote clarity
    const piInfo = mcpInfoForAgent({ runtime: 'pi', id: 'pi-worker', token: 'tok-pi' }, PORT);
    check('pi MCP 元数据标明 dynamic-extension', piInfo?.mode === 'dynamic-extension' && String(piInfo?.tokenNote).includes('动态注入'), piInfo);

    console.log('2) Codex / OpenCode 无头会诊 MCP 隔离');
    const codexIso = applyHeadlessMcpIsolation(
      { runtime: 'codex' },
      '/usr/local/bin/codex',
      ['exec', '--full-auto'],
      { HOME: FAKE_HOME },
    );
    check('codex 无头注入 -c 禁用全部托管 key 且置于 exec 之前',
      codexIso.blocked === undefined &&
      codexIso.args.indexOf('exec') > 0 &&
      codexIso.args.includes('mcp_servers.' + agentMcpKey('cx-a') + '.enabled=false') &&
      codexIso.args.includes('mcp_servers.' + agentMcpKey('cx-a') + '-direct.enabled=false') &&
      codexIso.args.includes('mcp_servers.' + agentMcpKey('cx-b') + '.enabled=false'),
      codexIso.args);
    const codexFakeNode = applyHeadlessMcpIsolation(
      { runtime: 'codex' },
      process.execPath,
      ['fake-worker.mjs'],
      { HOME: FAKE_HOME },
    );
    check('codex 非 codex 可执行文件时 fail closed（不注入且拒绝启动）',
      JSON.stringify(codexFakeNode.args) === JSON.stringify(['fake-worker.mjs']) &&
      typeof codexFakeNode.blocked === 'string' && codexFakeNode.blocked.includes('无头隔离失败'));
    const codexVersioned = applyHeadlessMcpIsolation(
      { runtime: 'codex' },
      '/usr/local/bin/codex-0.99',
      ['exec'],
      { HOME: FAKE_HOME },
    );
    check('codex 版本化二进制同样 fail closed 且不注入参数',
      JSON.stringify(codexVersioned.args) === JSON.stringify(['exec']) &&
      typeof codexVersioned.blocked === 'string' &&
      codexVersioned.blocked.includes('/usr/local/bin/codex-0.99'));
    const codexOptIn = applyHeadlessMcpIsolation(
      { runtime: 'codex', capabilities: { mcp: true } },
      '/usr/local/bin/codex',
      ['exec', '--full-auto'],
      { HOME: FAKE_HOME },
    );
    check('显式 capabilities.mcp=true 放行 codex MCP', JSON.stringify(codexOptIn.args) === JSON.stringify(['exec', '--full-auto']));

    const ocIso = applyHeadlessMcpIsolation(
      { runtime: 'opencode' },
      '/Users/demo/.local/bin/opencode',
      ['run'],
      { HOME: FAKE_HOME, OPENCODE_CONFIG_CONTENT: JSON.stringify({ model: 'custom/m', mcp: { 'user-mcp': { enabled: true } } }) },
    );
    const ocParsed = JSON.parse(ocIso.env.OPENCODE_CONFIG_CONTENT || '{}');
    check('opencode 无头合并 OPENCODE_CONFIG_CONTENT 仅禁用 Quorum 键并保留用户配置',
      ocParsed.model === 'custom/m' &&
      ocParsed.mcp['user-mcp']?.enabled === true &&
      ocParsed.mcp[agentMcpKey('oc-stdio')]?.enabled === false,
      ocParsed);
    const ocLegacyIso = applyHeadlessMcpIsolation(
      { runtime: 'opencode' },
      'npx',
      ['opencode', 'run'],
      { HOME: FAKE_HOME, OPENCODE_CONFIG_CONTENT: JSON.stringify({ mcpServers: { [agentMcpKey('oc-stdio')]: { enabled: true } }, mcp: { 'user-mcp': { enabled: true } } }) },
    );
    const ocLegacyParsed = JSON.parse(ocLegacyIso.env.OPENCODE_CONFIG_CONTENT || '{}');
    check('opencode 包装器与 mcpServers 旧根同样禁用托管键',
      ocLegacyParsed.mcpServers[agentMcpKey('oc-stdio')]?.enabled === false &&
      ocLegacyParsed.mcp['user-mcp']?.enabled === true,
      ocLegacyParsed);

    // 清空临时配置开始真实 Hub 端到端测试
    rmSync(FAKE_HOME, { recursive: true, force: true });
    mkdirSync(FAKE_HOME, { recursive: true });

    console.log('3) 启动 Hub + SSE 实时监听生命周期事件');
    serve = spawn(process.execPath, [MAIN, 'serve', '--port', String(PORT)], {
      cwd: ROOT,
      env: { ...process.env, ...env },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const serveStderr = { text: '' };
    serve.stderr.on('data', (chunk) => { serveStderr.text = (serveStderr.text + String(chunk)).slice(-2000); });
    await waitForHealth(serve, serveStderr);

    const hubJson = JSON.parse(readFileSync(join(HUB_HOME, 'hub.json'), 'utf8'));
    const humanToken = hubJson.agents.find((a) => a.id === 'human').token;
    const H = { 'Content-Type': 'application/json', Authorization: 'Bearer ' + humanToken };
    sse = await openSseCollector(humanToken);

    console.log('4) 精确 ID 判重 + agent.registered SSE/审计事件（不含 token）');
    const r1 = await fetch(URL_BASE + '/v1/agents', {
      method: 'POST', headers: H,
      body: JSON.stringify({ id: 'claude-a', runtime: 'claude', display_name: 'Claude A', wake_mode: 'consult' }),
    });
    const b1 = await r1.json();
    check('注册 claude-a 返回 201 且自动装 MCP', r1.status === 201 && b1.mcp?.installed === true, b1);
    const ev1 = await sse.waitFor((e) => e.kind === 'agent.registered' && e.agentId === 'claude-a');
    check('SSE 实时收到 agent.registered (claude-a)', !!ev1 && ev1.detail?.runtime === 'claude' && ev1.detail?.mcp?.installed === true, ev1);
    check('agent.registered 事件绝不泄漏 token', !!ev1 && typeof b1.agent?.token === 'string' && b1.agent.token.length > 0 && !JSON.stringify(ev1).includes(b1.agent.token), ev1);

    // 同 runtime 下再注册 id='claude'：旧版用 resolveAgent 判重会误报 409！
    const r2 = await fetch(URL_BASE + '/v1/agents', {
      method: 'POST', headers: H,
      body: JSON.stringify({ id: 'claude', runtime: 'claude', display_name: 'Claude Main', wake_mode: 'consult' }),
    });
    const b2 = await r2.json();
    check('已有 claude-a (runtime=claude) 时仍可注册 id=claude（无误报 409）', r2.status === 201, b2);
    check('同运行时第二个 Agent 带共享全局配置 warning', typeof b2.mcp?.warning === 'string' && b2.mcp.warning.includes('quorum-claude-a'), b2.mcp);

    const dup = await fetch(URL_BASE + '/v1/agents', {
      method: 'POST', headers: H,
      body: JSON.stringify({ id: 'claude', runtime: 'claude' }),
    });
    check('真正重复的 id=claude 仍返回 409', dup.status === 409);

    console.log('5) 删后重加 / 旧 token 残留自动刷新（杜绝静默 401）');
    // 模拟旧残留：用 CLI --no-mcp 删除 claude，~/.claude.json 里留着老 token
    const oldToken = b2.agent.token;
    const rmNoMcp = runCli(['agent', 'rm', '--home', HUB_HOME, '--id', 'claude', '--no-mcp'], env);
    check('CLI agent rm --no-mcp 成功且保留旧 MCP 条目', rmNoMcp.status === 0 && isMcpInstalled('claude', 'desktop', 'claude') === true, rmNoMcp.stderr);
    const evCliRm = await sse.waitFor((e) => e.kind === 'agent.removed' && e.agentId === 'claude');
    check('CLI rm 触发 reload 后 SSE 收到 agent.removed', !!evCliRm, evCliRm);

    // 重新通过 POST /v1/agents 注册 claude（将生成全新 token）
    const rReadd = await fetch(URL_BASE + '/v1/agents', {
      method: 'POST', headers: H,
      body: JSON.stringify({ id: 'claude', runtime: 'claude', display_name: 'Claude Main', wake_mode: 'consult' }),
    });
    const bReadd = await rReadd.json();
    check('重新注册 claude 生成新 token 并自动刷新 MCP（refreshed=true）',
      rReadd.status === 201 && bReadd.agent?.token !== oldToken && bReadd.mcp?.installed === true && bReadd.mcp?.refreshed === true,
      bReadd.mcp);

    // 用写入 ~/.claude.json 里的真实 Authorization 头直接调用 /mcp 验证不会 401！
    const claudeCfg = JSON.parse(readFileSync(join(FAKE_HOME, '.claude.json'), 'utf8'));
    const writtenAuth = claudeCfg.mcpServers[agentMcpKey('claude')]?.headers?.Authorization;
    const mcpCall = await fetch(URL_BASE + '/mcp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: writtenAuth },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }),
    });
    check('刷新后的 MCP 配置实际调 /mcp 返回 200（无 401）', mcpCall.status === 200, mcpCall.status);
    check('isMcpInstalled 传入新 token 为 true、旧 token 为 false',
      isMcpInstalled('claude', 'desktop', 'claude', bReadd.agent?.token) === true &&
      isMcpInstalled('claude', 'desktop', 'claude', oldToken) === false);

    // 跨 Hub 冲突仍然必须拒绝覆盖！
    claudeCfg.mcpServers[agentMcpKey('claude-conflict')] = {
      type: 'http',
      url: 'http://127.0.0.1:9999/mcp',
      headers: { Authorization: 'Bearer tok-other-hub' },
    };
    writeFileSync(join(FAKE_HOME, '.claude.json'), JSON.stringify(claudeCfg, null, 2));
    const rConflict = await fetch(URL_BASE + '/v1/agents', {
      method: 'POST', headers: H,
      body: JSON.stringify({ id: 'claude-conflict', runtime: 'claude', wake_mode: 'consult' }),
    });
    const bConflict = await rConflict.json();
    check('跨 Hub 占用的 key 仍拒绝覆盖并返回清晰错误',
      rConflict.status === 201 && bConflict.mcp?.installed === false && String(bConflict.mcp?.error || '').includes('已被另一个 Hub 占用'),
      bConflict.mcp);

    console.log('6) DELETE /v1/agents/:id 卸载 MCP + 广播 agent.removed');
    const delRes = await fetch(URL_BASE + '/v1/agents/claude', { method: 'DELETE', headers: H });
    const delBody = await delRes.json();
    check('DELETE /v1/agents/claude 成功卸载 MCP', delRes.status === 200 && delBody.mcp?.removed === true, delBody);
    const evHist = (await (await fetch(URL_BASE + '/v1/events/history?since=0', { headers: H })).json()).events;
    check('审计事件历史同时记录 agent.registered / agent.removed / config.reloaded',
      evHist.some((e) => e.kind === 'agent.registered' && e.agentId === 'claude-a') &&
      evHist.some((e) => e.kind === 'agent.removed' && e.agentId === 'claude') &&
      evHist.some((e) => e.kind === 'config.reloaded'),
      evHist.map((e) => e.kind + ':' + e.agentId));

    console.log('7) CLI agent add / rm 与 HTTP 行为一致（自动装/卸 MCP + 推 reload 事件）');
    const cliAdd = runCli(['agent', 'add', '--home', HUB_HOME, '--id', 'cli-oc', '--runtime', 'opencode', '--name', 'CLI OpenCode'], env);
    check('CLI agent add 成功并自动写入 opencode MCP',
      cliAdd.status === 0 && isMcpInstalled('opencode', 'desktop', 'cli-oc') === true,
      cliAdd.stdout + cliAdd.stderr);
    const evCliAdd = await sse.waitFor((e) => e.kind === 'agent.registered' && e.agentId === 'cli-oc');
    check('CLI agent add 触发 reload 后 SSE 收到 agent.registered (cli-oc)', !!evCliAdd, evCliAdd);
    const cliRm = runCli(['agent', 'rm', '--home', HUB_HOME, '--id', 'cli-oc'], env);
    check('CLI agent rm 成功并自动卸载 opencode MCP',
      cliRm.status === 0 && isMcpInstalled('opencode', 'desktop', 'cli-oc') === false,
      cliRm.stdout + cliRm.stderr);
  } finally {
    if (previousHome === undefined) delete process.env.HOME; else process.env.HOME = previousHome;
    if (previousUserProfile === undefined) delete process.env.USERPROFILE; else process.env.USERPROFILE = previousUserProfile;
    if (sse) await sse.close();
    if (serve) await stopChild(serve);
    rmSync(WORK, { recursive: true, force: true });
  }

  console.log(failures === 0 ? '\nagent-lifecycle-test: 全部通过' : '\nagent-lifecycle-test: ' + failures + ' 项失败');
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err) => { console.error(err); process.exit(1); });
