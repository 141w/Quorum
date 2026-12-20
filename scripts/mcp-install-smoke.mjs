#!/usr/bin/env node
/**
 * MCP 安装器冒烟：4 家 install --dry-run / 写入 / 幂等 / uninstall / rollback，
 * 以及 HTTP /mcp 的 ?profile=direct|standard 工具过滤。需先构建 dist。
 * 运行：node scripts/mcp-install-smoke.mjs
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url)).replace(/\/$/, '');
const HOME = join(ROOT, '.mcp-install-smoke-home');
const FAKE_HOME = join(HOME, 'fake-home');
const PORT = 7811;
const URL_BASE = 'http://127.0.0.1:' + PORT;
const MAIN = join(ROOT, 'dist', 'main.js');
const TARGETS = ['dsh', 'claude', 'codex', 'opencode'];

let failures = 0;
let smokeToken = '';
function check(name, cond, extra) {
  console.log((cond ? '  PASS ' : '  FAIL ') + name);
  if (!cond) {
    failures++;
    if (extra !== undefined) console.log('        -> ' + JSON.stringify(extra).split(smokeToken).join('<redacted>').slice(0, 500));
  }
}

function run(args, env) {
  const res = spawnSync(process.execPath, [MAIN, ...args], {
    cwd: ROOT,
    encoding: 'utf8',
    env: { ...process.env, ...env },
  });
  return { status: res.status, stdout: res.stdout ?? '', stderr: res.stderr ?? '' };
}

function configPath(target) {
  switch (target) {
    case 'dsh': return join(FAKE_HOME, '.dsh', 'profiles', 'desktop', 'cordis.patch.yml');
    case 'claude': return join(FAKE_HOME, '.claude.json');
    case 'codex': return join(FAKE_HOME, '.codex', 'config.toml');
    case 'opencode': return join(FAKE_HOME, '.config', 'opencode', 'opencode.json');
    default: throw new Error('未知目标: ' + target);
  }
}

function readConfig(target) {
  return existsSync(configPath(target)) ? readFileSync(configPath(target), 'utf8') : '';
}

function latestBackup(target) {
  const file = configPath(target);
  return readdirSync(join(file, '..'))
    .filter((name) => name.startsWith(file.split('/').pop() + '.bak-agenthub-'))
    .sort()
    .pop();
}

function assertNoToken(label, text, token) {
  check(label + ' 日志/预览不含真实 token', !text.includes(token), text.split(token).join('<redacted>').slice(0, 300));
}

function waitForHealth(serve) {
  return (async () => {
    const started = Date.now();
    for (;;) {
      if (serve.exitCode !== null) throw new Error('Hub 提前退出: ' + serve.exitCode);
      try { if ((await fetch(URL_BASE + '/v1/health')).ok) return; } catch { /* retry */ }
      if (Date.now() - started > 15000) throw new Error('Hub 未就绪');
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
  })();
}

async function checkProfiles(token) {
  console.log('5) /mcp?profile=standard|direct 过滤');
  const rpc = async (profile, method = 'tools/list', params = {}) => {
    const suffix = profile ? '?profile=' + profile : '';
    const res = await fetch(URL_BASE + '/mcp' + suffix, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    });
    return res.json();
  };
  const full = (await rpc('')).result?.tools ?? [];
  const standard = (await rpc('standard')).result?.tools ?? [];
  const direct = (await rpc('direct')).result?.tools ?? [];
  const names = (rows) => rows.map((tool) => tool.name);
  check('无 profile 返回全量 19 工具', full.length === 19, names(full));
  const expectedStandard = names(full).filter((n) => n !== 'delegate_task' && n !== 'thread_wait').sort().join(',');
  check('standard 精确等于 full 去掉 delegate_task/thread_wait',
    names(standard).sort().join(',') === expectedStandard, names(standard));
  check('direct 只含 delegate_task/thread_wait',
    names(direct).sort().join(',') === 'delegate_task,thread_wait', names(direct));
  const bad = await rpc('bogus');
  check('未知 profile → -32602', bad.error?.code === -32602, bad.error);
  const standardCall = await rpc('standard', 'tools/call', { name: 'delegate_task', arguments: { to: 'human', task: 'profile check' } });
  check('standard profile 拒绝 delegate_task 调用', standardCall.error?.code === -32602, standardCall.error);
  const directCall = await rpc('direct', 'tools/call', { name: 'ask_agent', arguments: { to: 'human', question: 'profile check' } });
  check('direct profile 拒绝非直连工具调用', directCall.error?.code === -32602, directCall.error);
}

async function main() {
  rmSync(HOME, { recursive: true, force: true });
  mkdirSync(HOME, { recursive: true });
  mkdirSync(FAKE_HOME, { recursive: true });
  if (!existsSync(MAIN)) throw new Error('缺少 ' + MAIN + '，请先构建 dist');

  const env = {
    AGENT_HUB_HOME: HOME,
    HOME: FAKE_HOME,
    USERPROFILE: FAKE_HOME,
  };
  const serve = spawn(process.execPath, [MAIN, 'serve', '--port', String(PORT)], {
    cwd: ROOT,
    env: { ...process.env, ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  serve.stderr.on('data', () => {});
  // spawn 之后的准备工作必须也在 try 内：health 超时 / hub.json 缺失 / 无 human
  // 都会在进入原始 try 之前抛错，Hub 子进程会泄漏并占住端口，下一次运行直接失败。
  let token = '';
  const cliArgs = ['--home', HOME, '--url', URL_BASE, '--agent', 'human'];
  // F27: 接入键按 Agent 隔离，CLI 默认 Agent 是 human。
  const KEY = 'quorum-human';

  try {
    await waitForHealth(serve);
    const hubJson = JSON.parse(readFileSync(join(HOME, 'hub.json'), 'utf8'));
    const human = (hubJson.agents ?? []).find((agent) => agent.id === 'human');
    if (!human || !human.token) throw new Error('hub.json 里没有 human token');
    token = human.token;
    smokeToken = token;
    console.log('1) 四家 install --dry-run');
    for (const target of TARGETS) {
      const res = run(['install', ...cliArgs, '--target', target, '--dry-run'], env);
      check(target + ' dry-run 退出码 0', res.status === 0, res.stderr);
      assertNoToken(target + ' dry-run', res.stdout + res.stderr, token);
      check(target + ' dry-run 未写配置', !existsSync(configPath(target)) || readConfig(target) === '', readConfig(target).slice(0, 200));
    }

    console.log('2) 四家写入 + 幂等重复');
    for (const target of TARGETS) {
      const first = run(['install', ...cliArgs, '--target', target], env);
      check(target + ' 写入退出码 0', first.status === 0, first.stderr);
      assertNoToken(target + ' 写入输出', first.stdout + first.stderr, token);
      const text = readConfig(target);
      check(target + ' 配置不含真实 token 之外的展示泄漏', text.includes(token), 'token 应仅写入目标配置文件');
      if (target === 'dsh') {
        check('dsh managed block 完整', text.includes('# >>> agent-hub') && text.includes('serverName: ' + JSON.stringify(KEY)), text.slice(0, 200));
      } else if (target === 'codex') {
        check('codex 双入口 + profile + omit_tools_from',
          text.includes('[mcp_servers.' + KEY + ']') && text.includes('profile=standard') &&
          text.includes('[mcp_servers.' + KEY + '-direct]') && text.includes('profile=direct') &&
          text.includes('omit_tools_from = ["code_mode", "deferred"]'), text.slice(0, 500));
      } else if (target === 'claude') {
        const json = JSON.parse(text);
        check('claude HTTP 条目按 Agent 隔离',
          json.mcpServers?.[KEY]?.type === 'http' && json.mcpServers[KEY].url === URL_BASE + '/mcp' &&
          json.mcpServers[KEY].headers?.Authorization === 'Bearer ' + token && !('agenthub' in json.mcpServers), json.mcpServers);
      } else {
        const json = JSON.parse(text);
        check('opencode remote 条目按 Agent 隔离',
          json.mcp?.[KEY]?.type === 'remote' && json.mcp[KEY].url === URL_BASE + '/mcp' &&
          json.mcp[KEY].headers?.Authorization === 'Bearer ' + token && !('agenthub' in json.mcp), json.mcp);
      }
      const second = run(['install', ...cliArgs, '--target', target], env);
      check(target + ' 重复写入退出码 0', second.status === 0, second.stderr);
      check(target + ' 重复写入内容不变', readConfig(target) === text, readConfig(target).slice(0, 200));
    }

    console.log('3) opencode --session-key 隔离');
    const alpha = run(['install', ...cliArgs, '--target', 'opencode', '--session-key', 'alpha'], env);
    check('session-key alpha 写入成功', alpha.status === 0, alpha.stderr);
    const beta = run(['install', ...cliArgs, '--target', 'opencode', '--session-key', 'beta'], env);
    check('session-key beta 写入成功', beta.status === 0, beta.stderr);
    const ocKeys = Object.keys(JSON.parse(readConfig('opencode')).mcp ?? {});
    check('两会话键并存', ocKeys.includes('quorum-alpha') && ocKeys.includes('quorum-beta'), ocKeys);

    console.log('4) uninstall / rollback');
    for (const target of TARGETS) {
      const beforeUninstall = readConfig(target);
      const rm = run(['uninstall', '--home', HOME, '--target', target], env);
      check(target + ' uninstall 退出码 0', rm.status === 0, rm.stderr);
      const afterUninstall = readConfig(target);
      check(target + ' uninstall 清掉配置', !afterUninstall.includes(token) && afterUninstall !== beforeUninstall, afterUninstall.slice(0, 200));
      const roll = run(['rollback', '--home', HOME, '--target', target], env);
      check(target + ' rollback 退出码 0', roll.status === 0, roll.stderr);
      check(target + ' rollback 恢复原内容', readConfig(target) === beforeUninstall, readConfig(target).slice(0, 200));
      check(target + ' 生成备份文件', !!latestBackup(target), configPath(target));
    }

    console.log('5) 老键清理');
    writeFileSync(configPath('claude'), JSON.stringify({ mcpServers: { agenthub: { type: 'http' } } }, null, 2));
    writeFileSync(configPath('opencode'), JSON.stringify({ mcp: { agenthub: { type: 'local' } } }, null, 2));
    run(['install', ...cliArgs, '--target', 'claude'], env);
    run(['install', ...cliArgs, '--target', 'opencode'], env);
    check('claude 清理旧 agenthub 键', !('agenthub' in JSON.parse(readConfig('claude')).mcpServers), readConfig('claude').slice(0, 200));
    check('opencode 清理旧 agenthub 键', !('agenthub' in JSON.parse(readConfig('opencode')).mcp), readConfig('opencode').slice(0, 200));
    run(['uninstall', '--home', HOME, '--target', 'claude'], env);
    check('claude uninstall 同时删除 quorum/agenthub',
      Object.keys(JSON.parse(readConfig('claude')).mcpServers ?? {}).length === 0, readConfig('claude').slice(0, 200));

    console.log('6) install --print 只预览不写');
    const printBefore = readConfig('claude');
    const printBackupBefore = latestBackup('claude');
    const printRun = run(['install', ...cliArgs, '--target', 'claude', '--print'], env);
    check('--print 退出码 0', printRun.status === 0, printRun.stderr);
    check('--print 提示仅预览未写入', printRun.stdout.includes('仅预览，未写入'), printRun.stdout.slice(0, 220));
    check('--print 不改动目标文件', readConfig('claude') === printBefore, readConfig('claude').slice(0, 200));
    check('--print 不产生新备份', latestBackup('claude') === printBackupBefore);
    assertNoToken('claude --print', printRun.stdout + printRun.stderr, token);

    await checkProfiles(token);
  } finally {
    serve.kill('SIGTERM');
  }
  console.log(failures === 0 ? '\nmcp-install-smoke: 全部通过' : '\nmcp-install-smoke: ' + failures + ' 项失败');
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err) => { console.error(err); process.exit(1); });
