#!/usr/bin/env node
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { createHash } = require('node:crypto');
const Module = require('node:module');

const root = join(__dirname, '..', '..');
const dist = join(root, 'shell', 'dist-electron', 'main');
const meta = require(join(dist, 'plugin-meta.js'));
const sha = (path) => createHash('sha256').update(require('node:fs').readFileSync(path)).digest('hex');

function pluginFixture(manifest, entry) {
  const home = mkdtempSync(join(tmpdir(), 'quorum-shell-runtime-'));
  const dir = join(home, 'plugins', manifest.id);
  mkdirSync(dir, { recursive: true });
  const manifestPath = join(dir, 'plugin.json');
  writeFileSync(manifestPath, JSON.stringify(manifest));
  if (entry) writeFileSync(join(dir, entry.path), entry.body);
  const lock = { version: 1, plugins: [{
    id: manifest.id, version: manifest.version,
    manifestSha256: sha(manifestPath),
    entrySha256: entry ? sha(join(dir, entry.path)) : '',
    webUrl: manifest.native?.web?.url ?? '',
  }] };
  const lockPath = join(home, 'plugins-lock.json');
  writeFileSync(lockPath, JSON.stringify(lock), { mode: 0o600 });
  chmodSync(lockPath, 0o600);
  return { home, dir, manifestPath, lockPath };
}

async function main() {
  const fixtures = [];
  const previousHome = process.env.AGENT_HUB_HOME;
  const originalLoad = Module._load;
  try {
    const base = { schemaVersion: 1, runtime: 'demo', version: '1.0.0', capabilities: ['ui'] };
    const locked = pluginFixture({ ...base, id: 'lock-demo' });
    fixtures.push(locked.home);
    assert.equal(meta.loadTrustedPlugins(locked.home).length, 1);
    chmodSync(locked.lockPath, 0o644);
    assert.equal(meta.loadTrustedPlugins(locked.home).length, 0, 'group/other-readable lock must be rejected');
    chmodSync(locked.lockPath, 0o600);
    assert.equal(meta.loadTrustedPlugins(locked.home).length, 1);

    const missingEntry = pluginFixture({
      ...base, id: 'missing-entry', entry: { runtime: 'node', targets: { ['other-' + process.platform]: 'entry.txt' } },
    }, { path: 'entry.txt', body: 'entry' });
    fixtures.push(missingEntry.home);
    assert.equal(meta.loadTrustedPlugins(missingEntry.home).length, 0, 'declared entry without current-platform path must be rejected');

    const origins = meta.pluginWebOrigins([
      { web: { url: 'https://example.com:8443/chat' } },
      { web: { url: 'https://example.com:443/chat' } },
      { web: { url: 'https://user:pass@example.com/chat' } },
      { web: { url: 'http://example.com/chat' } },
    ]);
    assert.deepEqual([...origins].sort(), ['https://example.com', 'https://example.com:8443']);

    const handlers = new Map();
    const electron = {
      app: {}, BrowserWindow: {}, clipboard: {}, dialog: {}, shell: {},
      Notification: { isSupported: () => false },
      ipcMain: { handle: (name, fn) => handlers.set(name, fn) },
    };
    let screenshotDestroyed = false;
    const https = {
      request(_url, _options, onResponse) {
        const req = new EventEmitter();
        req.destroy = (error) => { screenshotDestroyed = true; req.emit('error', error); };
        req.end = () => {
          const res = new EventEmitter();
          res.statusCode = 200;
          res.headers = { 'content-type': 'image/png' };
          onResponse(res);
          res.emit('data', Buffer.alloc(2 * 1024 * 1024 + 1));
          res.emit('end');
        };
        return req;
      },
    };
    Module._load = function (request, parent, isMain) {
      if (request === 'electron') return electron;
      if (request === 'node:https') return https;
      return originalLoad.call(this, request, parent, isMain);
    };
    const hostGuard = require(join(dist, 'host-guard.js'));
    const originalResolve = hostGuard.resolvePublicHost;
    hostGuard.resolvePublicHost = async () => [{ address: '93.184.216.34', family: 4 }];
    const { registerIpc } = require(join(dist, 'ipc.js'));
    Module._load = originalLoad;

    const descriptor = {
      ok: true, mode: 'web-session', threadId: 'thread-1', agentId: 'real-agent',
      runtime: 'dsh', webUrl: 'https://chat.deepseek.com/',
    };
    const hub = { getThreadAttachDescriptor: async () => descriptor };
    let opened;
    const webPane = { open: async (agentId, url) => { opened = { agentId, url }; return {}; } };
    let desktopKey;
    const desktopPane = {
      getApps: () => ({ 'real-desktop': {}, 'renderer-agent': {} }),
      openDesktopSession: async (key) => { desktopKey = key; return { ok: true }; },
    };
    registerIpc(hub, () => webPane, () => desktopPane, () => null);
    const attach = handlers.get('shell:attachAgentSession');
    await attach({}, { threadId: 'thread-1', agentId: 'renderer-agent', surface: 'web' });
    assert.equal(opened.agentId, 'real-agent', 'web routing must use Hub agentId');

    descriptor.mode = 'desktop-manual';
    descriptor.desktop = { desktopKey: 'real-desktop' };
    delete descriptor.webUrl;
    await attach({}, { threadId: 'thread-1', agentId: 'renderer-agent', surface: 'desktop' });
    assert.equal(desktopKey, 'real-desktop', 'desktop routing must use Hub desktopKey');

    delete descriptor.agentId;
    const missingAgent = await attach({}, { threadId: 'thread-1', agentId: 'renderer-agent', surface: 'desktop' });
    assert.equal(missingAgent.mode, 'detail');

    process.env.AGENT_HUB_HOME = locked.home;
    const screenshot = await handlers.get('shell:plugin-screenshot')({}, 'https://example.com/large.png');
    assert.equal(screenshot, '');
    assert.equal(screenshotDestroyed, true, 'oversized screenshot stream must be aborted');
    hostGuard.resolvePublicHost = originalResolve;

    const envHome = mkdtempSync(join(tmpdir(), 'quorum-shell-env-'));
    fixtures.push(envHome);
    writeFileSync(join(envHome, 'env'), 'QUORUM_SHELL_ENV_TEST=loaded\nQUORUM_SHELL_ENV_EXISTING=from-file\n', { mode: 0o600 });
    process.env.AGENT_HUB_HOME = envHome;
    delete process.env.QUORUM_SHELL_ENV_TEST;
    process.env.QUORUM_SHELL_ENV_EXISTING = 'from-process';
    electron.app.whenReady = () => new Promise(() => {});
    electron.app.on = () => {};
    const indexFile = join(dist, 'index.js');
    const stubs = {
      './hub-client': { HubClient: class {} },
      './window': { createMainWindow: () => ({}) },
      './ipc': { registerIpc: () => {} },
      './web-pane': { WebPaneHost: class {} },
      './desktop-pane': { DesktopPaneHost: class {} },
      './status-client': { StatusClient: class {} },
    };
    const previousUncaught = process.listeners('uncaughtException');
    Module._load = function (request, parent, isMain) {
      if (request === 'electron') return electron;
      if (parent?.filename === indexFile && stubs[request]) return stubs[request];
      return originalLoad.call(this, request, parent, isMain);
    };
    require(indexFile);
    Module._load = originalLoad;
    process.removeAllListeners('uncaughtException');
    for (const listener of previousUncaught) process.on('uncaughtException', listener);
    assert.equal(process.env.QUORUM_SHELL_ENV_TEST, 'loaded', 'main must load <home>/env');
    assert.equal(process.env.QUORUM_SHELL_ENV_EXISTING, 'from-process', 'existing process env must win');
    delete process.env.QUORUM_SHELL_ENV_TEST;
    delete process.env.QUORUM_SHELL_ENV_EXISTING;
    console.log('shell runtime security tests: all passed');
  } finally {
    Module._load = originalLoad;
    if (previousHome === undefined) delete process.env.AGENT_HUB_HOME;
    else process.env.AGENT_HUB_HOME = previousHome;
    for (const home of fixtures) rmSync(home, { recursive: true, force: true });
  }
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
