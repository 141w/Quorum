import { BrowserWindow } from 'electron';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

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
    title: 'Agent Hub Shell',
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 14, y: 18 },
    // macOS 原生毛玻璃（NEXT_PLAN Phase 1）：侧边栏与主舞台共享桌面背景；
    // 其它平台没有 vibrancy 概念，保持纯色背景。
    // 'fullscreen-ui' 比 'under-window' 更透：under-window 会把桌面壁纸模糊成一层
    // 偏厚的灰膜，侧栏与舞台叠上去后整体发闷。改用 hud/fullscreen-ui 级别的材质。
    ...(process.platform === 'darwin'
      ? { vibrancy: 'fullscreen-ui' as const, visualEffectState: 'active' as const, transparent: true }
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
  // 壳级路由：默认加载 OpenMausBot 风格会诊页 omb.html；
  // --view=legacy（或 QUORUM_VIEW=legacy）可回退旧工作台 index.html。
  // 同一 preload 桥，壳内数据面不变。
  const legacy = process.argv.includes('--view=legacy') || process.env.QUORUM_VIEW === 'legacy';
  const viewFlag = legacy ? 'index' : 'omb';
  const packaged = join(__dirname, '../../web/' + viewFlag + '.html');
  const dev = join(__dirname, '../../../web/' + viewFlag + '.html');
  const target = existsSync(packaged) ? packaged : dev;
  void win.loadFile(target);
  return win;
}
