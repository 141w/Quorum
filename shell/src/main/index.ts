import { app, BrowserWindow, clipboard, desktopCapturer, nativeImage } from 'electron';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { HubClient } from './hub-client';
import { HubSupervisor } from './hub-supervisor';
import { createMainWindow } from './window';
import { registerIpc } from './ipc';
import { WebPaneHost } from './web-pane';
import { DesktopPaneHost } from './desktop-pane';
import { StatusClient } from './status-client';
import { resolveHubHome } from './hub-home';

// macOS + Electron 44 (Node 24) 的已知 undici bug：写 H1 请求时给 socket 调
// setTypeOfService 抛 EINVAL，未捕获会弹主进程错误框。
// 只吞这一条；其它异常交给原本的 uncaughtException 监听器（含 Electron 默认弹窗）。
const previousUncaughtListeners = process.listeners('uncaughtException');
process.removeAllListeners('uncaughtException');
process.on('uncaughtException', (error) => {
  const message = error instanceof Error ? error.message : String(error);
  const stack = error instanceof Error ? (error.stack || '') : '';
  const code = (error as NodeJS.ErrnoException | null)?.code;
  if (code === 'EINVAL' && /setTypeOfService/.test(message + stack) && /undici|node:net/.test(stack)) {
    console.warn('[main] ignored known undici setTypeOfService EINVAL');
    return;
  }
  if (!previousUncaughtListeners.length) {
    console.error('[main] uncaught exception:', error);
    process.exit(1);
  }
  for (const listener of previousUncaughtListeners) listener(error, 'uncaughtException');
});


// Finder / Dock 启动不继承 shell 环境：先把 home 解析出来写进进程环境，
// 后续 HubClient / StatusClient / DesktopPane 都读同一份。
process.env.AGENT_HUB_HOME = resolveHubHome();
loadHomeEnv(process.env.AGENT_HUB_HOME);

let mainWindow: BrowserWindow | null = null;
let hub: HubClient | null = null;
let hubSupervisor: HubSupervisor | null = null;
let webPane: WebPaneHost | null = null;
let desktopPane: DesktopPaneHost | null = null;
/** app 级单例：多窗口时只能有一个 Go 进程（设计稿 §5.1）。 */
let status: StatusClient | null = null;
/** before-quit 会重入：收尾完成后放行，避免无限 preventDefault。 */
let shutdownDone = false;
let shuttingDown = false;
let ipcReady = false;
let pluginWatchTimer: NodeJS.Timeout | null = null;

/** 与 Hub 的 <home>/env 规则保持一致；已有进程环境优先。 */
function loadHomeEnv(home: string): void {
  let text: string;
  try { text = readFileSync(join(home, 'env'), 'utf8'); } catch { return; }
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const match = line.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!match) continue;
    const key = match[1] as string;
    let value = match[2] ?? '';
    if (value.length >= 2 && ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'")))) {
      value = value.slice(1, -1);
    }
    if (process.env[key] === undefined) process.env[key] = value;
  }
}

function send(channel: string, payload: unknown): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send(channel, payload);
  }
}

function ensureHub(): HubClient {
  if (hub) return hub;
  hub = new HubClient({
    onEvent: (ev) => send('hub:event', ev),
    onStatus: (status) => send('hub:status', status),
  });
  return hub;
}

/** 与 ensureHub 同级：状态服务挂 app 级，不挂窗口级。 */
function ensureStatus(hubClient: HubClient): StatusClient {
  if (status) return status;
  status = new StatusClient({
    onEvent: (ev) => send('status:event', ev),
    onState: (state) => send('status:state', state),
    getToken: () => hubClient.getToken(),
  });
  return status;
}

function pluginSignature(): string {
  const home = resolveHubHome();
  const lock = join(home, 'plugins-lock.json');
  const dir = join(home, 'plugins');
  const sig = (path: string): string => {
    try { const st = statSync(path); return st.mtimeMs + ':' + st.size; } catch { return '-'; }
  };
  return sig(lock) + '|' + sig(dir);
}

/** 轮询插件锁/目录 mtime，变化时通知 renderer 重新读取元数据。 */
function startPluginWatcher(win: BrowserWindow): void {
  if (pluginWatchTimer) clearInterval(pluginWatchTimer);
  let last = pluginSignature();
  pluginWatchTimer = setInterval(() => {
    const next = pluginSignature();
    if (next === last) return;
    last = next;
    if (!win.isDestroyed()) win.webContents.send('shell:plugins-changed', { at: Date.now() });
  }, 1500);
  win.on('closed', () => {
    if (pluginWatchTimer) { clearInterval(pluginWatchTimer); pluginWatchTimer = null; }
  });
}

function openWindow(): BrowserWindow {
  const win = createMainWindow(join(__dirname, '../preload/index.js'));
  mainWindow = win;
  startPluginWatcher(win);
  webPane = new WebPaneHost(win, send);
  desktopPane = new DesktopPaneHost(win, send);

  // 原生 pane 贴合后，点击 OMB 任意区域都会让 Electron 窗口重新成为前台。
  // 在主进程 focus 时把仍 active 的 pane 拉回前台，避免它藏到 OMB 后面。
  win.on('focus', () => {
    const pane = desktopPane;
    if (!pane || !pane.canReactivate()) return;
    setTimeout(() => {
      if (desktopPane === pane && pane.canReactivate()) void pane.activate();
    }, 60);
  });

  win.on('closed', () => {
    webPane?.close();
    webPane = null;
    // 必须 dispose 而不是只 close：close 只关窗，screen 的事件监听还挂着，
    // 每次重建窗口都会多一份监听（内存与回调都泄漏）。
    desktopPane?.close();
    desktopPane?.dispose();
    desktopPane = null;
      if (mainWindow === win) mainWindow = null;
  });

  return win;
}

app.whenReady().then(() => {
  const client = ensureHub();
  const statusClient = ensureStatus(client);
  if (!hubSupervisor) hubSupervisor = new HubSupervisor();
  if (!ipcReady) {
    registerIpc(client, () => webPane, () => desktopPane, () => status);
    ipcReady = true;
  }
  openWindow();
  void hubSupervisor
    .ensureRunning()
    .then((result) => {
      if (result.mode === 'failed') console.error('[hub-supervisor] 自启 Hub 失败:', result.error ?? 'unknown');
    })
    .catch((err) => { console.error('[hub-supervisor] 自启 Hub 异常:', err); })
    .finally(() => {
      if (shuttingDown) return;
      client.start();
      statusClient.start();
    });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) openWindow();
  });
});

app.on('window-all-closed', () => {
  hub?.stop();
  // 子进程停止统一交给 before-quit，避免竞态留下孤儿进程。
  app.quit();
});

app.on('before-quit', (event) => {
  shuttingDown = true;
  hub?.stop();
  // Go sidecar 与本进程自启的 Hub 都需要 SIGTERM + 等 3s 再 SIGKILL。
  if (!shutdownDone && (status || hubSupervisor)) {
    event.preventDefault();
    void Promise.allSettled([
      status?.stop() ?? Promise.resolve(),
      hubSupervisor?.stop() ?? Promise.resolve(),
    ]).finally(() => {
      shutdownDone = true;
      app.quit();
    });
  }
});


function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
