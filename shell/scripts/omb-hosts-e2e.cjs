const { app, BrowserWindow } = require('electron');
const { join } = require('node:path');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');

const PROFILE = mkdtempSync(join(tmpdir(), 'quorum-hosts-e2e-'));
app.setPath('userData', PROFILE);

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

    win = new BrowserWindow({ width: 1440, height: 900, show: false, webPreferences: { preload: join(__dirname, '..', 'dist-electron', 'preload', 'index.js'), contextIsolation: true, nodeIntegration: false, sandbox: true } });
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
    // legacy 侧栏按 localStorage 的“已添加”列表过滤；用真实 Hub 快照准备隔离 fixture。
    await win.webContents.executeJavaScript(`(async () => {
      const snapshot = await window.shell.snapshot();
      const ids = (snapshot?.agents || []).filter((agent) => agent.id !== 'human').map((agent) => agent.id);
      localStorage.setItem('quorum.omb.addedAgents', JSON.stringify(ids));
    })()`, true);
    await win.loadFile(join(__dirname, '..', '..', 'web', 'omb.html'));
    await waitFor(() => win.webContents.executeJavaScript('!!window.shell', true));

    const rosterReady = await waitFor(() => win.webContents.executeJavaScript('document.querySelectorAll(".roster-row").length > 0', true));
    const roster = await win.webContents.executeJavaScript("[...document.querySelectorAll('.roster-row')].map(r => ({ id: r.dataset.id, name: r.querySelector('.row-title')?.textContent, sub: r.querySelector('.row-sub')?.textContent }))", true);
    check('侧栏渲染出 Agent', rosterReady && roster.length > 0, roster);

    const clicked = await win.webContents.executeJavaScript("(() => { const b = document.querySelector('#btnSettings'); if (!b) return false; b.click(); return true; })()", true);
    const settingsReady = await waitFor(() => win.webContents.executeJavaScript("!!document.querySelector('#terminalList') && !!document.querySelector('#probeList') && !!document.querySelector('#hostScanStatus')", true));
    check('设置页控件存在', clicked && settingsReady);
    await win.webContents.executeJavaScript("document.querySelector('#rescanHosts')?.click()", true);
    await waitFor(() => win.webContents.executeJavaScript("(document.querySelector('#hostScanStatus')?.textContent || '').includes('扫描完成')", true));
    const scanned = await win.webContents.executeJavaScript("document.querySelector('#hostScanStatus')?.textContent || ''", true);
    check('主机扫描完成', scanned.includes('扫描完成'), scanned);

    const settings = await win.webContents.executeJavaScript("(() => ({ hasTerminalList: !!document.querySelector('#terminalList'), radios: [...document.querySelectorAll('#terminalList input')].map(r => ({ id: r.value, checked: r.checked, disabled: r.disabled })), probes: [...document.querySelectorAll('#probeList li')].map(li => li.textContent.trim()), status: document.querySelector('#hostScanStatus')?.textContent }))()", true);
    const rendererErrors = await win.webContents.executeJavaScript('window.__pageErrors || []', true).catch(() => []);
    const errors = [...pageErrors, ...rendererErrors];
    console.log('RESULT ' + JSON.stringify({ roster, settings, errors }));
    check('终端控件存在', settings.hasTerminalList === true, settings.radios);
    check('Agent 探测结果非空', Array.isArray(settings.probes) && settings.probes.length > 0, settings.probes);
    check('无页面错误', errors.length === 0, errors);
  } catch (err) {
    check('脚本无异常', false, String((err && err.stack) || err));
  } finally {
    try { hub?.stop?.(); } catch { /* ignore */ }
    try { if (win && !win.isDestroyed()) win.destroy(); } catch { /* ignore */ }
    try { rmSync(PROFILE, { recursive: true, force: true }); } catch { /* ignore */ }
  }
  app.exit(failures === 0 ? 0 : 1);
});
