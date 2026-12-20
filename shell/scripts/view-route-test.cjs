const { app, BrowserWindow } = require('electron');
const { join } = require('node:path');
const { existsSync } = require('node:fs');
const { pathToFileURL } = require('node:url');

app.whenReady().then(async () => {
  const legacy = process.argv.includes('--view=legacy') || process.env.QUORUM_VIEW === 'legacy';
  const viewFlag = legacy ? 'omb' : 'app';
  // __dirname = shell/scripts。与 window.ts（dist-electron/main）一致：
  // 打包态 web/ 在 app 根（对应 shell/../web），开发态在仓库根 web/。
  const packaged = join(__dirname, '..', 'web', viewFlag + '.html');
  const dev = join(__dirname, '..', '..', 'web', viewFlag + '.html');
  const target = existsSync(packaged) ? packaged : dev;
  const expectedUrl = pathToFileURL(target).href;
  const expectedBg = process.platform === 'darwin' ? '#000000' : '#1d2022';
  let win;
  let exitCode = 0;
  try {
    win = new BrowserWindow({
      width: 1280,
      height: 840,
      show: false,
      backgroundColor: process.platform === 'darwin' ? '#00000000' : '#1d2022',
      ...(process.platform === 'darwin' ? { transparent: true } : {}),
      webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
    });
    const loaded = new Promise((resolve, reject) => {
      win.webContents.once('did-finish-load', resolve);
      win.webContents.on('did-fail-load', (_e, code, description, url, isMainFrame) => {
        if (isMainFrame === false) return;
        reject(new Error(code + ' ' + description + ' ' + url));
      });
    });
    await win.loadFile(target);
    await loaded;
    const scripts = await win.webContents.executeJavaScript(
      "Array.from(document.scripts).map((s) => decodeURIComponent(new URL(s.src).pathname))",
      true,
    );
    const expectedBundle = legacy ? '/omb.js' : '/dist/app.js';
    const checks = [
      ['URL', win.webContents.getURL() === expectedUrl, win.webContents.getURL()],
      ['background', win.getBackgroundColor() === expectedBg, win.getBackgroundColor()],
      ['bundle', scripts.some((path) => path.endsWith(expectedBundle)), scripts],
    ];
    for (const [name, ok, value] of checks) {
      if (!ok) throw new Error(name + ' mismatch: ' + JSON.stringify(value));
    }
    console.log('RESULT view=' + viewFlag + ' url=' + win.webContents.getURL() + ' bg=' + win.getBackgroundColor());
  } catch (err) {
    console.log('FAIL ' + String((err && err.message) || err));
    exitCode = 1;
  } finally {
    if (win && !win.isDestroyed()) win.destroy();
  }
  app.exit(exitCode);
});
