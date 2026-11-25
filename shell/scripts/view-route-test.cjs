const { app, BrowserWindow } = require('electron');
const { join } = require('node:path');
const { existsSync } = require('node:fs');
app.whenReady().then(() => {
  const legacy = process.argv.includes('--view=legacy') || process.env.QUORUM_VIEW === 'legacy';
  const viewFlag = legacy ? 'index' : 'omb';
  // __dirname = shell/scripts。与 window.ts（dist-electron/main）一致：
  // 打包态 web/ 在 app 根（对应 shell/../web），开发态在仓库根 web/。
  const packaged = join(__dirname, '..', 'web', viewFlag + '.html');
  const dev = join(__dirname, '..', '..', 'web', viewFlag + '.html');
  const target = existsSync(packaged) ? packaged : dev;
  const win = new BrowserWindow({ width: 1280, height: 840, show: false, backgroundColor: process.platform === 'darwin' ? '#00000000' : '#1d2022' });
  win.webContents.on('did-finish-load', () => {
    console.log('RESULT view=' + viewFlag + ' isOmb=' + /omb\.html/.test(win.webContents.getURL()) + ' bg=' + win.getBackgroundColor());
    app.exit(0);
  });
  // 只对主文档失败判负：子资源 404 会在 did-finish-load 之前触发，不能误判
  win.webContents.on('did-fail-load', (e, c, d, url, isMainFrame) => {
    if (isMainFrame === false) return;
    console.log('FAIL ' + c + ' ' + d + ' ' + url);
    app.exit(1);
  });
  win.loadFile(target);
});
