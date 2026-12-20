#!/usr/bin/env node
/**
 * plugin-smoke：插件链路端到端冒烟。
 *
 * 覆盖：
 *   - plugin.json 校验与 plugins-lock.json 信任锁（0600）
 *   - 未信任 / 篡改后拒载
 *   - sidecar 握手 + status 轮询 → 快照里出现 busy
 *   - idle 后回落
 *   - 退出无孤儿进程
 */
import { spawn } from 'node:child_process';
import { createServer as createNetServer } from 'node:net';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const GOARCH = ({ x64: 'amd64', arm64: 'arm64', ia32: '386', arm: 'arm' })[process.arch] ?? process.arch;
const binary = join(root, 'dist', 'status', 'quorum-status-' + process.platform + '-' + GOARCH + (process.platform === 'win32' ? '.exe' : ''));
const TOKEN = 'stubtok_plugin_smoke';

let failures = 0;
function check(name, cond, extra) {
  if (cond) console.log('  ok  ' + name);
  else { failures++; console.log('  FAIL ' + name + (extra !== undefined ? ' → ' + JSON.stringify(extra) : '')); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sha = (p) => createHash('sha256').update(readFileSync(p)).digest('hex');

function freePort() {
  return new Promise((resolve, reject) => {
    const server = createNetServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      server.close((err) => err ? reject(err) : resolve(port));
    });
  });
}

function pidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch { return false; }
}

function waitExit(child, timeoutMs) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return Promise.resolve(true);
  return new Promise((resolve) => {
    const done = () => { clearTimeout(timer); child.off('close', done); resolve(true); };
    const timer = setTimeout(() => { child.off('close', done); resolve(false); }, timeoutMs);
    child.once('close', done);
  });
}

async function stopStatus(child) {
  if (!child) return null;
  if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
  let exited = await waitExit(child, 3000);
  if (!exited) {
    child.kill('SIGKILL');
    exited = await waitExit(child, 1000);
  }
  return { exited, code: child.exitCode, signal: child.signalCode };
}

async function getJson(url) {
  const res = await fetch(url, { headers: { Authorization: 'Bearer ' + TOKEN } });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  return res.json();
}

async function waitReady(base, child) {
  for (let i = 0; i < 60; i++) {
    if (child.exitCode !== null || child.signalCode !== null) return false;
    try { await getJson(base + '/v1/status/snapshot'); return true; } catch { await sleep(200); }
  }
  return false;
}

const ADAPTER = [
  "const fs = require('node:fs');",
  "const path = require('node:path');",
  "const readline = require('node:readline');",
  "const dir = path.join(process.env.HOME, '.demo-agent');",
  "const statePath = path.join(dir, 'session.json');",
  "const pidPath = path.join(dir, 'sidecar.pid');",
  "fs.mkdirSync(dir, { recursive: true });",
  "fs.writeFileSync(pidPath, String(process.pid));",
  "const reply = (msg, result) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result }) + '\\n');",
  "const rl = readline.createInterface({ input: process.stdin });",
  "rl.on('line', (line) => {",
  "  try {",
  "    const msg = JSON.parse(line);",
  "    if (msg.method === 'initialize') reply(msg, { protocol: 1, runtime: 'demo-agent', capabilities: ['status'] });",
  "    else if (msg.method === 'status') {",
  "      let state = null;",
  "      try { state = JSON.parse(fs.readFileSync(statePath, 'utf8')); } catch {}",
  "      const valid = state && ['busy', 'waiting', 'idle'].includes(state.status);",
  "      reply(msg, valid ? { state: state.status, ...(state.since ? { since: state.since } : {}) } : null);",
  "    } else if (msg.method === 'shutdown') { reply(msg, {}); setTimeout(() => process.exit(0), 20); }",
  "  } catch {}",
  "});",
].join('\n');

function writeDemoPlugin(home, id) {
  const dir = join(home, 'plugins', id);
  mkdirSync(dir, { recursive: true });
  const manifest = {
    schemaVersion: 1, id, runtime: id, displayName: 'Demo Agent', version: '0.1.0',
    capabilities: ['status'], entry: { runtime: 'node', command: './adapter' },
    permissions: { fs: ['~/.demo-agent'], process: ['list'], network: false },
  };
  writeFileSync(join(dir, 'plugin.json'), JSON.stringify(manifest, null, 2) + '\n');
  writeFileSync(join(dir, 'adapter'), ADAPTER);
  chmodSync(join(dir, 'adapter'), 0o755);
  return dir;
}

function writeLock(home, id) {
  const dir = join(home, 'plugins', id);
  const lock = {
    version: 1,
    plugins: [{
      id, version: '0.1.0',
      manifestSha256: sha(join(dir, 'plugin.json')),
      entrySha256: sha(join(dir, 'adapter')),
      permissions: { fs: ['~/.demo-agent'], process: ['list'], network: false },
      order: 0,
    }],
  };
  writeFileSync(join(home, 'plugins-lock.json'), JSON.stringify(lock, null, 2) + '\n', { mode: 0o600 });
  chmodSync(join(home, 'plugins-lock.json'), 0o600);
}

function startStatus(home, demoHome, port, hubPort) {
  const child = spawn(binary, ['-port', String(port)], {
    env: {
      ...process.env,
      AGENT_HUB_HOME: home,
      AGENT_HUB_URL: 'http://127.0.0.1:' + hubPort,
      AGENT_HUB_TOKEN: TOKEN,
      HOME: demoHome,
      QUORUM_STATUS_DONE_WINDOW_S: '600',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stderrText = '';
  child.stderr.on('data', (c) => { child.stderrText += c; });
  child.on('error', (err) => { child.stderrText += String(err); });
  return child;
}

async function closeServer(server) {
  if (!server.listening) return;
  await new Promise((resolve) => {
    server.close(resolve);
    server.closeAllConnections?.();
  });
}

async function main() {
  if (!existsSync(binary)) { console.log('[plugin-smoke] 缺少当前平台二进制，跳过: ' + binary); return; }
  const port = await freePort();
  const hubPort = await freePort();
  const home = mkdtempSync(join(tmpdir(), 'quorum-plugin-'));
  const demoHome = mkdtempSync(join(tmpdir(), 'quorum-demo-'));
  let child = null;
  let sidecarPid = null;
  const pidPath = join(demoHome, '.demo-agent', 'sidecar.pid');
  const killSidecar = () => {
    try { const pid = Number(readFileSync(pidPath, 'utf8')); if (pidAlive(pid)) process.kill(pid, 'SIGKILL'); } catch {}
  };

  // 替身 hub：只有一个 demo-agent 的 Agent
  const hubSrv = (await import('node:http')).createServer((req, res) => {
    const send = (body) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
    if (req.url.startsWith('/v1/agents')) return send({ agents: [{ id: 'demo-agent', runtime: 'demo-agent', display_name: 'Demo Agent', wake_mode: 'consult', role: 'member' }] });
    if (req.url.startsWith('/v1/threads')) return send({ threads: [] });
    if (req.url.startsWith('/v1/status')) return send({ running: false, enabled: false, open_threads: 0 });
    return send({});
  });

  try {
    await new Promise((resolve, reject) => { hubSrv.once('error', reject); hubSrv.listen(hubPort, '127.0.0.1', resolve); });
    writeDemoPlugin(home, 'demo-agent');
    writeLock(home, 'demo-agent');

    const stateFile = join(demoHome, '.demo-agent', 'session.json');
    mkdirSync(dirname(stateFile), { recursive: true });
    writeFileSync(stateFile, JSON.stringify({ status: 'busy', since: new Date().toISOString() }));

    const base = 'http://127.0.0.1:' + port;
    child = startStatus(home, demoHome, port, hubPort);
    const ready = await waitReady(base, child);
    check('状态服务已就绪', ready);
    if (!ready) throw new Error('status service not ready: ' + child.stderrText.slice(0, 400));

    for (let i = 0; i < 40; i++) {
      try { sidecarPid = Number(readFileSync(pidPath, 'utf8')); } catch {}
      if (pidAlive(sidecarPid)) break;
      await sleep(200);
    }
    check('捕获插件 sidecar PID', pidAlive(sidecarPid), sidecarPid);

    let state = '';
    for (let i = 0; i < 40; i++) {
      const snap = await getJson(base + '/v1/status/snapshot');
      const agent = (snap.agents || []).find((a) => a.runtime === 'demo-agent');
      if (agent && agent.state === 'busy') { state = 'busy'; break; }
      await sleep(200);
    }
    check('插件 busy 反映到快照', state === 'busy', state);

    writeFileSync(stateFile, JSON.stringify({ status: 'idle' }));
    let idle = false;
    for (let i = 0; i < 50; i++) {
      const snap = await getJson(base + '/v1/status/snapshot');
      const agent = (snap.agents || []).find((a) => a.runtime === 'demo-agent');
      if (agent && agent.state !== 'busy') { idle = true; break; }
      await sleep(200);
    }
    check('插件 idle 后回落', idle);

    const stopped = await stopStatus(child);
    child = null;
    check('状态服务已退出', stopped.exited, stopped);
    const orphanDeadline = Date.now() + 2500;
    while (pidAlive(sidecarPid) && Date.now() < orphanDeadline) await sleep(100);
    check('插件 sidecar 无孤儿进程', !pidAlive(sidecarPid), sidecarPid);

    // 篡改 manifest 后重启必须拒载；state 仍为 busy，若误载会重新覆盖快照。
    const manifestPath = join(home, 'plugins', 'demo-agent', 'plugin.json');
    writeFileSync(manifestPath, readFileSync(manifestPath, 'utf8').replace('0.1.0', '9.9.9'));
    child = startStatus(home, demoHome, port, hubPort);
    const restarted = await waitReady(base, child);
    check('篡改后状态服务重启就绪', restarted);
    if (!restarted) throw new Error('restarted status service not ready: ' + child.stderrText.slice(0, 400));
    const rejectDeadline = Date.now() + 6000;
    let rejected = true;
    while (Date.now() < rejectDeadline) {
      const snap = await getJson(base + '/v1/status/snapshot');
      const agent = (snap.agents || []).find((a) => a.runtime === 'demo-agent');
      if (agent?.state === 'busy') { rejected = false; break; }
      await sleep(250);
    }
    check('篡改 manifest 重启后拒载', rejected);
    let currentPid = '';
    try { currentPid = readFileSync(pidPath, 'utf8'); } catch {}
    check('拒载后未启动新 sidecar', currentPid === String(sidecarPid), currentPid);
  } finally {
    const stopped = await stopStatus(child);
    if (child && !stopped?.exited) check('状态服务最终退出', false, stopped);
    killSidecar();
    await closeServer(hubSrv);
    rmSync(home, { recursive: true, force: true });
    rmSync(demoHome, { recursive: true, force: true });
  }

  if (failures > 0) { console.log('plugin-smoke: ' + failures + ' 项失败'); process.exitCode = 1; return; }
  console.log('plugin-smoke: 全部通过');
}

main().catch((err) => { console.error('[plugin-smoke] ' + (err && err.stack || err)); process.exitCode = 1; });
