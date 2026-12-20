const { app, BrowserWindow } = require('electron');
const { join } = require('node:path');
app.whenReady().then(async () => {
  let hub;
  let win;
  let exitCode = 0;
  try {
    const { HubClient } = require(join(__dirname, '..', 'dist-electron', 'main', 'hub-client.js'));
    const { registerIpc } = require(join(__dirname, '..', 'dist-electron', 'main', 'ipc.js'));
    const { DesktopPaneHost } = require(join(__dirname, '..', 'dist-electron', 'main', 'desktop-pane.js'));
    hub = new HubClient({ onEvent: () => {}, onStatus: () => {} });
    hub.start();
    await new Promise(r => setTimeout(r, 1500));
    win = new BrowserWindow({ width: 1440, height: 900, show: false, webPreferences: { preload: join(__dirname, '..', 'dist-electron', 'preload', 'index.js'), contextIsolation: true, sandbox: true } });
    const pane = new DesktopPaneHost(win, () => {});
    registerIpc(hub, () => ({ close() {} }), () => pane, () => null);
    await win.loadFile(join(__dirname, '..', '..', 'web', 'omb.html'));
    await new Promise(r => setTimeout(r, 3000));
    const r1 = await win.webContents.executeJavaScript(`(() => {
      const out = {};
      const all = [...document.querySelectorAll('.speaker-avatar img, .member-face img, .quorum-mark img')];
      out.count = all.length;
      out.overflow = all.map(i => { const a = i.getBoundingClientRect(), b = i.parentElement.getBoundingClientRect(); return { img: [Math.round(a.width), Math.round(a.height)], box: [Math.round(b.width), Math.round(b.height)] }; }).filter(x => x.img[0] > x.box[0] + 1 || x.img[1] > x.box[1] + 1);
      out.hudBots = document.querySelectorAll('.hud-bot, .hud canvas').length;
      out.icons = [...document.querySelectorAll('img')].map(i => { const a = i.getBoundingClientRect(); return { w: Math.round(a.width), h: Math.round(a.height) }; }).filter(x => x.w > 200 || x.h > 200);
      return out;
    })()`, true);
    console.log('CHECK ' + JSON.stringify(r1));
  } catch (e) {
    console.log('FATAL ' + e.message);
    exitCode = 1;
  } finally {
    try { hub?.stop?.(); } catch { /* ignore */ }
    try { if (win && !win.isDestroyed()) win.destroy(); } catch { /* ignore */ }
  }
  app.exit(exitCode);
});
