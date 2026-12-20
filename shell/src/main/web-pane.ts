/**
 * WebPaneHost —— 在 FG 区域用 WebContentsView 显示网页版 AI。
 *
 * 边界：
 * - 只允许打开已知的网页版 AI 域名（初始 URL 白名单），导航允许 https（登录会跳转）。
 * - 插件 native.web 暂不接受：Chromium 无法按导航请求固定 DNS，存在 rebinding 风险。
 * - 每家一个 persist 分区，登录态独立且可复用；不注入 preload、不开放 Node。
 * - 原生视图永远盖在 HTML 之上，所以渲染层打开模态/切视图时必须显式 setVisible(false)。
 */
import { BrowserWindow, WebContentsView, session, type Rectangle } from 'electron';
import { isBlockedHost, resolvePublicHost } from './host-guard';

export type WebPaneStatus = 'idle' | 'loading' | 'ready' | 'error' | 'closed';

export interface WebPaneState {
  agentId: string | null;
  url: string | null;
  partition: string | null;
  status: WebPaneStatus;
  title: string;
  error: string | null;
  visible: boolean;
  bounds: Rectangle | null;
}

interface WebPaneTarget {
  agentId: string;
  url: string;
  partition: string;
}

const WEB_AI_HOSTS = new Set([
  'claude.ai',
  'chat.deepseek.com',
  'chatgpt.com',
  'chat.openai.com',
  'gemini.google.com',
  'opencode.ai',
]);

const CHROME_MAJOR = process.versions.chrome.split('.')[0] ?? '152';
const CHROME_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/' + CHROME_MAJOR + '.0.0.0 Safari/537.36';

export class WebPaneHost {
  private view: WebContentsView | null = null;
  private target: WebPaneTarget | null = null;
  private visible = false;
  private bounds: Rectangle | null = null;
  /** renderer 上报的原始矩形（未 clamp）；窗口尺寸变化后按它重算。 */
  private lastRect: Rectangle | null = null;
  private status: WebPaneStatus = 'idle';
  private title = '';
  private error: string | null = null;

  constructor(
    private readonly win: BrowserWindow,
    private readonly send: (channel: string, payload: unknown) => void,
  ) {
    // renderer 刷新后原生视图会悬空，直接收掉。
    win.webContents.on('did-start-loading', () => {
      if (this.view) this.close();
    });
    // 窗口尺寸/全屏切换后必须重算：bounds 是相对 content 的，不重算会停在旧坐标被遮挡。
    const events = ['resize', 'maximize', 'unmaximize', 'restore', 'enter-full-screen', 'leave-full-screen'] as const;
    // Electron 的 on() 重载不接受联合类型，按 desktop-pane 的做法走一次窄化调用。
    const onWin = win.on.bind(win) as unknown as (e: string, cb: () => void) => void;
    for (const name of events) {
      onWin(name, () => {
        this.resyncBounds();
        // macOS 进出全屏会换窗口层级，重新挂一次确保原生层仍在最上。
        // addChildView 对已在列表里的 view 不是幂等操作，先判断再挂，并兜一层异常。
        if ((name === 'enter-full-screen' || name === 'leave-full-screen') && this.view) {
          try {
            const kids = this.win.contentView.children as unknown[];
            if (!kids.includes(this.view)) this.win.contentView.addChildView(this.view);
          } catch { /* 平台不支持 children 枚举时忽略，视图仍在并会被重算位置 */ }
        }
      });
    }
  }

  getState(): WebPaneState {
    return {
      agentId: this.target?.agentId ?? null,
      url: this.target?.url ?? null,
      partition: this.target?.partition ?? null,
      status: this.status,
      title: this.title,
      error: this.error,
      visible: this.visible,
      bounds: this.bounds,
    };
  }

  getWebContents() {
    return this.view?.webContents ?? null;
  }

  open(agentId: string, rawUrl: string): WebPaneState {
    if (!/^[a-zA-Z0-9._-]+$/.test(agentId)) throw new Error('非法 agentId');
    const url = parseInitialUrl(rawUrl);

    // 同一个网页：保留页面状态，只切回可见。
    if (this.view && this.target && this.target.agentId === agentId && this.target.url === url.toString()) {
      this.setVisible(true);
      return this.getState();
    }

    this.close();

    const partition = partitionFor(url);
    const ses = session.fromPartition(partition);
    // Chromium 没有公开的按请求 DNS lookup 注入 API；每个网络 hop（含重定向）
    // 都用 Node 与 Chromium resolver 校验全部 A/AAAA，重定向的实际 peer IP 也再校验。
    // shortcut: Chromium navigation cannot pin DNS per request; upgrade if Electron exposes host resolver rules.
    ses.webRequest.onBeforeRequest((details, callback) => {
      void isPublicNetworkUrl(details.url, ses).then((ok) => callback({ cancel: !ok }));
    });
    ses.webRequest.onBeforeRedirect((details) => {
      if (details.ip && isBlockedHost(details.ip)) details.webContents?.stop();
      void isPublicNetworkUrl(details.redirectURL, ses).then((ok) => { if (!ok) details.webContents?.stop(); });
    });
    ses.setPermissionRequestHandler((_wc, permission, callback) => {
      // 网页 AI 常见需求里只放剪贴板写入；通知/定位/摄像头一律拒绝。
      callback(permission === 'clipboard-sanitized-write');
    });

    const view = new WebContentsView({
      webPreferences: {
        partition,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        spellcheck: true,
      },
    });

    this.win.contentView.addChildView(view);
    view.setBackgroundColor('#1d2022');
    view.setVisible(false);
    view.webContents.setUserAgent(CHROME_UA);

    view.webContents.setWindowOpenHandler(({ url: popupUrl }) => {
      // 登录/OAuth 弹窗：只允许 https 且非环回/私网，沿用同一分区。
      if (!/^https:\/\//i.test(popupUrl)) return { action: 'deny' };
      try {
        if (isBlockedHost(new URL(popupUrl).hostname)) return { action: 'deny' };
      } catch {
        return { action: 'deny' };
      }
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          width: 1000,
          height: 760,
          autoHideMenuBar: true,
          webPreferences: {
            partition,
            sandbox: true,
            contextIsolation: true,
            nodeIntegration: false,
          },
        },
      };
    });

    view.webContents.on('will-navigate', (event, targetUrl) => {
      // 只放行 https：http:// 明文与 file:// 等一律拦下，防止降级与本地文件读取。
      if (!/^https:\/\//i.test(targetUrl)) {
        event.preventDefault();
        return;
      }
      try {
        if (isBlockedHost(new URL(targetUrl).hostname)) event.preventDefault();
      } catch {
        event.preventDefault();
      }
    });

    // 弹窗是全新的 webContents，不会继承父窗口的 will-navigate 守卫：
    // 登录成功后它可以被导航到任意 http/file 页面。这里补上同一套规则。
    view.webContents.on('did-create-window', (child) => {
      const guard = (event: Electron.Event, targetUrl: string): void => {
        if (!/^https:\/\//i.test(targetUrl)) {
          event.preventDefault();
          return;
        }
        try {
          if (isBlockedHost(new URL(targetUrl).hostname)) event.preventDefault();
        } catch {
          event.preventDefault();
        }
      };
      child.webContents.on('will-navigate', guard);
      child.webContents.setWindowOpenHandler(({ url: nested }) => {
        if (!/^https:\/\//i.test(nested)) return { action: 'deny' };
        try {
          return isBlockedHost(new URL(nested).hostname) ? { action: 'deny' } : { action: 'allow' };
        } catch {
          return { action: 'deny' };
        }
      });
    });

    view.webContents.on('did-start-loading', () => {
      this.status = 'loading';
      this.error = null;
      this.emitState();
    });

    view.webContents.on('did-finish-load', () => {
      this.status = 'ready';
      this.error = null;
      this.title = view.webContents.getTitle();
      this.emitState();
    });

    view.webContents.on('dom-ready', () => {
      // 有些页面会保持长连接，did-finish-load 迟迟不来；DOM ready 已足够展示。
      if (this.status === 'error' || this.status === 'ready') return;
      this.status = 'ready';
      this.error = null;
      this.title = view.webContents.getTitle();
      this.emitState();
    });

    view.webContents.on('page-title-updated', (_event, title) => {
      this.title = title;
      this.emitState();
    });

    view.webContents.on('did-fail-load', (_event, code, description, validatedURL, isMainFrame) => {
      if (!isMainFrame || code === -3) return; // -3 = ERR_ABORTED
      this.status = 'error';
      this.error = description + ' (' + code + ') ' + validatedURL;
      this.emitState();
    });

    view.webContents.on('render-process-gone', (_event, details) => {
      this.status = 'error';
      this.error = '网页进程退出：' + details.reason;
      this.emitState();
    });

    this.view = view;
    this.target = { agentId, url: url.toString(), partition };
    this.status = 'loading';
    this.title = '';
    this.error = null;
    // 先给 bounds 再显示：反过来会先在新视图的默认位置闪一下再跳到位。
    if (this.lastRect) this.applyBounds(this.lastRect);
    this.visible = true;
    view.setVisible(true);
    this.emitState();

    view.webContents.loadURL(url.toString()).catch((err: unknown) => {
      this.status = 'error';
      this.error = err instanceof Error ? err.message : String(err);
      this.emitState();
    });

    return this.getState();
  }

  setBounds(rect: Rectangle): void {
    if (!this.view) return;
    this.lastRect = { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
    this.applyBounds(rect);
  }

  /** 按上次上报的矩形重新贴合当前 content 尺寸。 */
  private resyncBounds(): void {
    if (!this.view || !this.lastRect) return;
    this.applyBounds(this.lastRect);
  }

  private applyBounds(rect: Rectangle): void {
    if (!this.view) return;
    const [cw, ch] = this.win.getContentSize();
    const x = clamp(Math.round(rect.x), 0, Math.max(0, cw - 1));
    const y = clamp(Math.round(rect.y), 0, Math.max(0, ch - 1));
    const width = clamp(Math.round(rect.width), 1, Math.max(1, cw - x));
    const height = clamp(Math.round(rect.height), 1, Math.max(1, ch - y));
    const b = { x, y, width, height };
    this.bounds = b;
    this.view.setBounds(b);
  }

  setVisible(visible: boolean): void {
    this.visible = Boolean(visible) && Boolean(this.view);
    if (this.view) this.view.setVisible(this.visible);
    this.emitState();
  }

  reload(): void {
    if (!this.view) return;
    this.status = 'loading';
    this.error = null;
    this.emitState();
    this.view.webContents.reload();
  }

  close(): void {
    if (!this.view) return;
    const view = this.view;
    this.view = null;
    this.target = null;
    this.visible = false;
    this.bounds = null;
    // 清空 lastRect：否则下次 open 会先跳到上一次的旧位置。
    this.lastRect = null;
    this.status = 'closed';
    this.title = '';
    this.error = null;
    try {
      this.win.contentView.removeChildView(view);
    } catch {
      // 窗口可能已经关闭
    }
    try {
      if (!view.webContents.isDestroyed()) view.webContents.close();
    } catch {
      // 忽略销毁期异常
    }
    this.emitState();
  }

  private emitState(): void {
    if (this.win.isDestroyed()) return;
    this.send('webpane:state', this.getState());
  }
}

function parseInitialUrl(rawUrl: string): URL {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new Error('无效的网页地址');
  }
  if (url.protocol !== 'https:') throw new Error('只允许 https 网页');
  if (url.username || url.password) throw new Error('网页地址不能包含凭据');
  const host = url.hostname.toLowerCase();
  if (!WEB_AI_HOSTS.has(host)) {
    throw new Error('插件网页导航已禁用：Chromium 无法安全固定 DNS 地址');
  }
  if (isBlockedHost(host)) {
    throw new Error('插件网页地址不能是环回或私网：' + host);
  }
  return url;
}

async function isPublicNetworkUrl(rawUrl: string, ses: Electron.Session): Promise<boolean> {
  try {
    const url = new URL(rawUrl);
    if (url.protocol !== 'http:' && url.protocol !== 'https:' && url.protocol !== 'ws:' && url.protocol !== 'wss:') return true;
    if ((url.protocol !== 'https:' && url.protocol !== 'wss:') || url.username || url.password) return false;
    await resolvePublicHost(url.hostname);
    // allowed 让校验结果进入 Chromium resolver cache，随后导航复用同一份答案。
    const resolved = await Promise.allSettled([
      ses.resolveHost(url.hostname, { queryType: 'A', source: 'any', cacheUsage: 'allowed' }),
      ses.resolveHost(url.hostname, { queryType: 'AAAA', source: 'any', cacheUsage: 'allowed' }),
    ]);
    let endpoints = 0;
    for (const result of resolved) {
      if (result.status === 'rejected') continue;
      for (const endpoint of result.value.endpoints) {
        endpoints++;
        if (isBlockedHost(endpoint.address)) return false;
      }
    }
    if (endpoints === 0) return false;
    return true;
  } catch {
    return false;
  }
}

function partitionFor(url: URL): string {
  const host = url.hostname.replace(/[^a-z0-9.-]/gi, '_');
  return 'persist:web:' + host + (url.port ? '_' + url.port : '');
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, value));
}
