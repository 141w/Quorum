// 验证：窗口尺寸变化后 WebPaneHost 会按上次矩形重算，不会停在旧坐标被主页面遮挡。
const { app, BrowserWindow } = require('electron');
const { WebPaneHost } = require('../dist-electron/main/web-pane.js');

app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 900, height: 700, show: false });
  const host = new WebPaneHost(win, () => {});
  // open 失败就没有 view，后面的 setBounds 会直接 return，继续跑只会误报 FAIL。
  try {
    host.open('probe', 'https://chat.deepseek.com');
  } catch (e) {
    console.log('FATAL open failed: ' + e.message);
    app.exit(1);
    return;
  }
  host.setBounds({ x: 10, y: 10, width: 300, height: 200 });
  const before = { ...host.getState().bounds };
  win.setSize(250, 180);
  await new Promise((r) => setTimeout(r, 400));
  const after = { ...host.getState().bounds };
  const [cw, ch] = win.getContentSize();
  const shrunk = after.width < before.width && after.height < before.height;
  const inside = after.x >= 0 && after.y >= 0 && after.x + after.width <= cw && after.y + after.height <= ch;
  console.log('before:', JSON.stringify(before));
  console.log('after :', JSON.stringify(after), 'content:', cw + 'x' + ch);
  console.log(shrunk && inside ? 'PASS pane bounds followed window resize' : 'FAIL pane bounds stale or outside content');
  app.exit(shrunk && inside ? 0 : 1);
}).catch((e) => {
  console.log('FATAL ' + (e && e.message));
  app.exit(1);
});