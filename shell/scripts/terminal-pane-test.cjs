const { app, BrowserWindow } = require('electron');
const { join } = require('node:path');
const { DesktopPaneHost } = require(join(__dirname, '..', 'dist-electron', 'main', 'desktop-pane.js'));

let pass = 0, fail = 0;
function check(name, cond, extra) {
  console.log((cond ? '  PASS ' : '  FAIL ') + name);
  if (!cond) { fail++; if (extra) console.log('        -> ' + JSON.stringify(extra)); } else pass++;
}

app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 1440, height: 900, show: false });
  const host = new DesktopPaneHost(win, () => {});
  // 1) getApps 不含 terminal: 前缀（终端单独一套表）
  const apps = host.getApps();
  check('桌面应用表无 terminal: 键', Object.keys(apps).every((k) => !k.startsWith('terminal:')));
  // 2) openTerminal 对未知终端返回明确错误，不抛异常
  const bad = await host.openTerminal('nosuchterminal', { x: 0, y: 0, width: 100, height: 100 });
  check('未知终端返回 ok:false 与中文错误', bad.ok === false && /终端/.test(String(bad.error || '')), bad);
  // 3) 本机已安装的默认终端可打开（Warp / WarpOss 运行时探测）
  const defaultTerminal = 'warp';
  const st = await host.openTerminal(defaultTerminal, { x: 200, y: 120, width: 900, height: 600 });
  console.log('   [state] ' + JSON.stringify({ agentId: st.agentId, appName: st.appName, active: st.active, error: st.error, needsAcc: st.needsAccessibility }));
  if (st.needsAccessibility) {
    console.log('  SKIP 终端贴合：需要辅助功能权限');
  } else if (st.ok) {
    check('默认终端打开并激活', st.active === true && st.agentId === 'terminal:warp', st);
    check('终端状态可见', st.visible === true, st);
    const bounds = st.bounds;
    check('终端窗口已按请求矩形落位', !!bounds && Math.abs(bounds.width - 900) <= 2 && Math.abs(bounds.height - 600) <= 2, bounds);
    // 4) 还原
    const restored = await host.restoreOriginal('terminal:warp');
    check('可还原终端窗口', restored === true);
  } else {
    check('默认终端打开（本机可能未安装 Warp）', false, st.error);
  }
  host.dispose();
  console.log('\nterminal-pane: ' + pass + ' 通过 / ' + fail + ' 失败');
  app.exit(fail === 0 ? 0 : 1);
}).catch((e) => { console.log('FATAL ' + e.message); app.exit(1); });
