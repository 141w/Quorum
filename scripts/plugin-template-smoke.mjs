#!/usr/bin/env node
/**
 * plugin-template-smoke：create-quorum-plugin 生成物冒烟。
 * 覆盖 status/probe 两种模板、plugin.json 结构、SDK 真实握手。
 */
import { spawn, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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

function runCli(args, cliPath = cli) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [cliPath, ...args], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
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
  mkdirSync(statusDir, { recursive: true });
  writeFileSync(join(statusDir, 'keep.txt'), 'keep');
  const r1 = await runCli([statusDir, '--id', 'status-demo', '--runtime', 'status-demo', '--force']);
  check('status 模板生成成功', r1.code === 0, r1.out);
  check('--force 保留无关文件', existsSync(join(statusDir, 'keep.txt')));
  const statusManifest = JSON.parse(readFileSync(join(statusDir, 'plugin.json'), 'utf8'));
  check('status 模板 manifest 合法', statusManifest.id === 'status-demo' && statusManifest.entry?.runtime === 'node' && statusManifest.capabilities.includes('status'), statusManifest);
  const pkg = JSON.parse(readFileSync(join(statusDir, 'package.json'), 'utf8'));
  check('status 模板声明本地 SDK file 依赖', typeof pkg.dependencies?.['@quorum/plugin-sdk'] === 'string' && pkg.dependencies['@quorum/plugin-sdk'].startsWith('file:'), pkg.dependencies);

  const install = spawnSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['install', '--ignore-scripts', '--no-audit', '--no-fund'], {
    cwd: statusDir,
    encoding: 'utf8',
    env: { ...process.env, npm_config_allow_scripts: '' },
  });
  check('本地 SDK file 依赖可 npm install', install.status === 0, install.stderr || install.stdout);
  const child = spawn(process.execPath, ['index.js'], { cwd: statusDir, stdio: ['pipe', 'pipe', 'pipe'] });
  const exited = new Promise((resolve) => child.once('exit', resolve));
  const lines = [];
  child.stdout.on('data', (c) => { lines.push(...String(c).split('\n').filter(Boolean)); });
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocol: 1, runtime: 'status-demo' } }) + '\n');
  await sleep(250);
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'status', params: { now: new Date().toISOString(), agents: [] } }) + '\n');
  await sleep(250);
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'shutdown' }) + '\n');
  await exited;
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
  const probeReadme = readFileSync(join(probeDir, 'README.md'), 'utf8');
  const probeEcho = probeReadme.match(/echo '([^']+)' > (~\/\.probe-demo\/session\.json)/);
  let probeStatus;
  try { probeStatus = probeEcho ? JSON.parse(probeEcho[1]).status : null; } catch { /* 由断言报告 */ }
  check('probe README 示例写入有效 JSON status', probeEcho?.[2] === probeManifest.probe.path && probeStatus === 'busy', probeEcho?.[1]);

  for (const [index, id] of ['../evil', 'bad/id', '.', '..', ''].entries()) {
    const invalidDir = join(dir, 'invalid-id-' + index);
    const invalid = await runCli([invalidDir, '--id', id]);
    check('拒绝非法原始 id ' + JSON.stringify(id), invalid.code !== 0 && !existsSync(join(invalidDir, 'plugin.json')), invalid.out);
  }
  for (const [index, runtime] of ['../evil', 'bad runtime', '.', '..', ''].entries()) {
    const invalidDir = join(dir, 'invalid-runtime-' + index);
    const invalid = await runCli([invalidDir, '--id', 'valid-id', '--runtime', runtime]);
    check('拒绝非法 runtime ' + JSON.stringify(runtime), invalid.code !== 0 && !existsSync(join(invalidDir, 'plugin.json')), invalid.out);
  }
  const missingIdDir = join(dir, 'missing-id');
  const missingId = await runCli([missingIdDir, '--id']);
  check('拒绝缺少值的 --id', missingId.code !== 0 && !existsSync(join(missingIdDir, 'plugin.json')), missingId.out);
  const missingRuntimeDir = join(dir, 'missing-runtime');
  const missingRuntime = await runCli([missingRuntimeDir, '--id', 'valid-id', '--runtime']);
  check('拒绝缺少值的 --runtime', missingRuntime.code !== 0 && !existsSync(join(missingRuntimeDir, 'plugin.json')), missingRuntime.out);

  const publishedCli = join(dir, 'published', 'create-quorum-plugin', 'dist', 'index.js');
  mkdirSync(join(publishedCli, '..'), { recursive: true });
  copyFileSync(cli, publishedCli);
  const publishedDir = join(dir, 'published-status');
  const r3 = await runCli([publishedDir, '--id', 'published-demo', '--runtime', 'published-demo'], publishedCli);
  check('发布布局脚手架生成成功', r3.code === 0, r3.out);
  const publishedPkg = JSON.parse(readFileSync(join(publishedDir, 'package.json'), 'utf8'));
  check('发布布局保留 registry SDK 依赖', publishedPkg.dependencies?.['@quorum/plugin-sdk'] === '^0.1.0', publishedPkg.dependencies);
} finally {
  rmSync(dir, { recursive: true, force: true });
}

if (failures > 0) { console.log('plugin-template-smoke: ' + failures + ' 项失败'); process.exit(1); }
console.log('plugin-template-smoke: 全部通过');
