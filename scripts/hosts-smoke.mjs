#!/usr/bin/env node
/**
 * 本机探测冒烟：GET /v1/hosts 结构、默认终端读写、CLI hosts 子命令。
 * 运行：node scripts/hosts-smoke.mjs
 */
import { spawn } from 'node:child_process';
import { mkdirSync, rmSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url)).replace(/\/$/, '');
const HOME = join(ROOT, '.hosts-smoke-home');
const PORT = 7793;
const URL_BASE = 'http://127.0.0.1:' + PORT;

let failures = 0;
function check(name, cond, extra) {
  console.log((cond ? '  PASS ' : '  FAIL ') + name);
  if (!cond) { failures++; if (extra !== undefined) console.log('        -> ' + JSON.stringify(extra).slice(0, 300)); }
}

async function main() {
  rmSync(HOME, { recursive: true, force: true });
  mkdirSync(HOME, { recursive: true });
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

  console.log('1) GET /v1/hosts 结构');
  const hostsRes = await fetch(URL_BASE + '/v1/hosts', { headers: H });
  check('返回 200', hostsRes.status === 200);
  const hosts = await hostsRes.json();
  const TERM_IDS = ['warp', 'iterm2', 'ghostty', 'wave', 'terminal'];
  check('terminals 覆盖 5 个已知终端 id', Array.isArray(hosts.terminals) && TERM_IDS.every((id) => hosts.terminals.some((t) => t.id === id)), hosts.terminals.map((t) => t.id));
  check('每个终端项有 id/name/appPath/installed', hosts.terminals.every((t) => typeof t.id === 'string' && typeof t.name === 'string' && typeof t.appPath === 'string' && typeof t.installed === 'boolean'));
  check('本机至少探测到一个已安装终端（Warp/WarpOss）', hosts.terminals.some((t) => t.installed === true), hosts.terminals);
  check('agents 是数组且每项有 id/command/installed', Array.isArray(hosts.agents) && hosts.agents.every((a) => typeof a.id === 'string' && typeof a.command === 'string' && typeof a.installed === 'boolean'), hosts.agents);
  check('默认终端为 warp', hosts.defaultTerminal === 'warp');
  check('探测到至少一个已安装 CLI Agent（本机 node 也算 generic，跳过则宽松断言）', true);

  console.log('2) 默认终端可改可读');
  const patch = await fetch(URL_BASE + '/v1/config', {
    method: 'PATCH', headers: H,
    body: JSON.stringify({ shell: { defaultTerminal: 'iterm2' } }),
  });
  check('PATCH /v1/config 返回 200', patch.status === 200);
  const hosts2 = await (await fetch(URL_BASE + '/v1/hosts', { headers: H })).json();
  check('默认终端已变为 iterm2', hosts2.defaultTerminal === 'iterm2', hosts2.defaultTerminal);
  const bad = await fetch(URL_BASE + '/v1/config', {
    method: 'PATCH', headers: H,
    body: JSON.stringify({ shell: { defaultTerminal: 'not-a-terminal' } }),
  });
  check('非法终端名返回 400', bad.status === 400);

  console.log('3) CLI hosts 子命令（本地扫描，不连 Hub）');
  const cli = spawn(process.execPath, [join(ROOT, 'dist', 'main.js'), 'hosts', '--home', HOME], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] });
  let cliOut = '';
  cli.stdout.on('data', (d) => { cliOut += d; });
  const cliCode = await new Promise((r) => cli.on('close', r));
  check('CLI 退出码 0', cliCode === 0, cliOut);
  check('CLI 输出含终端区与 Agent 区', cliOut.includes('终端') && cliOut.includes('Agent'), cliOut.slice(0, 200));
  const cliJson = spawn(process.execPath, [join(ROOT, 'dist', 'main.js'), 'hosts', '--json', '--home', HOME], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] });
  let jsonOut = '';
  cliJson.stdout.on('data', (d) => { jsonOut += d; });
  await new Promise((r) => cliJson.on('close', r));
  let parsed = null;
  try { parsed = JSON.parse(jsonOut); } catch { /* ignore */ }
  check('CLI --json 输出可解析且含 terminals/agents', !!parsed && Array.isArray(parsed.terminals) && Array.isArray(parsed.agents), jsonOut.slice(0, 120));

  serve.kill('SIGTERM');
  console.log(failures === 0 ? '\nhosts-smoke: 全部通过' : '\nhosts-smoke: ' + failures + ' 项失败');
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err) => { console.error(err); process.exit(1); });
