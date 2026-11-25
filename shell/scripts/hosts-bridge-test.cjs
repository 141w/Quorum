const { app, BrowserWindow } = require('electron');
const { join } = require('node:path');
const { readFileSync } = require('node:fs');
const cfg = JSON.parse(readFileSync(join(process.env.HOME, '.agent-hub', 'hub.json'), 'utf8'));
const token = cfg.agents[0].token;

app.whenReady().then(async () => {
  const { HubClient } = require(join(__dirname, '..', 'dist-electron', 'main', 'hub-client.js'));
  const { registerIpc } = require(join(__dirname, '..', 'dist-electron', 'main', 'ipc.js'));
  const { DesktopPaneHost } = require(join(__dirname, '..', 'dist-electron', 'main', 'desktop-pane.js'));
  const hub = new HubClient({ onEvent: () => {}, onStatus: () => {} });
  hub.start();
  await new Promise(r => setTimeout(r, 1500));
  const win = new BrowserWindow({ width: 1280, height: 840, show: false, webPreferences: { preload: join(__dirname, '..', 'dist-electron', 'preload', 'index.js'), contextIsolation: true, sandbox: true } });
  const pane = new DesktopPaneHost(win, () => {});
  registerIpc(hub, () => null, () => pane, () => null, () => null);
  await win.loadFile(join(__dirname, '..', '..', 'web', 'omb.html'));
  await new Promise(r => setTimeout(r, 2500));
  const out = await win.webContents.executeJavaScript("(async () => { const h = await window.shell.getHosts(); const t = await window.shell.listTerminals(); return { hosts: h, terminals: t }; })()", true).catch(e => ({ error: e.message }));
  const hosts = out.hosts || {};
  const terms = out.terminals || [];
  console.log('RESULT ' + JSON.stringify({
    defaultTerminal: hosts.defaultTerminal,
    warpPath: (hosts.terminals || []).find(t => t.id === 'warp') || null,
    installedCli: (hosts.agents || []).filter(a => a.installed).map(a => a.id + '@' + a.version),
    missingCli: (hosts.agents || []).filter(a => !a.installed).map(a => a.id),
    shellTerminals: terms,
  }));
  hub.stop();
  app.exit(0);
}).catch(e => { console.log('FATAL ' + e.message); app.exit(1); });
