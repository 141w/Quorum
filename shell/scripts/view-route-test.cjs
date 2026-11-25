const { app, BrowserWindow } = require('electron');
const { join } = require('node:path');
const { existsSync } = require('node:fs');
app.whenReady().then(() => {
  const legacy = process.argv.includes('--view=legacy') || process.env.QUORUM_VIEW === 'legacy';
  const viewFlag = legacy ? 'index' : 'omb';
  // __dirname = shell/scripts；与 window.ts 一致：packaged=shell/web，dev=仓库根 web
  const packaged = join(__dirname, '..', '..', 'web', viewFlag + '.html');
  const dev = join(__dirname, '..', '..', '..', 'web', viewFlag + '.html');
  const target = existsSync(packaged) ? packaged : dev;
  const win = new BrowserWindow({ width: 1280, height: 840, show: false, backgroundColor: process.platform === 'darwin' ? '#00000000' : '#1d2022' });
  win.webContents.on('did-finish-load', () => {
    console.log('RESULT view=' + viewFlag + ' isOmb=' + /omb\.html/.test(win.webContents.getURL()) + ' bg=' + win.getBackgroundColor());
    app.exit(0);
  });
  win.webContents.on('did-fail-load', (e, c, d) => { console.log('FAIL ' + c + ' ' + d); app.exit(1); });
  win.loadFile(target);
});
