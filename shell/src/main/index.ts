import { app, BrowserWindow, clipboard, desktopCapturer, nativeImage } from 'electron';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { HubClient } from './hub-client';
import { createMainWindow } from './window';
import { registerIpc } from './ipc';
import { WebPaneHost } from './web-pane';
import { DesktopPaneHost } from './desktop-pane';
import { CliPane } from './cli-pane';
import { StatusClient } from './status-client';

let mainWindow: BrowserWindow | null = null;
let hub: HubClient | null = null;
let webPane: WebPaneHost | null = null;
let desktopPane: DesktopPaneHost | null = null;
let cliPane: CliPane | null = null;
/** app 级单例：多窗口时只能有一个 Go 进程（设计稿 §5.1）。 */
let status: StatusClient | null = null;
/** before-quit 会重入：收尾完成后放行，避免无限 preventDefault。 */
let statusStopped = false;
let ipcReady = false;
/** 自检产物的可写目录。打包后的 app.asar 只读，必须用 SHELL_SELFTEST_OUT 指到 /tmp 或 userData。 */
const SELFTEST_DIR = process.env.SHELL_SELFTEST_OUT || join(__dirname, '../..');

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

function openWindow(): BrowserWindow {
  const win = createMainWindow(join(__dirname, '../preload/index.js'));
  mainWindow = win;
  webPane = new WebPaneHost(win, send);
  desktopPane = new DesktopPaneHost(win, send);
  cliPane = new CliPane(send);

  win.on('closed', () => {
    webPane?.close();
    webPane = null;
    desktopPane?.close();
    desktopPane = null;
    cliPane?.close();
    cliPane = null;
    if (mainWindow === win) mainWindow = null;
  });

  if (process.env.SHELL_SELFTEST === '1') {
    void runSelfTest(win);
  }
  return win;
}

app.whenReady().then(() => {
  const client = ensureHub();
  const statusClient = ensureStatus(client);
  if (!ipcReady) {
    registerIpc(client, () => webPane, () => desktopPane, () => cliPane, () => status);
    ipcReady = true;
  }
  client.start();
  statusClient.start();
  openWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) openWindow();
  });
});

app.on('window-all-closed', () => {
  hub?.stop();
  void status?.stop();
  app.quit();
});

app.on('before-quit', (event) => {
  cliPane?.close();
  hub?.stop();
  // Go 子进程要 SIGTERM + 等 3s 再 SIGKILL：异步收尾期间先拦住退出，
  // 否则 app 立刻 quit 会留下孤儿进程。
  const client = status;
  if (client && !statusStopped) {
    event.preventDefault();
    void client.stop().finally(() => {
      statusStopped = true;
      app.quit();
    });
  }
});

/**
 * 自检：等 renderer 报告 ready，输出真实 DOM 状态 + 截图 + console 错误。
 * 用于没有手工点按条件下的回归（SHELL_SELFTEST=1 npm run selftest）。
 */
async function runSelfTest(win: BrowserWindow): Promise<void> {
  // 截图先于汇总写出，输出目录（SHELL_SELFTEST_OUT）可能还不存在：先建好，
  // 否则第一张 writeFileSync 就 ENOENT，整个自检半途崩掉。
  mkdirSync(SELFTEST_DIR, { recursive: true });
  const consoleLogs: string[] = [];
  win.webContents.on('console-message', (_event, level, message) => {
    if (level >= 2 || message.includes('[shell]')) {
      consoleLogs.push('[' + level + '] ' + message);
    }
  });
  win.webContents.on('did-fail-load', (_e, code, desc, url) => {
    consoleLogs.push('[did-fail-load] ' + code + ' ' + desc + ' ' + url);
  });
  win.webContents.on('render-process-gone', (_e, details) => {
    consoleLogs.push('[render-process-gone] ' + JSON.stringify(details));
  });

  await new Promise<void>((resolve) => {
    if (!win.webContents.isLoading()) return resolve();
    win.webContents.once('did-finish-load', () => resolve());
  });

  let state: unknown = null;
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    try {
      state = await win.webContents.executeJavaScript('window.__shellState ?? null', true);
    } catch {
      state = null;
    }
    if (state && (state as { ready?: boolean }).ready === true) break;
    await delay(200);
  }

  await delay(1_200);

  try {
    state = await win.webContents.executeJavaScript('window.__shellState ?? null', true);
  } catch {
    // 保留轮询到的旧值
  }
  const channelState = state;

  let layout: unknown = null;
  try {
    layout = await win.webContents.executeJavaScript(
      `(() => {
        const map = {
          toolbar: '.warp-toolbar',
          sidebar: '.warp-sidebar',
          sidebarSearch: '.sidebar-search-row',
          threadGroup: '.sidebar-group:nth-of-type(1)',
          agentGroup: '.sidebar-group:nth-of-type(2)',
          sidebarFooter: '.sidebar-footer',
          mainStage: '.warp-main-stage',
          sessionCard: '#sessionCard',
          stream: '#chatMessageStream',
          editor: '.warp-editor-shell',
          statusbar: '.warp-status-bar',
          offlineBanner: '.shell-offline-banner',
          agentView: '#agentContainerView'
        };
        const out = { viewport: { w: innerWidth, h: innerHeight, dpr: devicePixelRatio }, rects: {} };
        for (const [k, sel] of Object.entries(map)) {
          const el = document.querySelector(sel);
          if (!el) { out.rects[k] = null; continue; }
          const r = el.getBoundingClientRect();
          out.rects[k] = { x: r.x, y: r.y, w: r.width, h: r.height, display: getComputedStyle(el).display };
        }
        return out;
      })()`,
      true,
    );
  } catch (err) {
    consoleLogs.push('[layout] ' + String(err));
  }
  let threadState: unknown = null;
  let threadDetail: unknown = null;

  try {
    await win.webContents.executeJavaScript(
      "(() => { const items = document.querySelectorAll('#groupChatList .warp-list-item'); if (items[1]) items[1].click(); return items.length; })()",
      true,
    );
    await delay(1_500);
    threadState = await win.webContents.executeJavaScript('window.__shellState ?? null', true);
    threadDetail = await win.webContents.executeJavaScript(
      "({ sessionType: (document.getElementById('sessionTypeText') || {}).textContent, agentLinks: document.querySelectorAll('.thread-agent-link').length, cards: document.querySelectorAll('.agent-surface-card').length, firstCard: ((document.querySelector('.agent-card-body') || {}).innerText || '').slice(0, 160) })",
      true,
    );
    const threadImage = await win.webContents.capturePage();
    writeFileSync(join(SELFTEST_DIR, 'selftest-thread.png'), threadImage.toPNG());
    await win.webContents.executeJavaScript(
      "(() => { const items = document.querySelectorAll('#groupChatList .warp-list-item'); if (items[0]) items[0].click(); })()",
      true,
    );
    await delay(400);
  } catch (err) {
    consoleLogs.push('[thread-click] ' + String(err));
  }

  let agentShot = false;
  try {
    await win.webContents.executeJavaScript(
      "(() => { const items = document.querySelectorAll('#agentList .warp-list-item'); if (items[1]) items[1].click(); })()",
      true,
    );
    await delay(700);
    const agentImage = await win.webContents.capturePage();
    writeFileSync(join(SELFTEST_DIR, 'selftest-agent.png'), agentImage.toPNG());
    agentShot = true;
    await win.webContents.executeJavaScript(
      "(() => { const items = document.querySelectorAll('#groupChatList .warp-list-item'); if (items[0]) items[0].click(); })()",
      true,
    );
    await delay(400);
  } catch (err) {
    consoleLogs.push('[agent-click] ' + String(err));
  }

  let ptyTest: unknown = null;
  if (process.env.SHELL_SELFTEST_PTY === '1') {
    try {
      const picked = await win.webContents.executeJavaScript(
        `(() => {
          const items = [...document.querySelectorAll('#agentList .warp-list-item')];
          const target = items.find((el) => /claude|opencode/i.test(el.textContent)) || items[1];
          if (!target) return null;
          target.click();
          return target.textContent.trim().slice(0, 80);
        })()`,
        true,
      );
      await delay(700);
      const btnVisible = await win.webContents.executeJavaScript(
        "(() => { const b = document.getElementById('btnSegCli'); return !!b && b.style.display !== 'none'; })()",
        true,
      );
      await win.webContents.executeJavaScript(
        "document.getElementById('btnSegCli')?.click()",
        true,
      );
      let state: unknown = null;
      const deadline = Date.now() + 20_000;
      while (Date.now() < deadline) {
        state = cliPane?.getState() ?? null;
        const s = state as { status?: string } | null;
        if (s && (s.status === 'ready' || s.status === 'error' || s.status === 'exited')) break;
        await delay(300);
      }
      await delay(2_000);
      const uiState = await win.webContents.executeJavaScript('window.__shellState?.cliPane ?? null', true);
      const cliText = await win.webContents.executeJavaScript(
        "(() => { const el = document.querySelector('#cliPaneSlot .xterm-rows'); return el ? el.innerText.slice(0, 500) : ''; })()",
        true,
      );
      let captured = false;
      try {
        const image = await win.webContents.capturePage();
        writeFileSync(join(SELFTEST_DIR, 'selftest-cli.png'), image.toPNG());
        captured = true;
      } catch (err) {
        consoleLogs.push('[cli-capture] ' + String(err));
      }
      // 连点回归：同一帧内两次点「命令行」会排两个 rAF，上一帧必须被取消。
      // 观测两件事：面板最终是否只挂一个宿主且终端在位；以及整个过程起了几个 pty
      // （没取消的话同一帧会 open 两遍，第一个 pty 刚起来就被顶掉）。
      await win.webContents.executeJavaScript(
        `(() => {
          window.__pidSeen = [];
          window.__pidTimer = setInterval(() => {
            const pid = window.__shellState?.cliPane?.pid ?? null;
            if (pid && !window.__pidSeen.includes(pid)) window.__pidSeen.push(pid);
          }, 40);
          const b = document.getElementById('btnSegCli');
          b.click(); b.click();
        })()`,
        true,
      );
      await delay(3_000);
      const doubleOpen = await win.webContents.executeJavaScript(
        `(() => {
          clearInterval(window.__pidTimer);
          const slot = document.getElementById('cliPaneSlot');
          const hosts = slot ? slot.querySelectorAll('.cli-term-host').length : -1;
          const rows = slot ? slot.querySelector('.xterm-rows') : null;
          return {
            hosts,
            attached: Boolean(rows && slot.contains(rows)),
            pids: (window.__pidSeen || []).length,
            text: rows ? rows.innerText.replace(/\\s+/g, ' ').trim().slice(0, 120) : '',
            mode: window.__shellState?.cliPane?.mode ?? null,
            status: window.__shellState?.cliPane?.status ?? null,
          };
        })()`,
        true,
      ) as { hosts: number; attached: boolean; pids: number; text: string; mode: boolean | null; status: string | null };
      await win.webContents.executeJavaScript(
        "document.getElementById('btnSegOfficialUI')?.click()",
        true,
      );
      await delay(500);
      const afterClose = cliPane?.getState() ?? null;
      ptyTest = { picked, btnVisible, state, uiState, cliText, captured, doubleOpen, afterClose };
    } catch (err) {
      consoleLogs.push('[pty] ' + String(err));
    }
  }

  let webTest: unknown = null;
  if (process.env.SHELL_SELFTEST_WEB === '1') {
    try {
      const agentIndex = Number(process.env.SHELL_SELFTEST_WEB_AGENT || 3);
      await win.webContents.executeJavaScript(
        "(() => { const items = document.querySelectorAll('#agentList .warp-list-item'); if (items[" + agentIndex + "]) items[" + agentIndex + "].click(); })()",
        true,
      );
      await delay(600);
      await win.webContents.executeJavaScript(
        "(() => { const b = document.getElementById('btnSegWebIframe'); if (b) b.click(); })()",
        true,
      );

      let paneState = webPane?.getState() ?? null;
      const deadline = Date.now() + 20_000;
      while (Date.now() < deadline) {
        paneState = webPane?.getState() ?? null;
        if (paneState && (paneState.status === 'ready' || paneState.status === 'error')) break;
        await delay(300);
      }

      const uiState = await win.webContents.executeJavaScript('window.__shellState?.webPane ?? null', true);

      let pageCaptured = false;
      const paneContents = webPane?.getWebContents();
      if (paneContents && !paneContents.isDestroyed()) {
        try {
          const image = await paneContents.capturePage();
          writeFileSync(join(SELFTEST_DIR, 'selftest-web-page.png'), image.toPNG());
          pageCaptured = true;
        } catch (err) {
          consoleLogs.push('[web-page-capture] ' + String(err));
        }
      }

      let windowCaptured = false;
      let windowCaptureSize: { width: number; height: number } | null = null;
      try {
        win.show();
        win.focus();
        await delay(400);
        const windowId = win.getMediaSourceId().split(':')[1];
        if (windowId) {
          const target = join(SELFTEST_DIR, 'selftest-web.png');
          execFileSync('/usr/sbin/screencapture', ['-x', '-l', windowId, target]);
          const size = nativeImage.createFromPath(target).getSize();
          windowCaptureSize = size;
          windowCaptured = size.width > 1000 && size.height > 700;
        }
      } catch (err) {
        consoleLogs.push('[web-window-capture] ' + String(err));
      }

      if (!windowCaptured) {
        try {
          const sources = await desktopCapturer.getSources({
            types: ['window'],
            thumbnailSize: { width: 2498, height: 1680 },
            fetchWindowIcons: false,
          });
          const source = sources.find((s) => s.id === win.getMediaSourceId());
          if (source && !source.thumbnail.isEmpty()) {
            const target = join(SELFTEST_DIR, 'selftest-web.png');
            writeFileSync(target, source.thumbnail.toPNG());
            windowCaptureSize = source.thumbnail.getSize();
            windowCaptured = windowCaptureSize.width > 1000 && windowCaptureSize.height > 700;
          }
        } catch (err) {
          consoleLogs.push('[web-desktop-capture] ' + String(err));
        }
      }

      await win.webContents.executeJavaScript(
        "document.getElementById('btnViewMcpConfig')?.click()",
        true,
      );
      await delay(400);
      const inModal = webPane?.getState() ?? null;

      await win.webContents.executeJavaScript(
        "document.getElementById('btnCloseMcpModalBtn')?.click()",
        true,
      );
      await delay(500);
      const afterModal = webPane?.getState() ?? null;

      await win.webContents.executeJavaScript(
        "document.getElementById('btnSegOfficialUI')?.click()",
        true,
      );
      await delay(400);
      const infoState = webPane?.getState() ?? null;
      const infoUiState = await win.webContents.executeJavaScript(
        'window.__shellState?.webPane ?? null',
        true,
      );

      await win.webContents.executeJavaScript(
        "document.getElementById('btnSegWebIframe')?.click()",
        true,
      );
      await delay(1_000);
      const reopenState = webPane?.getState() ?? null;

      await win.webContents.executeJavaScript(
        "(() => { const items = document.querySelectorAll('#groupChatList .warp-list-item'); if (items[0]) items[0].click(); })()",
        true,
      );
      await delay(600);

      webTest = {
        paneState, uiState, inModal, afterModal,
        infoState, infoUiState, reopenState,
        pageCaptured, windowCaptured, windowCaptureSize,
      };
    } catch (err) {
      consoleLogs.push('[web] ' + String(err));
    }
  }

  let desktopTest: unknown = null;
  let desktopShellBounds: { x: number; y: number; width: number; height: number } | null = null;
  if (process.env.SHELL_SELFTEST_DESKTOP === '1') {
    try {
      await win.webContents.executeJavaScript(
        "(() => { const items = document.querySelectorAll('#agentList .warp-list-item'); if (items[3]) items[3].click(); })()",
        true,
      );
      await delay(700);
      for (let i = 0; i < 20; i++) {
        const ready = await win.webContents.executeJavaScript(
          "(() => { const b = document.getElementById('btnSegDesktop'); return !!b && b.style.display !== 'none'; })()",
          true,
        );
        if (ready) break;
        await delay(200);
      }

      await win.webContents.executeJavaScript(
        "document.getElementById('btnSegDesktop')?.click()",
        true,
      );

      let state: unknown = null;
      const deadline = Date.now() + 20_000;
      while (Date.now() < deadline) {
        state = desktopPane?.getDebugState() ?? null;
        const s = state as { active?: boolean; error?: string } | null;
        if (s && (s.active || s.error)) break;
        await delay(300);
      }

      await delay(600);
      const uiState = await win.webContents.executeJavaScript(
        'window.__shellState?.desktopPane ?? null',
        true,
      );

      let captured = false;
      let captureSize: { width: number; height: number } | null = null;
      try {
        const b = win.getBounds();
        const target = join(SELFTEST_DIR, 'selftest-desktop.png');
        execFileSync('/usr/sbin/screencapture', [
          '-x', '-R',
          [b.x, b.y, b.width, b.height].join(','),
          target,
        ]);
        captureSize = nativeImage.createFromPath(target).getSize();
        captured = captureSize.width > 800 && captureSize.height > 500;
      } catch (err) {
        consoleLogs.push('[desktop-capture] ' + String(err));
      }

      desktopShellBounds = win.getBounds();
      const base = desktopShellBounds;

      let afterTargetMove: unknown = null;
      let afterTargetResize: unknown = null;
      const targetBase = (state as { bounds?: { x: number; y: number; width: number; height: number } } | null)?.bounds;
      if (targetBase) {
        try {
          execFileSync('/usr/bin/osascript', ['-e',
            'tell application "System Events" to tell process "DeepSeek Harness" to set position of first window whose subrole is "AXStandardWindow" to {' + (targetBase.x + 30) + ', ' + (targetBase.y + 20) + '}',
          ]);
          await delay(1_800);
          afterTargetMove = desktopPane?.getDebugState() ?? null;

          execFileSync('/usr/bin/osascript', ['-e',
            'tell application "System Events" to tell process "DeepSeek Harness" to set size of first window whose subrole is "AXStandardWindow" to {' + (targetBase.width + 40) + ', ' + (targetBase.height + 30) + '}',
          ]);
          await delay(1_800);
          afterTargetResize = desktopPane?.getDebugState() ?? null;
        } catch (err) {
          consoleLogs.push('[desktop-target-move] ' + String(err));
        }
      }

      win.setBounds({ ...base, x: base.x + 40, y: base.y + 30 });
      await delay(1_200);
      const afterMove = desktopPane?.getDebugState() ?? null;

      win.setBounds({
        ...base,
        x: base.x + 40,
        y: base.y + 30,
        width: base.width - 80,
        height: base.height - 60,
      });
      await delay(1_200);
      const afterResize = desktopPane?.getDebugState() ?? null;

      win.setBounds(base);
      await delay(1_200);
      const afterShellRestore = desktopPane?.getDebugState() ?? null;

      const reposition = { afterTargetMove, afterTargetResize, afterMove, afterResize, afterShellRestore };

      await win.webContents.executeJavaScript(
        "document.getElementById('btnSegOfficialUI')?.click()",
        true,
      );
      await delay(500);
      const infoState = desktopPane?.getDebugState() ?? null;

      await win.webContents.executeJavaScript(
        "document.getElementById('btnSegDesktop')?.click()",
        true,
      );
      await delay(1_000);
      const reopenState = desktopPane?.getDebugState() ?? null;

      await win.webContents.executeJavaScript(
        "document.getElementById('btnViewMcpConfig')?.click()",
        true,
      );
      await delay(500);
      const modalState = desktopPane?.getDebugState() ?? null;

      await win.webContents.executeJavaScript(
        "document.getElementById('btnCloseMcpModalBtn')?.click()",
        true,
      );
      await delay(800);
      const afterModalState = desktopPane?.getDebugState() ?? null;

      desktopTest = {
        state, uiState, infoState, reopenState, modalState, afterModalState,
        captured, captureSize, reposition,
      };
    } catch (err) {
      consoleLogs.push('[desktop] ' + String(err));
    } finally {
      const restored = await desktopPane?.restoreOriginal('dsh-main');
      desktopPane?.close();
      if (desktopShellBounds) {
        win.setBounds(desktopShellBounds);
        await delay(300);
      }
      await win.webContents.executeJavaScript(
        "(() => { const items = document.querySelectorAll('#groupChatList .warp-list-item'); if (items[0]) items[0].click(); })()",
        true,
      );
      await delay(500);
      desktopTest = { ...(desktopTest as Record<string, unknown> | null), restored };
    }
  }

  let bubbleTest: unknown = null;
  if (process.env.SHELL_SELFTEST_BUBBLES === '1') {
    try {
      const hovered = await win.webContents.executeJavaScript(
        `(() => {
          const b = document.querySelector('.chat-row.own .chat-bubble');
          if (!b) return null;
          b.dispatchEvent(new MouseEvent('mouseenter'));
          return { text: b.textContent };
        })()`,
        true,
      );
      await delay(400);
      const visible = await win.webContents.executeJavaScript(
        `(() => {
          const row = document.querySelector('.chat-row.own');
          const meta = row ? row.querySelector('.chat-meta') : null;
          return {
            show: row ? row.classList.contains('show-meta') : null,
            opacity: meta ? getComputedStyle(meta).opacity : null,
            date: meta ? (meta.querySelector('.chat-time') || {}).textContent : null
          };
        })()`,
        true,
      );

      const image = await win.webContents.capturePage();
      writeFileSync(join(SELFTEST_DIR, 'selftest-bubbles.png'), image.toPNG());

      const clipboardBefore = await clipboard.readText();
      await win.webContents.executeJavaScript(
        "document.querySelector('.chat-row.own [data-action=\"copy\"]')?.click()",
        true,
      );
      await delay(300);
      const copiedText = await clipboard.readText();
      clipboard.writeText(clipboardBefore);

      const edited = await win.webContents.executeJavaScript(
        `(() => {
          const row = document.querySelector('.chat-row.own');
          const edit = row ? row.querySelector('[data-action="edit"]') : null;
          if (edit) edit.click();
          const input = document.getElementById('chatInput');
          return { value: input ? input.value : null };
        })()`,
        true,
      );

      await win.webContents.executeJavaScript(
        `(() => {
          const b = document.querySelector('.chat-row.own .chat-bubble');
          if (b) b.dispatchEvent(new MouseEvent('mouseleave'));
        })()`,
        true,
      );
      await delay(1_000);
      const rowShown = await win.webContents.executeJavaScript(
        `(() => { const row = document.querySelector('.chat-row.own'); return row ? row.classList.contains('show-meta') : null; })()`,
        true,
      );
      await delay(1_000);
      const hidden = await win.webContents.executeJavaScript(
        `(() => { const row = document.querySelector('.chat-row.own'); return row ? !row.classList.contains('show-meta') : null; })()`,
        true,
      );

      bubbleTest = {
        hovered, visible, edited, stillShownAt1s: rowShown, hiddenAfter1_5s: hidden, captured: true,
        copyMatches: copiedText === (hovered as { text?: string } | null)?.text,
      };
    } catch (err) {
      consoleLogs.push('[bubbles] ' + String(err));
    }
  }

  let sendResult: unknown = null;
  let stopResult: unknown = null;

  if (process.env.SHELL_SELFTEST_ACTIONS === '1') {
    try {
      const before = await win.webContents.executeJavaScript(
        'window.__shellState ? window.__shellState.groupMessages : -1',
        true,
      );
      await win.webContents.executeJavaScript(
        "(() => { const el = document.getElementById('chatInput'); el.value = 'selftest send'; el.dispatchEvent(new Event('input', { bubbles: true })); document.getElementById('btnSendMessage').click(); })()",
        true,
      );
      await delay(1_000);
      const after = (await win.webContents.executeJavaScript('window.__shellState ?? null', true)) as
        | { groupMessages?: number; dom?: { blocks?: number }; selected?: unknown; localLines?: string[] }
        | null;
      sendResult = {
        before,
        after: after?.groupMessages,
        blocks: after?.dom?.blocks,
        selected: after?.selected,
        localLines: after?.localLines,
      };
      stopResult = await win.webContents.executeJavaScript(
        '(async () => await window.shell.emergencyStop())()',
        true,
      );
    } catch (err) {
      consoleLogs.push('[actions] ' + String(err));
    }
  }

  // 状态条（步骤 5 验收）：读 renderer 的 status 投影 + main 侧服务状态。
  // 二进制缺失时 available=false、source='fallback'，属正常降级而非失败。
  let statusTest: unknown = null;
  try {
    const projection = await win.webContents.executeJavaScript(
      'window.__shellState ? window.__shellState.status : null', true);
    statusTest = { service: status?.getState() ?? null, projection };
  } catch (err) {
    statusTest = { error: String(err) };
  }

  const report = {
    checkedAt: new Date().toISOString(),
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    node: process.versions.node,
    statusTest,
    channelState,
    layout,
    threadState,
    threadDetail,
    agentShot,
    ptyTest,
    webTest,
    desktopTest,
    bubbleTest,
    sendResult,
    stopResult,
    console: consoleLogs,
  };

  const outDir = SELFTEST_DIR;
  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, 'selftest-report.json'), JSON.stringify(report, null, 2));

  try {
    const image = await win.webContents.capturePage();
    writeFileSync(join(outDir, 'selftest-window.png'), image.toPNG());
  } catch (err) {
    report.console.push('[capturePage] ' + String(err));
  }

  console.log('SHELL_SELFTEST ' + JSON.stringify(report));
  setTimeout(() => app.exit(0), 100);
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
