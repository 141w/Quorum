const { app, BrowserWindow } = require('electron');
const { join } = require('node:path');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function waitFor(fn, timeoutMs = 10000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await fn()) return true;
    await sleep(200);
  }
  return false;
}

app.whenReady().then(async () => {
  let hub;
  let win;
  let failures = 0;
  const pageErrors = [];
  const check = (name, ok, extra) => {
    console.log((ok ? '  PASS ' : '  FAIL ') + name + (ok || extra === undefined ? '' : ' — ' + JSON.stringify(extra)));
    if (!ok) failures++;
  };
  try {
    const { resolveHubHome } = require(join(__dirname, '..', 'dist-electron', 'main', 'hub-home.js'));
    process.env.AGENT_HUB_HOME = resolveHubHome();
    const { HubClient } = require(join(__dirname, '..', 'dist-electron', 'main', 'hub-client.js'));
    const { registerIpc } = require(join(__dirname, '..', 'dist-electron', 'main', 'ipc.js'));
    const { DesktopPaneHost } = require(join(__dirname, '..', 'dist-electron', 'main', 'desktop-pane.js'));
    hub = new HubClient({ onEvent: () => {}, onStatus: () => {} });
    hub.start();
    check('Hub 已连接', await waitFor(() => hub.getStatus().online), hub.getStatus());

    win = new BrowserWindow({ width: 1280, height: 840, show: false, webPreferences: { preload: join(__dirname, '..', 'dist-electron', 'preload', 'index.js'), contextIsolation: true, nodeIntegration: false, sandbox: true } });
    win.webContents.on('console-message', (details) => {
      if (String(details?.level || '') === 'error') pageErrors.push(String(details?.message || ''));
    });
    win.webContents.on('render-process-gone', () => pageErrors.push('render-process-gone'));
    win.webContents.on('preload-error', (_e, _path, err) => pageErrors.push('preload: ' + err.message));
    const pane = new DesktopPaneHost(win, () => {});
    const status = {
      snapshot: () => hub.snapshot(),
      getState: () => ({ available: true, online: hub.getStatus().online, version: null, expectedVersion: null, listen: null, warning: null, error: null }),
    };
    registerIpc(hub, () => ({ close() {} }), () => pane, () => status);
    await win.loadFile(join(__dirname, '..', '..', 'web', 'omb.html'));
    await waitFor(() => win.webContents.executeJavaScript('!!window.shell', true));

    const out = await win.webContents.executeJavaScript("(async () => { const h = await window.shell.getHosts(); const t = await window.shell.listTerminals(); return { hosts: h, terminals: t }; })()", true)
      .catch((e) => ({ error: e.message }));
    const hosts = out.hosts || {};
    const terms = out.terminals || [];
    console.log('RESULT ' + JSON.stringify({
      defaultTerminal: hosts.defaultTerminal,
      warpPath: (hosts.terminals || []).find(t => t.id === 'warp') || null,
      installedCli: (hosts.agents || []).filter(a => a.installed).map(a => a.id + '@' + a.version),
      missingCli: (hosts.agents || []).filter(a => !a.installed).map(a => a.id),
      shellTerminals: terms,
      errors: pageErrors,
    }));
    check('getHosts/listTerminals 调用成功', !out.error, out.error);
    check('Host 探测结构完整', typeof hosts === 'object' && Array.isArray(hosts.terminals) && Array.isArray(hosts.agents) && Array.isArray(hosts.candidates) && typeof hosts.defaultTerminal === 'string', hosts);
    check('Host 候选非空', Array.isArray(hosts.candidates) && hosts.candidates.length > 0 && hosts.candidates.every((c) => typeof c.id === 'string' && typeof c.installed === 'boolean'), hosts.candidates);
    check('终端清单非空且结构正确', Array.isArray(terms) && terms.length > 0 && terms.every((t) => typeof t.id === 'string' && typeof t.name === 'string' && typeof t.installed === 'boolean'), terms);
    check('无页面错误', pageErrors.length === 0, pageErrors);
  } catch (err) {
    check('脚本无异常', false, String((err && err.stack) || err));
  } finally {
    try { hub?.stop?.(); } catch { /* ignore */ }
    try { if (win && !win.isDestroyed()) win.destroy(); } catch { /* ignore */ }
  }
  app.exit(failures === 0 ? 0 : 1);
});
