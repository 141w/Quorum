#!/usr/bin/env node
/**
 * plugin-template-smoke：create-quorum-plugin 生成物冒烟。
 * 覆盖 status/probe 两种模板、plugin.json 结构、SDK 真实握手。
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const cli = join(root, 'packages', 'create-quorum-plugin', 'dist', 'index.js');
let failures = 0;
function check(name, cond, extra) {
  if (cond) console.log('  ok  ' + name);
  else { failures++; console.log('  FAIL ' + name + (extra !== undefined ? ' → ' + JSON.stringify(extra) : '')); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function runCli(args) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [cli, ...args], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    child.stdout.on('data', (c) => { out += c; });
    child.stderr.on('data', (c) => { out += c; });
    child.on('exit', (code) => resolve({ code, out }));
  });
}

if (!existsSync(cli)) { console.log('[plugin-template-smoke] 缺少构建产物，跳过'); process.exit(0); }

const dir = mkdtempSync(join(tmpdir(), 'quorum-template-'));
try {
  const statusDir = join(dir, 'status-demo');
  const r1 = await runCli([statusDir, '--id', 'status-demo', '--runtime', 'status-demo']);
  check('status 模板生成成功', r1.code === 0, r1.out);
  const statusManifest = JSON.parse(readFileSync(join(statusDir, 'plugin.json'), 'utf8'));
  check('status 模板 manifest 合法', statusManifest.id === 'status-demo' && statusManifest.entry?.runtime === 'node' && statusManifest.capabilities.includes('status'), statusManifest);
  const pkg = JSON.parse(readFileSync(join(statusDir, 'package.json'), 'utf8'));
  check('status 模板声明 SDK 依赖', pkg.dependencies?.['@quorum/plugin-sdk'] === '^0.1.0', pkg.dependencies);

  // 用本地 SDK 包模拟 npm install 后的 node_modules
  mkdirSync(join(statusDir, 'node_modules', '@quorum'), { recursive: true });
  symlinkSync(join(root, 'packages', 'plugin-sdk'), join(statusDir, 'node_modules', '@quorum', 'plugin-sdk'), 'dir');
  const child = spawn(process.execPath, ['index.js'], { cwd: statusDir, stdio: ['pipe', 'pipe', 'pipe'] });
  const lines = [];
  child.stdout.on('data', (c) => { lines.push(...String(c).split('\n').filter(Boolean)); });
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocol: 1, runtime: 'status-demo' } }) + '\n');
  await sleep(250);
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'status', params: { now: new Date().toISOString(), agents: [] } }) + '\n');
  await sleep(250);
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'shutdown' }) + '\n');
  await new Promise((resolve) => child.on('exit', resolve));
  const parsed = lines.map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  check('SDK 真实 initialize 握手', parsed.some((m) => m.id === 1 && m.result?.protocol === 1 && m.result?.runtime === 'status-demo'), parsed);
  check('SDK status 默认返回 null', parsed.some((m) => m.id === 2 && m.result === null), parsed);
  check('SDK shutdown 后退出', parsed.some((m) => m.id === 3), parsed);

  const probeDir = join(dir, 'probe-demo');
  const r2 = await runCli([probeDir, '--id', 'probe-demo', '--template', 'probe']);
  check('probe 模板生成成功', r2.code === 0, r2.out);
  const probeManifest = JSON.parse(readFileSync(join(probeDir, 'plugin.json'), 'utf8'));
  check('probe 模板无 entry、有 probe', !probeManifest.entry && probeManifest.probe?.kind === 'json', probeManifest);
  check('probe 路径在 permissions.fs 内', probeManifest.probe.path === '~/.probe-demo/session.json' && probeManifest.permissions.fs.includes('~/.probe-demo'), probeManifest);
} finally {
  rmSync(dir, { recursive: true, force: true });
}

if (failures > 0) { console.log('plugin-template-smoke: ' + failures + ' 项失败'); process.exit(1); }
console.log('plugin-template-smoke: 全部通过');
