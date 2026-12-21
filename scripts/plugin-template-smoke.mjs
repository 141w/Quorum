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
const children = new Set();

function startPlugin(args, cwd) {
  const child = spawn(process.execPath, args, { cwd, stdio: ['pipe', 'pipe', 'pipe'] });
  children.add(child);
  child.once('exit', () => children.delete(child));
  const responses = [];
  let buffered = '';
  let stderr = '';
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk) => {
    buffered += chunk;
    let newline;
    while ((newline = buffered.indexOf('\n')) >= 0) {
      const line = buffered.slice(0, newline).trim();
      buffered = buffered.slice(newline + 1);
      if (!line) continue;
      try { responses.push(JSON.parse(line)); } catch { responses.push(null); }
    }
  });
  child.stderr.on('data', (chunk) => { stderr += chunk; });
  child.stdin.on('error', () => {});
  const exited = new Promise((resolve) => child.once('exit', (code, signal) => resolve({ code, signal })));
  return {
    child,
    responses,
    exited,
    get stderr() { return stderr; },
    send(message) { child.stdin.write(JSON.stringify(message) + '\n'); },
    raw(line) { child.stdin.write(line + '\n'); },
  };
}

async function waitFor(plugin, predicate, timeoutMs = 3000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const found = plugin.responses.find(predicate);
    if (found) return found;
    if (plugin.child.exitCode !== null || plugin.child.signalCode !== null) return null;
    await sleep(10);
  }
  plugin.child.kill('SIGKILL');
  return null;
}

async function waitForExit(plugin, timeoutMs = 3000) {
  let timer;
  const result = await Promise.race([
    plugin.exited,
    new Promise((resolve) => { timer = setTimeout(() => resolve(null), timeoutMs); }),
  ]);
  clearTimeout(timer);
  if (!result) plugin.child.kill('SIGKILL');
  return result;
}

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
  check('status 模板声明 engines.protocol = 1', statusManifest.engines?.protocol === 1, statusManifest.engines);
  const pkg = JSON.parse(readFileSync(join(statusDir, 'package.json'), 'utf8'));
  check('status 模板声明本地 SDK file 依赖', typeof pkg.dependencies?.['@quorum/plugin-sdk'] === 'string' && pkg.dependencies['@quorum/plugin-sdk'].startsWith('file:'), pkg.dependencies);

  const install = spawnSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['install', '--ignore-scripts', '--no-audit', '--no-fund'], {
    cwd: statusDir,
    encoding: 'utf8',
    env: { ...process.env, npm_config_allow_scripts: '' },
  });
  check('本地 SDK file 依赖可 npm install', install.status === 0, install.stderr || install.stdout);
  const plugin = startPlugin(['index.js'], statusDir);
  plugin.send({ jsonrpc: '2.0', id: 90, method: 'status', params: { agents: [] } });
  const beforeInitialize = await waitFor(plugin, (m) => m?.id === 90);
  check('SDK initialize 前拒绝 status', beforeInitialize?.error?.code === -32002, beforeInitialize);

  for (const [raw, code] of [['not-json', -32700], ['null', -32600], ['42', -32600], ['"text"', -32600], ['[]', -32600]]) {
    const count = plugin.responses.length + 1;
    plugin.raw(raw);
    await waitFor(plugin, () => plugin.responses.length >= count);
    const response = plugin.responses[count - 1];
    check('SDK 畸形输入返回 ' + code + ': ' + raw, response?.error?.code === code, response);
  }

  plugin.send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocol: 1, runtime: 'status-demo' } });
  const initialized = await waitFor(plugin, (m) => m?.id === 1);
  check('SDK 真实 initialize 握手', initialized?.result?.protocol === 1 && initialized?.result?.runtime === 'status-demo', initialized);
  plugin.send({ jsonrpc: '2.0', id: 91, method: 'status', params: 42 });
  const invalidParams = await waitFor(plugin, (m) => m?.id === 91);
  check('SDK 拒绝 primitive params', invalidParams?.error?.code === -32602, invalidParams);
  plugin.send({ jsonrpc: '2.0', id: 2, method: 'status', params: { now: new Date().toISOString(), agents: [] } });
  const status = await waitFor(plugin, (m) => m?.id === 2);
  check('SDK status 默认返回 null', status?.result === null, status);
  plugin.send({ jsonrpc: '2.0', id: 3, method: 'shutdown' });
  const shutdown = await waitFor(plugin, (m) => m?.id === 3);
  const exit = await waitForExit(plugin);
  check('SDK shutdown 后退出', shutdown?.result !== undefined && exit?.code === 0, { shutdown, exit, stderr: plugin.stderr });

  const orderingPath = join(statusDir, 'ordering.js');
  writeFileSync(orderingPath, [
    "import { runPlugin } from '@quorum/plugin-sdk';",
    'runPlugin({',
    "  runtime: 'ordering',",
    '  async status({ agents }) {',
    "    if (agents.some((agent) => agent.id === 'slow')) await new Promise((resolve) => setTimeout(resolve, 150));",
    "    return { state: agents.some((agent) => agent.id === 'slow') ? 'busy' : 'idle' };",
    '  },',
    '});',
    '',
  ].join('\n'));
  const ordered = startPlugin(['ordering.js'], statusDir);
  ordered.send({ jsonrpc: '2.0', id: 10, method: 'initialize', params: { protocol: 1, runtime: 'ordering' } });
  ordered.send({ jsonrpc: '2.0', id: 11, method: 'status', params: { now: new Date().toISOString(), agents: [{ id: 'slow' }] } });
  ordered.send({ jsonrpc: '2.0', id: 12, method: 'status', params: { now: new Date().toISOString(), agents: [] } });
  ordered.send({ jsonrpc: '2.0', id: 13, method: 'shutdown' });
  for (const id of [10, 11, 12, 13]) await waitFor(ordered, (m) => m?.id === id);
  const orderedExit = await waitForExit(ordered);
  check('SDK 按到达顺序串行处理并排出响应', JSON.stringify(ordered.responses.map((m) => m?.id)) === JSON.stringify([10, 11, 12, 13]), ordered.responses);
  check('SDK shutdown 前排空慢 status', ordered.responses.find((m) => m?.id === 11)?.result?.state === 'busy' && orderedExit?.code === 0, { responses: ordered.responses, exit: orderedExit, stderr: ordered.stderr });

  const probeDir = join(dir, 'probe-demo');
  const r2 = await runCli([probeDir, '--id', 'probe-demo', '--template', 'probe']);
  check('probe 模板生成成功', r2.code === 0, r2.out);
  const probeManifest = JSON.parse(readFileSync(join(probeDir, 'plugin.json'), 'utf8'));
  check('probe 模板无 entry、有 probe', !probeManifest.entry && probeManifest.probe?.kind === 'json', probeManifest);
  check('probe 模板声明 engines.protocol = 1', probeManifest.engines?.protocol === 1, probeManifest.engines);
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
  const forceFirstDir = join(dir, 'force-first');
  const forceFirst = await runCli(['--force', forceFirstDir, '--id', 'force-first']);
  check('--force 放在目录前仍生成到指定目录', forceFirst.code === 0 && existsSync(join(forceFirstDir, 'plugin.json')), forceFirst.out);
  for (const [index, template] of ['prob', 'PROBE', '', 'status probe'].entries()) {
    const badTemplateDir = join(dir, 'bad-template-' + index);
    const badTemplate = await runCli([badTemplateDir, '--id', 'valid-id', '--template', template]);
    check('拒绝未知 --template ' + JSON.stringify(template), badTemplate.code !== 0 && !existsSync(join(badTemplateDir, 'plugin.json')), badTemplate.out);
  }
  const missingTemplateDir = join(dir, 'missing-template');
  const missingTemplate = await runCli([missingTemplateDir, '--id', 'valid-id', '--template']);
  check('拒绝缺少值的 --template', missingTemplate.code !== 0 && !existsSync(join(missingTemplateDir, 'plugin.json')), missingTemplate.out);
  const emptyNameDir = join(dir, 'empty-name');
  const emptyName = await runCli([emptyNameDir, '--id', 'empty-name', '--name', '   ']);
  check('拒绝空白 displayName', emptyName.code !== 0 && !existsSync(join(emptyNameDir, 'plugin.json')), emptyName.out);
  for (const [index, id] of ['.foo', '_foo', '-foo'].entries()) {
    const invalidDir = join(dir, 'invalid-prefix-' + index);
    const invalid = await runCli([invalidDir, '--id', id]);
    check('拒绝非法前缀 id ' + JSON.stringify(id), invalid.code !== 0 && !existsSync(join(invalidDir, 'plugin.json')), invalid.out);
  }

  const publishedCli = join(dir, 'published', 'create-quorum-plugin', 'dist', 'index.js');
  mkdirSync(join(publishedCli, '..'), { recursive: true });
  copyFileSync(cli, publishedCli);
  const publishedDir = join(dir, 'published-status');
  const r3 = await runCli([publishedDir, '--id', 'published-demo', '--runtime', 'published-demo'], publishedCli);
  check('发布布局脚手架生成成功', r3.code === 0, r3.out);
  const publishedPkg = JSON.parse(readFileSync(join(publishedDir, 'package.json'), 'utf8'));
  check('发布布局保留 registry SDK 依赖', publishedPkg.dependencies?.['@quorum/plugin-sdk'] === '^0.1.0', publishedPkg.dependencies);
} finally {
  for (const child of children) child.kill('SIGKILL');
  rmSync(dir, { recursive: true, force: true });
}

if (failures > 0) { console.log('plugin-template-smoke: ' + failures + ' 项失败'); process.exit(1); }
console.log('plugin-template-smoke: 全部通过');
