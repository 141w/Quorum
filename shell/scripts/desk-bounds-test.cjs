const { app, BrowserWindow } = require('electron');
const { join } = require('node:path');
const { DesktopPaneHost } = require(join(__dirname, '..', 'dist-electron', 'main', 'desktop-pane.js'));
const { execFileSync } = require('node:child_process');

function osa(script) {
  return execFileSync('/usr/bin/osascript', ['-e', script], { encoding: 'utf8' }).trim();
}
function dshBounds() {
  const out = osa('tell application "System Events"\n  tell process "DeepSeek Harness"\n    set w to missing value\n    try\n      set w to first window whose subrole is "AXStandardWindow"\n    end try\n    if w is missing value then set w to window 1\n    return (position of w) & "|" & (size of w)\n  end tell\nend tell');
  const m = out.match(/(-?\d+), (-?\d+), \|, (-?\d+), (-?\d+)/);
  return m ? { x: +m[1], y: +m[2], w: +m[3], h: +m[4] } : { raw: out };
}

app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 1440, height: 900, x: 100, y: 100, show: false });
  const host = new DesktopPaneHost(win, () => {});
  const before = dshBounds();
  console.log('BEFORE ' + JSON.stringify(before));
  const target = { x: 300, y: 200, width: 900, height: 600 };
  const st = await host.open('dsh-main', target);
  await new Promise(r => setTimeout(r, 800));
  const after = dshBounds();
  console.log('AFTER_OPEN ' + JSON.stringify(after));
  console.log('STATE ' + JSON.stringify({ agentId: st.agentId, appName: st.appName, active: st.active, error: st.error, needsAcc: st.needsAccessibility }));
  // close() 是同步的（内部 void 一个异步 applyBounds）：给它时间把窗口放回去
  host.close();
  await new Promise(r => setTimeout(r, 1500));
  await host.restoreOriginal('dsh-main');
  await new Promise(r => setTimeout(r, 800));
  const restored = dshBounds();
  console.log('AFTER_CLOSE ' + JSON.stringify(restored));
  // 尺寸是精确契约（host 按请求 rect 设置）；位置会经 screenBounds 做相对→屏幕换算，
  // 只验证合理性（落在主屏范围内）。还原允许 App 自身 chrome 调整（±16px）。
  const okSize = after && Math.abs(after.w - 900) <= 2 && Math.abs(after.h - 600) <= 2;
  const okPos = after && after.x >= 0 && after.y >= 0;
  const okRestore = before && restored && Math.abs(restored.w - before.w) <= 16 && Math.abs(restored.h - before.h) <= 16
    && Math.abs(restored.x - before.x) <= 16 && Math.abs(restored.y - before.y) <= 16;
  console.log('RESULT size=' + !!okSize + ' pos=' + !!okPos + ' restored=' + !!okRestore);
  app.exit(okSize && okPos && okRestore ? 0 : 1);
}).catch((e) => { console.log('FATAL ' + e.message); app.exit(1); });
