import { BrowserWindow } from 'electron';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

/** 单窗口主壳。renderer 复用仓库里的 web/ 原型（不复制，避免两份 UI 漂移）。 */
export function createMainWindow(preloadPath: string): BrowserWindow {
  const win = new BrowserWindow({
    width: 1280,
    height: 840,
    minWidth: 980,
    minHeight: 620,
    // macOS：不能给实色 backgroundColor——它会盖死 vibrancy 的透景。
    // 非 macOS 没有 vibrancy 概念，用纯色兜底。
    backgroundColor: process.platform === 'darwin' ? '#00000000' : '#1d2022',
    // 仅设 backgroundColor 的 alpha 在 macOS 上会被丢掉（getBackgroundColor 读到 #000000），
    // 必须显式 transparent，窗口才是真透明，vibrancy 才透得出来。
    ...(process.platform === 'darwin' ? { transparent: true } : {}),
    title: 'Quorum',
    titleBarStyle: 'hiddenInset',
    // 与 Orca（refs/orca）顶部 chrome 对齐：红黄绿圆点居中在 44px 顶栏内（x=16, y=16..28, cy=22）。
    trafficLightPosition: { x: 16, y: 16 },
    // 原生 pane 在终端/桌面 App 上时，OMB 常不是前台窗口。macOS 默认会
    // 吞掉“激活窗口”的第一下点击，导致点设置/其他 Agent 没反应。
    acceptFirstMouse: true,
    // 原生全屏会把窗口放进独立 macOS Space，贴合的外部终端/桌面窗口属于
    // 桌面 Space，无法跟进来，表现为全屏后看不到 Agent。
    // 关掉原生全屏，改用 simple fullscreen（同一 Space），pane 才能覆盖在上面。
    fullscreenable: false,
    // macOS 原生毛玻璃（NEXT_PLAN Phase 1）：侧边栏与主舞台共享桌面背景；
    // 其它平台没有 vibrancy 概念，保持纯色背景。
    // 只有左侧栏透出 vibrancy，主体是实色。用 'under-window' 而不是 'sidebar'：
    // 'sidebar' 材质在浅色主题下接近实色，会把桌面背景盖成一块平灰；
    // 'under-window' 更通透，浅色/深色下都能看见背景的明暗与色相。
    ...(process.platform === 'darwin'
      ? { vibrancy: 'under-window' as const, visualEffectState: 'active' as const }
      : {}),
    webPreferences: {
      preload: preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });

  // __dirname = shell/dist-electron/main。
  // 开发时 web/ 在仓库根；打包时 package-app 把 web/ 放进 app 根，路径要同时兼容。
  // 壳级路由：只加载 React/Astryx 入口 app.html（旧 OMB 已迁移，legacy 文件仅留作 smoke 夹具）。
  const packaged = join(__dirname, '../../web/app.html');
  const dev = join(__dirname, '../../../web/app.html');
  const target = existsSync(packaged) ? packaged : dev;

  // 主窗口只承载本地 UI：只允许回到我们自己的入口文件。
  // 单用 startsWith('file://') 会把 file:///etc/passwd、~/.ssh/id_rsa 这类
  // 本地文件也放行——渲染层任意一个链接就能读宿主机文件。
  const entryUrl = pathToFileURL(target).href;
  win.webContents.on('will-navigate', (event, targetUrl) => {
    if (targetUrl !== entryUrl) event.preventDefault();
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));

  void win.loadFile(target);
  return win;
}
