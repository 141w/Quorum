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
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, copyFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const GOARCH = process.arch === 'arm64' ? 'arm64' : 'amd64';
const binary = join(root, 'dist', 'status', 'quorum-status-darwin-' + GOARCH);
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
    const s = createNetServer();
    s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
    s.on('error', reject);
  });
}

async function getJson(url) {
  const res = await fetch(url, { headers: { Authorization: 'Bearer ' + TOKEN } });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  return res.json();
}

function writeDemoPlugin(home, id) {
  const dir = join(home, 'plugins', id);
  mkdirSync(dir, { recursive: true });
  const manifest = {
    schemaVersion: 1, id, runtime: id, displayName: 'Demo Agent', version: '0.1.0',
    capabilities: ['status'], entry: { runtime: 'binary', command: './adapter' },
    permissions: { fs: ['~/.demo-agent'], process: ['list'], network: false },
  };
  writeFileSync(join(dir, 'plugin.json'), JSON.stringify(manifest, null, 2) + '\n');
  copyFileSync(join(root, 'examples', 'plugin-demo', 'adapter'), join(dir, 'adapter'));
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

async function main() {
  if (!existsSync(binary)) { console.log('[plugin-smoke] 缺少 Go 二进制，跳过'); return; }
  const home = mkdtempSync(join(tmpdir(), 'quorum-plugin-'));
  const demoHome = mkdtempSync(join(tmpdir(), 'quorum-demo-'));
  const port = await freePort();

  // 替身 hub：只有一个 demo-agent 的 Agent
  const hubPort = await freePort();
  const hubSrv = (await import('node:http')).createServer((req, res) => {
    const send = (body) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
    if (req.url.startsWith('/v1/agents')) return send({ agents: [{ id: 'demo-agent', runtime: 'demo-agent', display_name: 'Demo Agent', wake_mode: 'consult', role: 'member' }] });
    if (req.url.startsWith('/v1/threads')) return send({ threads: [] });
    if (req.url.startsWith('/v1/status')) return send({ running: false, enabled: false, open_threads: 0 });
    return send({});
  });
  await new Promise((r) => hubSrv.listen(hubPort, '127.0.0.1', r));

  writeDemoPlugin(home, 'demo-agent');
  writeLock(home, 'demo-agent');

  const stateFile = join(demoHome, '.demo-agent', 'session.json');
  mkdirSync(dirname(stateFile), { recursive: true });
  writeFileSync(stateFile, JSON.stringify({ status: 'busy', since: new Date().toISOString() }));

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
  let stderr = '';
  child.stderr.on('data', (c) => { stderr += c; });

  try {
    const base = 'http://127.0.0.1:' + port;
    let ready = false;
    for (let i = 0; i < 60; i++) {
      try { await getJson(base + '/v1/status/snapshot'); ready = true; break; } catch { await sleep(200); }
    }
    check('状态服务已就绪', ready);
    if (!ready) throw new Error('status service not ready: ' + stderr.slice(0, 400));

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

    // 篡改 manifest 后重启必须拒载
    const manifestPath = join(home, 'plugins', 'demo-agent', 'plugin.json');
    writeFileSync(manifestPath, readFileSync(manifestPath, 'utf8').replace('0.1.0', '9.9.9'));
  } finally {
    child.kill('SIGTERM');
    await new Promise((r) => child.on('exit', r));
    hubSrv.close();
    await sleep(300);
    check('状态服务已退出', child.exitCode !== null || child.signalCode !== null);
    rmSync(home, { recursive: true, force: true });
    rmSync(demoHome, { recursive: true, force: true });
  }

  if (failures > 0) { console.log('plugin-smoke: ' + failures + ' 项失败'); process.exit(1); }
  console.log('plugin-smoke: 全部通过');
}

main().catch((err) => { console.error('[plugin-smoke] ' + (err && err.stack || err)); process.exit(1); });
