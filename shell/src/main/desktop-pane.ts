/**
 * DesktopPaneHost —— macOS 浮窗覆盖：把真实桌面 App 的窗口移动到 FG 的屏幕矩形。
 *
 * 不是内嵌：目标 App 仍是独立 NSWindow，输入/渲染都是原生的。用 osascript
 * （System Events / Accessibility）定位和前置；需要「辅助功能」权限。
 */
import { app, BrowserWindow, screen, systemPreferences, type Rectangle } from 'electron';
import { execFile } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { promisify } from 'node:util';
import { loadTrustedPlugins, pluginDesktopApps } from './plugin-meta';
import { resolveHubHome } from './hub-home';
import { isAllowedDesktopDeepLink } from './terminal-session-launcher';

const execFileAsync = promisify(execFile);

export interface DesktopAppSpec {
  appName: string;
  processName: string;
  bundleId: string;
  /** 支持 `open -b <bundle> <cwd>` 以目录打开（如 Qoder）。来自插件 manifest 或 shell-apps.json。 */
  supportsOpenCwd?: boolean;
}

export interface DesktopPaneState {
  agentId: string | null;
  appName: string | null;
  active: boolean;
  visible: boolean;
  bounds: Rectangle | null;
  error: string | null;
  needsAccessibility: boolean;
}

interface OriginalWindow {
  rect: Rectangle;
  pid: number | null;
  spec: DesktopAppSpec;
}

/** 壳窗口事件：目标 App 的贴合矩形要跟着壳走。字面量联合，供 on/off 类型检查。 */
const WIN_EVENTS = ['move', 'resize', 'maximize', 'unmaximize', 'restore', 'enter-full-screen', 'leave-full-screen'] as const;

type WinEvent = typeof WIN_EVENTS[number];

const TERMINAL_CATALOG: Array<{ id: string; name: string; apps: string[]; bundleIds: string[]; processNames?: string[] }> = [
  // System Events 的进程名不一定等于 .app 文件名：WarpOss 实际是 warp-oss。
  { id: 'warp', name: 'Warp', apps: ['Warp.app', 'WarpOss.app'], processNames: ['Warp', 'warp-oss'], bundleIds: ['dev.warp.Warp-Stable', 'dev.warp.WarpOss'] },
  { id: 'iterm2', name: 'iTerm2', apps: ['iTerm.app'], processNames: ['iTerm2'], bundleIds: ['com.googlecode.iterm2'] },
  { id: 'ghostty', name: 'Ghostty', apps: ['Ghostty.app'], bundleIds: ['com.mitchellh.ghostty'] },
  { id: 'wave', name: 'Wave', apps: ['Wave.app'], bundleIds: ['dev.commandline.waveterm'] },
  { id: 'terminal', name: 'Terminal', apps: ['Terminal.app'], bundleIds: ['com.apple.Terminal'] },
];

export const TERMINAL_KEY_PREFIX = 'terminal:';

/**
 * 读取台前调度（Stage Manager）开关。
 * 这是 macOS 的 per-user 偏好，只在 darwin 上有意义；任何读取失败都按「关闭」处理，
 * 保证非 macOS 与异常环境下仍走原有的强制贴合逻辑。
 */
async function readStageManager(): Promise<boolean> {
  if (process.platform !== 'darwin') return false;
  try {
    // 必须是异步：主进程同步 execFileSync 一旦卡住会冻住所有 IPC 与窗口事件。
    const { stdout } = await execFileAsync('defaults', ['read', 'com.apple.WindowManager', 'GloballyEnabled'], {
      encoding: 'utf8',
      timeout: 1500,
      maxBuffer: 64 * 1024,
    });
    return String(stdout ?? '').trim() === '1';
  } catch {
    return false;
  }
}

const DEFAULT_APPS: Record<string, DesktopAppSpec> = {
  'dsh-main': {
    appName: 'DeepSeek Harness',
    processName: 'DeepSeek Harness',
    bundleId: 'com.deepseek.dsh',
  },
};

export class DesktopPaneHost {
  private target: (DesktopAppSpec & { agentId: string }) | null = null;
  /** 同名多实例（如 DSH）时锁定实际有标准窗口的那个 unix pid。 */
  private targetPid: number | null = null;
  private relative: Rectangle | null = null;
  private bounds: Rectangle | null = null;
  private active = false;
  private error: string | null = null;
  private needsAccessibility = false;
  private originals = new Map<string, OriginalWindow>();
  private positionTimer: NodeJS.Timeout | null = null;
  private watchTimer: NodeJS.Timeout | null = null;
  private positionTask: Promise<void> | null = null;
  /** 构造函数里挂的 win 监听，dispose 时逐个退订 */
  private listeners: Array<[WinEvent, () => void]> = [];
  private displayListener: (() => void) | null = null;
  private lastContent: Rectangle | null = null;
  private positioning = false;
  private positionQueued = false;
  /** 排队期间累积的激活意图，避免 position(true) 被吞掉。 */
  private pendingActivate = false;
  /** watchTick 并发守卫：防止 osascript 调用堆积。 */
  private watchBusy = false;
  /** close() 之后抑制 focus 守护重新激活的时间点（epoch ms）。 */
  private suppressUntil = 0;
  /**
   * 台前调度（Stage Manager）是否开启。开启时系统会主动把非当前舞台的窗口
   * 挪到侧边缩略图位，此时不能因为「目标窗口位置不对」就强行拉回——
   * 那样会和系统互相打架，表现为窗口来回跳动。
   */
  private stageManager = false;
  private stageTimer: NodeJS.Timeout | null = null;
  /** 台前调度探测在途标记：15s 轮询 + 手动触发可能重叠，只需一次在跑。 */
  private stageProbe: Promise<void> | null = null;

  constructor(
    private readonly win: BrowserWindow,
    private readonly send: (channel: string, payload: unknown) => void,
  ) {
    const schedule = (): void => this.schedulePosition();
    // Electron 的 on/off 重载不吃联合类型：借宽签名注册，dispose 用同一个退订
    const onWin = win.on as unknown as (event: string, fn: () => void) => void;
    for (const event of WIN_EVENTS) {
      onWin.call(win, event, schedule);
      this.listeners.push([event, schedule]);
    }
    this.displayListener = schedule;
    screen.on('display-metrics-changed', schedule); // 分辨率 / 排列变化
    // 插拔显示器走的是 added/removed，不是 metrics-changed；漏掉会让外窗留在旧坐标。
    screen.on('display-added', schedule);
    screen.on('display-removed', schedule);
  }

  /** 窗口销毁时调用：停表、退监听、放回目标窗口。幂等。 */
  dispose(): void {
    this.stopWatch();
    if (this.positionTimer) { clearTimeout(this.positionTimer); this.positionTimer = null; }
    // Electron 的 off 重载不吃联合类型：借一个宽签名逐个退订
    const off = this.win.off as unknown as (event: string, fn: () => void) => void;
    for (const [event, fn] of this.listeners) {
      try { off.call(this.win, event, fn); } catch { /* 窗口已销毁 */ }
    }
    this.listeners = [];
    if (this.displayListener) {
      try { screen.off('display-metrics-changed', this.displayListener); } catch { /* ignore */ }
      try { screen.off('display-added', this.displayListener); } catch { /* ignore */ }
      try { screen.off('display-removed', this.displayListener); } catch { /* ignore */ }
      this.displayListener = null;
    }
    this.close();
  }

  /** 运行时解析终端 spec：按 .app 实际存在性匹配 bundleId。 */
  resolveTerminal(terminalId: string): (DesktopAppSpec & { terminalId: string }) | null {
    const entry = TERMINAL_CATALOG.find((t) => t.id === terminalId);
    if (!entry) return null;
    // Utilities 是 macOS 自带 Terminal.app 的所在，漏了会误判未安装
    const dirs = ['/Applications', '/System/Applications', '/System/Applications/Utilities', join(homedir(), 'Applications')];
    const found = entry.apps
      .flatMap((app) => dirs.map((d) => join(d, app)))
      .find((p) => existsSync(p));
    if (!found) return null;
    const index = entry.apps.findIndex((app) => found.endsWith('/' + app));
    const bundleId = entry.bundleIds[index] ?? entry.bundleIds[0];
    const appName = entry.apps[index].replace(/\.app$/, '');
    // 进程名以 catalog 的 processNames 为准；没登记时才回退到 .app 文件名。
    const processName = entry.processNames?.[index] ?? appName;
    return { appName, processName, bundleId, terminalId: entry.id };
  }

  /**
   * 只用原生位置打开终端：启动 App、等窗口就绪、记录原始边界，
   * 但不施加壳的贴合矩形。调用方之后可用 setBounds 改为贴合。
   */
  async openTerminalNative(terminalId: string): Promise<DesktopPaneState & { ok: boolean }> {
    const spec = this.resolveTerminal(terminalId);
    if (!spec) {
      return { ok: false, ...this.getState(), error: '本机未安装终端: ' + terminalId };
    }
    const key = TERMINAL_KEY_PREFIX + terminalId;
    if (!systemPreferences.isTrustedAccessibilityClient(false)) {
      systemPreferences.isTrustedAccessibilityClient(true);
      this.needsAccessibility = true;
      return this.fail('需要「辅助功能」权限：系统设置 → 隐私与安全性 → 辅助功能，勾选 Quorum 后重试');
    }
    this.needsAccessibility = false;
    await this.prepareTarget();
    const previousPids = await this.listProcessPids(spec.processName);
    this.target = { ...spec, agentId: key };
    this.targetPid = null;
    this.relative = null;
    this.bounds = null;
    this.active = false;
    this.error = null;
    try {
      // 与桌面 App 路径一致：目标终端可能在别的 Space，壳必须跟随可见，
      // 否则激活终端后用户只看到终端窗口，侧栏/工具栏消失了。
      if (!this.win.isDestroyed()) {
        this.win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
      }
      await sleep(150);
      await execFileAsync('/usr/bin/open', ['-b', spec.bundleId], { timeout: 8000 }).catch(async () => {
        await execFileAsync('/usr/bin/open', ['-a', spec.appName], { timeout: 8000 });
      });
      const pid = await this.waitForWindow(spec.processName, previousPids);
      if (!pid) return this.fail('应用已启动，但没找到可定位的窗口：' + spec.appName);
      this.targetPid = pid;
      const existing = this.originals.get(key);
      if (!existing || existing.pid !== pid) {
        const original = await this.readWindowBounds(spec.processName, pid);
        if (original) this.originals.set(key, { rect: original, pid, spec });
      }
      this.active = false;
      this.emitState();
      return { ok: true, ...this.getState() };
    } catch (err) {
      return this.fail(messageOf(err));
    }
  }

  /** 已安装终端清单（设置页用）。 */
  listTerminals(): Array<{ id: string; name: string; installed: boolean }> {
    return TERMINAL_CATALOG.map((t) => ({ id: t.id, name: t.name, installed: this.resolveTerminal(t.id) !== null }));
  }

  /**
   * 打开并贴合一个终端（CLI Agent 的默认载体）。
   * 复用 open() 的定位/600ms 跟随/还原/dispose 链路；键名为 terminal:<id>。
   */
  async openTerminal(terminalId: string, rect: Rectangle): Promise<DesktopPaneState & { ok: boolean }> {
    const spec = this.resolveTerminal(terminalId);
    if (!spec) {
      return { ok: false, ...this.getState(), error: '本机未安装终端: ' + terminalId + '（可用 warp / iterm2 / ghostty / wave / terminal）' };
    }
    return this.openWithSpec(TERMINAL_KEY_PREFIX + terminalId, spec, rect);
  }

  getApps(): Record<string, DesktopAppSpec> {
    const apps: Record<string, DesktopAppSpec> = {};
    // 优先级：内置默认 < 插件 native.desktop < shell-apps.json（按 agentId 精确配置）。
    for (const [runtimeId, spec] of Object.entries(this.pluginApps())) {
      apps[runtimeId] = spec;
    }
    for (const [agentId, spec] of Object.entries(DEFAULT_APPS)) {
      if (!apps[agentId]) apps[agentId] = spec;
    }
    try {
      const home = resolveHubHome();
      const raw = JSON.parse(readFileSync(join(home, 'shell-apps.json'), 'utf8')) as Record<string, unknown>;
      for (const [agentId, value] of Object.entries(raw)) {
        if (!/^[a-zA-Z0-9._-]+$/.test(agentId)) continue;
        const v = value as Partial<DesktopAppSpec>;
        if (typeof v.appName !== 'string' || typeof v.processName !== 'string' || typeof v.bundleId !== 'string') continue;
        apps[agentId] = { appName: v.appName, processName: v.processName, bundleId: v.bundleId, ...(v.supportsOpenCwd === true ? {supportsOpenCwd: true} : {}) };
      }
    } catch {
      // 没有配置文件是正常情况
    }
    // 兼容旧键：dsh-main 是历史配置里 DSH 桌面应用的 id，
    // 而 Hub 里的 Agent id 是 dsh-desktop。两个键都指向同一份 spec，
    // 否则点 DeepSeek 会落到「未配置桌面应用」的占位页。
    if (apps['dsh-main'] && !apps['dsh-desktop']) {
      apps['dsh-desktop'] = apps['dsh-main'];
    }
    return apps;
  }

  /** 插件声明的桌面应用（按 runtime 索引），读不到时返回空对象。 */
  private pluginApps(): Record<string, DesktopAppSpec> {
    try {
      return pluginDesktopApps(loadTrustedPlugins(resolveHubHome()));
    } catch {
      return {};
    }
  }

  getState(): DesktopPaneState {
    return {
      agentId: this.target?.agentId ?? null,
      appName: this.target?.appName ?? null,
      active: this.active,
      visible: this.active,
      bounds: this.bounds,
      error: this.error,
      needsAccessibility: this.needsAccessibility,
    };
  }

  /** 先按深链/目录打开对应会话，再把目标原生窗口吸附到槽位。rect=null 时按现有窗口位置启动。 */
  async openDesktopSession(agentId: string, rect: Rectangle | null, nav?: {deepLink?: string; cwd?: string}): Promise<DesktopPaneState & { ok: boolean }> {
    const spec = this.getApps()[agentId];
    if (!spec) return this.fail('没有为 ' + agentId + ' 配置桌面应用');
    const supportsOpenCwd = spec.supportsOpenCwd === true || /qoder/i.test(spec.appName);
    let launched = false;
    let previousPids: Set<number> | undefined;
    if (nav?.deepLink && !isAllowedDesktopDeepLink(nav.deepLink)) return this.fail('桌面深链不合法或不在允许列表');
    if (nav?.deepLink) {
      const identity = `${agentId} ${spec.appName} ${spec.processName} ${spec.bundleId}`.toLowerCase();
      if (nav.deepLink.startsWith('codex://') && !/codex/.test(identity)) return this.fail('Codex 深链与目标桌面应用不匹配');
      if (nav.deepLink.startsWith('dsh://') && !/dsh|deepseek/.test(identity)) return this.fail('DSH 深链与目标桌面应用不匹配');
      previousPids = await this.listProcessPids(spec.processName);
      try { await execFileAsync('/usr/bin/open', [nav.deepLink], { timeout: 8000 }); launched = true; }
      catch (err) { return this.fail('深链打开失败: ' + messageOf(err)); }
    } else if (nav?.cwd && (!isAbsolute(nav.cwd) || nav.cwd.startsWith('-') || !(() => { try { return statSync(nav.cwd).isDirectory(); } catch { return false; } })())) {
      return this.fail('工作目录无效: ' + nav.cwd);
    } else if (nav?.cwd && !supportsOpenCwd) {
      return this.fail('桌面应用不支持按工作目录打开: ' + spec.appName);
    } else if (nav?.cwd && supportsOpenCwd) {
      previousPids = await this.listProcessPids(spec.processName);
      try { await execFileAsync('/usr/bin/open', ['-b', spec.bundleId, nav.cwd], { timeout: 8000 }); launched = true; }
      catch (err) { return this.fail('按目录打开失败: ' + messageOf(err)); }
    }
    if (!rect) {
      const previous = { target: this.target, targetPid: this.targetPid, relative: this.relative, bounds: this.bounds, active: this.active, error: this.error, needsAccessibility: this.needsAccessibility };
      await this.prepareTarget();
      this.target = { ...spec, agentId };
      this.targetPid = null;
      this.relative = null;
      this.bounds = null;
      this.error = null;
      this.needsAccessibility = false;
      if (!launched) {
        try {
          await execFileAsync('/usr/bin/open', ['-b', spec.bundleId], { timeout: 8000 });
        } catch {
          try { await execFileAsync('/usr/bin/open', ['-a', spec.appName], { timeout: 8000 }); }
          catch (err) {
            this.target = previous.target; this.targetPid = previous.targetPid; this.relative = previous.relative; this.bounds = previous.bounds;
            this.active = previous.active; this.error = previous.error; this.needsAccessibility = previous.needsAccessibility;
            if (previous.active) this.startWatch();
            this.error = '启动桌面应用失败: ' + messageOf(err);
            this.emitState();
            return { ok: false, ...this.getState() };
          }
        }
      }
      this.active = false; // 只启动未贴合：不要假装 active（focus guard 会误调 activate 并报错）
      this.emitState();
      return { ok: true, ...this.getState() };
    }
    return this.openWithSpec(agentId, spec, rect, launched, previousPids);
  }

  async open(agentId: string, rect: Rectangle): Promise<DesktopPaneState & { ok: boolean }> {
    const spec = this.getApps()[agentId];
    if (!spec) {
      return this.fail('没有为 ' + agentId + ' 配置桌面应用');
    }
    return this.openWithSpec(agentId, spec, rect);
  }

  private async openWithSpec(
    agentId: string,
    spec: DesktopAppSpec,
    rect: Rectangle,
    skipLaunch = false,
    previousPids?: ReadonlySet<number>,
  ): Promise<DesktopPaneState & { ok: boolean }> {
    if (!systemPreferences.isTrustedAccessibilityClient(false)) {
      systemPreferences.isTrustedAccessibilityClient(true);
      this.needsAccessibility = true;
      return this.fail('需要「辅助功能」权限：系统设置 → 隐私与安全性 → 辅助功能，勾选 Quorum 后重试');
    }

    this.needsAccessibility = false;
    await this.prepareTarget();
    const beforePids = previousPids ?? await this.listProcessPids(spec.processName);
    this.target = { ...spec, agentId };
    this.targetPid = null;
    this.relative = sanitizeRect(rect);
    this.bounds = null;
    this.active = false;
    this.error = null;

    try {
      // 目标 App 可能被系统分配到别的 Space；让壳在所有 Space 可见，
      // 这样激活目标 App 后，壳的侧栏/工具栏仍在它周围。
      if (!this.win.isDestroyed()) {
        this.win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
      }
      await sleep(150);

      if (!skipLaunch) {
        await execFileAsync('/usr/bin/open', ['-b', spec.bundleId], { timeout: 8000 }).catch(async () => {
          await execFileAsync('/usr/bin/open', ['-a', spec.appName], { timeout: 8000 });
        });
      }

      const pid = await this.waitForWindow(spec.processName, beforePids);
      if (!pid) return this.fail('应用已启动，但没找到可定位的窗口：' + spec.appName);
      this.targetPid = pid;

      const existing = this.originals.get(agentId);
      if (!existing || existing.pid !== pid) {
        const original = await this.readWindowBounds(spec.processName, pid);
        if (original) this.originals.set(agentId, { rect: original, pid, spec });
      }

      this.active = false;
      await this.position(true);
      if (this.error) return this.fail(this.error);
      this.active = true;
      this.startWatch();
      this.emitState();
      return { ok: true, ...this.getState() };
    } catch (err) {
      return this.fail(messageOf(err));
    }
  }

  setBounds(rect: Rectangle): void {
    const firstRect = this.relative === null;
    this.relative = sanitizeRect(rect);
    if (this.active) this.schedulePosition();
    else if (firstRect && this.target) void this.activate();
    else if (this.positioning) {
      this.positionQueued = true;
      this.pendingActivate = true;
    }
  }

  async activate(): Promise<DesktopPaneState & { ok: boolean }> {
    if (!this.target || !this.relative) {
      return { ok: false, ...this.getState(), error: '没有打开的桌面应用' };
    }
    this.active = false;
    try {
      await this.position(true);
      if (this.error) return this.fail(this.error);
      this.active = true;
      this.startWatch();
      this.emitState();
      return { ok: true, ...this.getState() };
    } catch (err) {
      return this.fail(messageOf(err));
    }
  }

  /** 只把壳切回前台，不动目标 App；它仍在原位置，只是被壳盖住。 */
  hide(): void {
    this.active = false;
    this.error = null;
    this.stopWatch();
    if (!this.win.isDestroyed()) this.win.focus();
    this.emitState();
  }

  close(): void {
    const key = this.target?.agentId;
    const original = key ? this.originals.get(key) : null;
    this.active = false;
    // 关闭后的一小段时间内禁止 focus 守护重新激活：点「会诊群」时
    // 主窗口 focus 事件常在 close 之后才到，会把刚关掉的 pane 又拉回前台。
    this.suppressUntil = Date.now() + 1500;
    this.stopWatch();
    if (this.positionTimer) { clearTimeout(this.positionTimer); this.positionTimer = null; }
    this.positionQueued = false;
    this.pendingActivate = false;
    this.target = null;
    this.targetPid = null;
    this.relative = null;
    this.bounds = null;
    this.error = null;
    const restore = original
      // 离开面板时把目标窗口放回原处，避免它被永久缩成 FG 大小。
      ? (async () => {
        const pending = this.positionTask;
        if (pending) await pending.catch(() => {});
        await this.applyBounds(original.spec.processName, original.rect, false, original.pid).catch(() => {});
      })()
      : Promise.resolve();
    if (!this.win.isDestroyed()) {
      try { this.win.setVisibleOnAllWorkspaces(false); } catch { /* 窗口可能正在销毁 */ }
      // 目标 App 仍可能是最前台；只 focus 壳窗口不够，必须把整个 Electron
      // 应用抢回前台，否则终端窗口会继续盖在刚切回的会诊页上。
      this.win.show();
      this.win.focus();
      app.focus({ steal: true });
      // 还原目标窗口的 AppleScript 可能在 focus 之后才完成，并把目标 App
      // 再次抬到前台；等它落定后再抢一次，保证切回页面时 OMB 是真前台。
      void restore.then(() => {
        if (this.win.isDestroyed()) return;
        this.win.show();
        this.win.focus();
        app.focus({ steal: true });
      });
    }
    this.emitState();
  }

  /** 关闭后的抑制窗口内，focus 守护不应把 pane 重新激活。 */
  canReactivate(): boolean {
    return this.active === true && Date.now() >= this.suppressUntil;
  }

  /** renderer 收到导航点击时提前延长抑制，避免第一次点击只激活窗口。 */
  suppressReactivation(ms: number): void {
    const until = Date.now() + Math.max(0, Math.min(5000, ms));
    if (until > this.suppressUntil) this.suppressUntil = until;
  }

  /** 测试用：把目标 App 的窗口恢复到打开前的位置/尺寸。 */
  async restoreOriginal(agentId?: string): Promise<boolean> {
    const key = agentId || this.target?.agentId;
    if (!key) return false;
    const original = this.originals.get(key);
    if (!original) return false;
    try {
      await this.applyBounds(original.spec.processName, original.rect, false, original.pid);
      return true;
    } catch {
      return false;
    }
  }

  getDebugState(): Record<string, unknown> {
    return {
      ...this.getState(),
      relative: this.relative,
      originals: Object.fromEntries([...this.originals].map(([key, original]) => [key, original.rect])),
    };
  }

  /** 换目标前停掉旧监听，等在途定位落定，再把旧窗口放回原处。 */
  private async prepareTarget(): Promise<void> {
    this.active = false;
    this.stopWatch();
    if (this.positionTimer) { clearTimeout(this.positionTimer); this.positionTimer = null; }
    this.positionQueued = false;
    this.pendingActivate = false;
    let pending = this.positionTask;
    while (pending) {
      await pending.catch(() => {});
      pending = this.positionTask;
    }
    this.active = false;
    this.stopWatch();
    if (this.positionTimer) { clearTimeout(this.positionTimer); this.positionTimer = null; }
    this.positionQueued = false;
    this.pendingActivate = false;
    const original = this.target ? this.originals.get(this.target.agentId) : null;
    if (original) {
      await this.applyBounds(original.spec.processName, original.rect, false, original.pid).catch(() => {});
    }
  }

  private startWatch(): void {
    if (this.watchTimer) return;
    this.lastContent = this.win.getContentBounds();
    void this.refreshStageManager();
    // 台前调度是系统开关，用户可能在壳运行期间切换：低频重读，别每次 tick 都起子进程。
    if (!this.stageTimer) {
      this.stageTimer = setInterval(() => { void this.refreshStageManager(); }, 15000);
    }
    // 事件在 macOS 拖动中不一定连续；用 600ms 轮询兜底，同时检测目标窗口是否被用户拖走。
    this.watchTimer = setInterval(() => { void this.watchTick(); }, 600);
  }

  /** 异步刷新台前调度开关；在途时复用同一个 Promise，避免并发起多个 defaults 进程。 */
  private refreshStageManager(): Promise<void> {
    if (this.stageProbe) return this.stageProbe;
    this.stageProbe = (async () => {
      try {
        this.stageManager = await readStageManager();
      } finally {
        this.stageProbe = null;
      }
    })();
    return this.stageProbe;
  }

  private stopWatch(): void {
    if (this.watchTimer) clearInterval(this.watchTimer);
    this.watchTimer = null;
    if (this.stageTimer) clearInterval(this.stageTimer);
    this.stageTimer = null;
    this.lastContent = null;
  }

  private async watchTick(): Promise<void> {
    if (!this.active || !this.target || this.win.isDestroyed()) return;
    // 并发守卫：watchTick 每 600ms 一次，但里面的 osascript 可能更慢，
    // 不挡住会越堆越多（实测能看到几十个 osascript 同时跑）。
    if (this.watchBusy) return;
    this.watchBusy = true;
    try {
      await this.watchTickInner();
    } finally {
      this.watchBusy = false;
    }
  }

  private async watchTickInner(): Promise<void> {
    if (!this.active || !this.target || this.win.isDestroyed()) return;
    const target = this.target;
    const pid = this.targetPid;
    const content = this.win.getContentBounds();
    // 壳自身几何变化必须跟随——这是「吸附」的语义，任何窗口模式下都要做。
    if (!this.lastContent || rectDiff(content, this.lastContent) > 1) {
      this.lastContent = content;
      this.schedulePosition();
      return;
    }
    // 台前调度会主动挪走非当前舞台的窗口：此时目标窗口「位置不对」是系统行为，
    // 强行拉回会和系统互相打架。只跟随壳自身几何，不再按目标窗口位置纠偏。
    if (this.stageManager) return;
    const actual = await this.readWindowBounds(target.processName, pid);
    if (!this.active || this.target !== target || this.targetPid !== pid) return;
    if (actual && this.bounds && rectDiff(actual, this.bounds) > 3) {
      this.schedulePosition();
    }
  }

  private schedulePosition(): void {
    if (!this.active || !this.relative) return;
    if (this.positionTimer) clearTimeout(this.positionTimer);
    this.positionTimer = setTimeout(() => {
      this.positionTimer = null;
      void this.position(false);
    }, 80);
  }

  private position(activate: boolean): Promise<void> {
    if (!this.target || !this.relative) return Promise.resolve();
    if (this.positionTask) {
      this.positionQueued = true;
      // 排队时保留激活意图：原来直接丢弃 activate=true，
      // 导致「点了 Agent 但窗口没被抬到前台」。
      this.pendingActivate = this.pendingActivate || activate;
      return this.positionTask;
    }
    const target = this.target;
    const pid = this.targetPid;
    const relative = this.relative;
    const task = (async () => {
      this.positioning = true;
      try {
        const screenRect = this.screenBounds(relative);
        await this.applyBounds(target.processName, screenRect, activate, pid);
        if (this.target === target && this.targetPid === pid) {
          this.bounds = screenRect;
          this.error = null;
        }
      } catch (err) {
        if (this.target === target && this.targetPid === pid) {
          this.error = messageOf(err);
          this.needsAccessibility = /assistive|辅助功能|not allowed|-25211|1002/i.test(this.error);
        }
      } finally {
        this.positioning = false;
        this.positionTask = null;
        if (this.positionQueued) {
          this.positionQueued = false;
          const nextActivate = this.pendingActivate || activate;
          this.pendingActivate = false;
          void this.position(nextActivate);
        }
      }
    })();
    this.positionTask = task;
    return task;
  }

  private screenBounds(rect: Rectangle): Rectangle {
    const content = this.win.getContentBounds();
    return {
      x: Math.round(content.x + rect.x),
      y: Math.round(content.y + rect.y),
      width: Math.max(200, Math.round(rect.width)),
      height: Math.max(120, Math.round(rect.height)),
    };
  }

  /** 启动前的进程集合用于区分同名旧实例和本次新实例。 */
  private async listProcessPids(processName: string): Promise<Set<number>> {
    const pids = new Set<number>();
    for (const name of processCandidates(processName)) {
      try {
        const out = await this.runAppleScript([
          'tell application "System Events"',
          '  set found to ""',
          '  repeat with p in (every process whose name is ' + q(name) + ')',
          '    try',
          '      set found to found & (unix id of p as string) & linefeed',
          '    end try',
          '  end repeat',
          '  return found',
          'end tell',
        ]);
        for (const pid of parsePids(out)) pids.add(pid);
      } catch { /* 换下一个候选名 */ }
    }
    return pids;
  }

  /** 同名多实例时优先选新进程，并只接受同一个 PID 上确实存在的窗口。 */
  private async resolveProcess(
    processName: string,
    preferredPids: ReadonlySet<number> = new Set(),
    candidates = processCandidates(processName),
  ): Promise<number | null> {
    const pids = new Set<number>();
    for (const name of candidates) {
      try {
        const out = await this.runAppleScript([
          'tell application "System Events"',
          '  set found to ""',
          '  repeat with p in (every process whose name is ' + q(name) + ')',
          '    try',
          '      if (count of windows of p) > 0 then set found to found & (unix id of p as string) & linefeed',
          '    end try',
          '  end repeat',
          '  return found',
          'end tell',
        ]);
        for (const pid of parsePids(out)) pids.add(pid);
      } catch { /* 换下一个候选名 */ }
    }
    const found = [...pids];
    return found.find((pid) => preferredPids.has(pid)) ?? found[found.length - 1] ?? null;
  }

  private async waitForWindow(processName: string, preferredPids: ReadonlySet<number> = new Set()): Promise<number | null> {
    // 进程名不一定等于 .app 名（WarpOss → warp-oss）。逐个候选尝试，
    // 避免某台机器上 catalog 的名字对不上时直接报「没找到窗口」。
    const candidates = processCandidates(processName);
    for (let i = 0; i < 24; i++) {
      const currentPids = await this.listProcessPids(processName);
      const freshPids = [...currentPids].filter((pid) => !preferredPids.has(pid));
      if (freshPids.length) {
        for (const pid of freshPids) {
          if (await this.hasWindow(pid) === 'OK') return pid;
        }
      } else if (preferredPids.size === 0 || i >= 4) {
        // 已运行中的 App 不会每次都派生新进程；短暂等待新 PID 后再回退旧实例。
        const pid = await this.resolveProcess(processName, preferredPids, candidates);
        if (pid && await this.hasWindow(pid) === 'OK') return pid;
      }
      await sleep(250);
    }
    return null;
  }

  private async hasWindow(target: string | number): Promise<string> {
    try {
      const targetLine = typeof target === 'number'
        ? '  set theProc to first process whose unix id is ' + target
        : '  if not (exists process ' + q(target) + ') then return "NO_PROCESS"\n  set theProc to process ' + q(target);
      const out = await this.runAppleScript([
        'tell application "System Events"',
        targetLine,
        '  tell theProc',
        '    if (count of windows) is 0 then return "NO_WINDOW"',
        '    return "OK"',
        '  end tell',
        'end tell',
      ]);
      return out;
    } catch {
      return 'ERROR';
    }
  }

  private async readWindowBounds(processName: string, pid: number | null): Promise<Rectangle | null> {
    try {
      const targetLine = pid
        ? '  set theProc to first process whose unix id is ' + pid
        : '  set theProc to process ' + q(processName);
      const out = await this.runAppleScript([
        'tell application "System Events"',
        targetLine,
        '  tell theProc',
        '    set w to missing value',
        '    try',
        '      set w to first window whose subrole is "AXStandardWindow"',
        '    end try',
        '    if w is missing value then set w to window 1',
        '    set p to position of w',
        '    set s to size of w',
        '    return (item 1 of p as string) & "," & (item 2 of p as string) & "," & (item 1 of s as string) & "," & (item 2 of s as string)',
        '  end tell',
        'end tell',
      ]);
      const [x, y, width, height] = out.split(',').map((n) => Number(n.trim()));
      if (![x, y, width, height].every((n) => Number.isFinite(n))) return null;
      return { x, y, width, height };
    } catch {
      return null;
    }
  }

  private async applyBounds(processName: string, rect: Rectangle, activate: boolean, pid: number | null): Promise<void> {
    const targetLine = pid
      ? '  set theProc to first process whose unix id is ' + pid
        : '  set theProc to process ' + q(processName);
    const lines = [
      'tell application "System Events"',
      targetLine,
      '  tell theProc',
      ...(activate ? ['    set frontmost to true'] : []),
      '    set w to missing value',
      '    try',
      '      set w to first window whose subrole is "AXStandardWindow"',
      '    end try',
      '    if w is missing value then set w to window 1',
      '    set position of w to {' + Math.round(rect.x) + ', ' + Math.round(rect.y) + '}',
      '    set size of w to {' + Math.round(rect.width) + ', ' + Math.round(rect.height) + '}',
      '  end tell',
      'end tell',
    ];
    await this.runAppleScript(lines);
    if (activate) this.bounds = rect;
  }

  private async runAppleScript(lines: string[]): Promise<string> {
    const args: string[] = [];
    for (const line of lines) args.push('-e', line);
    const { stdout } = await execFileAsync('/usr/bin/osascript', args, { timeout: 8000 });
    return String(stdout).trim();
  }

  private fail(message: string): DesktopPaneState & { ok: boolean } {
    this.error = message;
    this.active = false;
    this.emitState();
    return { ok: false, ...this.getState() };
  }

  private emitState(): void {
    if (this.win.isDestroyed()) return;
    this.send('desktoppane:state', this.getDebugState());
  }
}

/**
 * 同一个 App 在不同机器上的 System Events 进程名可能是 .app 名、小写连字符名或带空格名。
 * 依次尝试，避免因为一个名字对不上就判定「没有窗口」。
 */
function processCandidates(processName: string): string[] {
  const names = new Set<string>();
  const push = (value: string) => { const v = value.trim(); if (v) names.add(v); };
  const base = processName.replace(/\.app$/i, '');
  push(processName);
  push(base);
  push(base.toLowerCase());
  // WarpOss → warp-oss：驼峰边界插连字符，再小写
  push(base.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase());
  push(base.replace(/\s+/g, '-').toLowerCase());
  push(base.replace(/-/g, ' '));
  return [...names];
}

function parsePids(out: string): number[] {
  return [...new Set(out.split(/[\s,]+/).map(Number).filter((pid) => Number.isInteger(pid) && pid > 0))];
}

function q(value: string): string {
  return '"' + value.replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"';
}

function sanitizeRect(rect: Rectangle): Rectangle {
  return {
    x: Number.isFinite(rect.x) ? rect.x : 0,
    y: Number.isFinite(rect.y) ? rect.y : 0,
    width: Number.isFinite(rect.width) ? Math.max(1, rect.width) : 1,
    height: Number.isFinite(rect.height) ? Math.max(1, rect.height) : 1,
  };
}

function rectDiff(a: Rectangle, b: Rectangle): number {
  return Math.max(
    Math.abs(a.x - b.x),
    Math.abs(a.y - b.y),
    Math.abs(a.width - b.width),
    Math.abs(a.height - b.height),
  );
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function messageOf(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err);
}
