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
    backgroundColor: '#1d2022',
    title: 'Agent Hub Shell',
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 14, y: 18 },
    // macOS 原生毛玻璃（NEXT_PLAN Phase 1）：侧边栏与主舞台共享桌面背景；
    // 其它平台没有 vibrancy 概念，保持纯色背景。
    ...(process.platform === 'darwin' ? { vibrancy: 'under-window' as const, visualEffectState: 'active' as const } : {}),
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
  // 壳级路由：--view=omb（或 QUORUM_VIEW=omb）加载 OpenMausBot 风格会诊页，
  // 默认仍是工作台 index.html。同一 preload 桥，壳内数据面不变。
  const viewFlag = process.argv.includes('--view=omb') || process.env.QUORUM_VIEW === 'omb' ? 'omb' : 'index';
  const packaged = join(__dirname, '../../web/' + viewFlag + '.html');
  const dev = join(__dirname, '../../../web/' + viewFlag + '.html');
  const target = existsSync(packaged) ? packaged : dev;
  void win.loadFile(target);
  return win;
}
