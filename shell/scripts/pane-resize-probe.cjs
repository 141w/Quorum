// 验证：窗口尺寸变化后 WebPaneHost 会按上次矩形重算，不会停在旧坐标被主页面遮挡。
const { app, BrowserWindow } = require('electron');
const { WebPaneHost } = require('../dist-electron/main/web-pane.js');

app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 900, height: 700, show: false });
  const host = new WebPaneHost(win, () => {});
  try { host.open('probe', 'https://chat.deepseek.com'); } catch (e) { console.log('open:', e.message); }
  host.setBounds({ x: 10, y: 10, width: 300, height: 200 });
  const before = { ...host.getState().bounds };
  win.setSize(250, 180);
  await new Promise((r) => setTimeout(r, 400));
  const after = { ...host.getState().bounds };
  const shrunk = after.width < before.width && after.height < before.height;
  const within = after.width <= 250 && after.height <= 180;
  console.log('before:', JSON.stringify(before));
  console.log('after :', JSON.stringify(after));
  console.log(shrunk && within ? 'PASS pane bounds followed window resize' : 'FAIL pane bounds stale');
  app.exit(shrunk && within ? 0 : 1);
});