import { app, BrowserWindow, clipboard, dialog, ipcMain, Notification, shell } from 'electron';
import { writeDshFocus } from './dsh-focus-bridge.js';
import { isAllowedDesktopDeepLink, openInTerminalTab, posixQuote, writeLauncherScript } from './terminal-session-launcher.js';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { spawn } from 'node:child_process';
import type { LookupAddress } from 'node:dns';
import { request as httpsRequest } from 'node:https';
import { homedir } from 'node:os';
import type { HubClient } from './hub-client';
import { isBlockedHost, pinnedLookup, resolvePublicHost } from './host-guard';
import type { WebPaneHost } from './web-pane';
import type { DesktopPaneHost } from './desktop-pane';
import type { StatusClient } from './status-client';
import { resolveHubHome } from './hub-home';
import { loadTrustedPlugins } from './plugin-meta';

const SAFE_LAUNCH_COMMANDS = new Set(['claude', 'dsh', 'codex', 'opencode', 'qoder', 'qodercli', 'qoderclicn', 'pi']);
const SAFE_ARG_RE = /^(?:--?[A-Za-z0-9][A-Za-z0-9-]*|[A-Za-z0-9][A-Za-z0-9._:@\/=-]{0,160}|-)$/;
function safeLaunchCommand(command: string): boolean {
  if (typeof command !== 'string' || !command) return false;
  if (SAFE_LAUNCH_COMMANDS.has(command)) return true;
  if (!isAbsolute(command)) return false;
  const resolved = resolve(command);
  const bundledDsh = [
    '/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh',
    join(homedir(), 'Applications', 'DeepSeek Harness.app', 'Contents', 'Resources', 'runtime', 'cli', 'bin', 'dsh'),
  ];
  if (bundledDsh.some((p) => resolve(p) === resolved)) return existsSync(resolved);
  const binDirs = ['/usr/local/bin', '/opt/homebrew/bin', join(homedir(), '.local', 'bin'), join(homedir(), '.qoder-cn', 'bin'), join(homedir(), '.qoder', 'bin')];
  return binDirs.includes(dirname(resolved)) && SAFE_LAUNCH_COMMANDS.has(basename(resolved)) && existsSync(resolved);
}
function safeLaunchCwd(cwd: string): boolean {
  if (typeof cwd !== 'string' || !cwd || !isAbsolute(cwd) || !existsSync(cwd)) return false;
  try { return statSync(cwd).isDirectory(); } catch { return false; }
}
function safeLaunchArgs(args: string[]): boolean {
  return Array.isArray(args) && args.every((a) => typeof a === 'string' && SAFE_ARG_RE.test(a));
}

function fetchPinnedHttps(url: URL, addresses: LookupAddress[], signal: AbortSignal): Promise<{ status: number; contentType: string; body: Buffer }> {
  return new Promise((resolve, reject) => {
    const req = httpsRequest(url, {
      method: 'GET',
      agent: false,
      lookup: pinnedLookup(addresses),
      signal,
    }, (res) => {
      const chunks: Buffer[] = [];
      let size = 0;
      res.on('data', (chunk: Buffer) => {
        size += chunk.length;
        if (size > 2 * 1024 * 1024) {
          req.destroy(new Error('图片超过 2 MiB'));
          return;
        }
        chunks.push(chunk);
      });
      res.on('end', () => resolve({
        status: res.statusCode ?? 0,
        contentType: String(res.headers['content-type'] ?? ''),
        body: Buffer.concat(chunks),
      }));
      res.on('error', reject);
    });
    req.on('error', reject);
    req.end();
  });
}

const isDshFamily = (runtime: string) => /^dsh($|-)/i.test(runtime) || String(runtime).toLowerCase() === 'deepseek-harness';

/** IPC 白名单：renderer 只能调用这里显式列出的能力。 */
function pruneScreenshotCache(dir: string): void {
  try {
    if (!existsSync(dir)) return;
    const maxBytes = Math.max(1024 * 1024, Number(process.env.QUORUM_SCREENSHOT_CACHE_BYTES ?? 50 * 1024 * 1024));
    const maxAgeMs = Math.max(3600, Number(process.env.QUORUM_SCREENSHOT_MAX_AGE_S ?? 30 * 24 * 3600)) * 1000;
    const now = Date.now();
    const files = readdirSync(dir).map((name) => {
      const path = join(dir, name);
      const stat = statSync(path);
      return { path, size: stat.size, mtime: stat.mtimeMs };
    }).sort((a, b) => a.mtime - b.mtime);
    let total = files.reduce((sum, file) => sum + file.size, 0);
    for (const file of files) {
      if (total <= maxBytes && now - file.mtime <= maxAgeMs) continue;
      try { unlinkSync(file.path); total -= file.size; } catch { /* 跳过 */ }
    }
  } catch { /* 缓存淘汰失败不影响读取 */ }
}

export function registerIpc(
  hub: HubClient,
  getWebPane: () => WebPaneHost | null,
  getDesktopPane: () => DesktopPaneHost | null,
  getStatus: () => StatusClient | null,
): void {
  const webPane = (): WebPaneHost => {
    const host = getWebPane();
    if (!host) throw new Error('窗口尚未就绪');
    return host;
  };
  const desktopPane = (): DesktopPaneHost => {
    const host = getDesktopPane();
    if (!host) throw new Error('窗口尚未就绪');
    return host;
  };
  // 全屏走 simple fullscreen：窗口留在当前 Space，贴合的原生 pane 才能盖在上面。
  ipcMain.handle('shell:toggleFullScreen', (evt) => {
    const win = BrowserWindow.fromWebContents(evt.sender);
    if (!win || win.isDestroyed()) return false;
    const next = !win.isSimpleFullScreen();
    win.setSimpleFullScreen(next);
    return next;
  });

  // CLI Agent 完成提醒：终端窗口在前台时 OMB toast 看不见，用系统通知兜底。
  ipcMain.handle('shell:notify', (_evt, payload: unknown) => {
    const input = (payload ?? {}) as {title?: string; body?: string};
    if (!Notification.isSupported()) return false;
    try {
      new Notification({
        title: String(input.title || 'Quorum'),
        body: String(input.body || ''),
      }).show();
      return true;
    } catch {
      return false;
    }
  });

  // Markdown 气泡的「复制」按钮走这里（preload 暴露为 shell.copyText）。
  ipcMain.handle('shell:copyText', (_evt, text: unknown) => {
    clipboard.writeText(String(text ?? ''));
    return true;
  });

  ipcMain.handle('shell:snapshot', () => hub.snapshot());

  // 已信任插件的元数据（只读）：renderer 用来合并分组、颜色、图标与原生入口。
  ipcMain.handle('shell:plugin-screenshot', async (_event, rawUrl: unknown) => {
    const url = String(rawUrl ?? '');
    if (!/^https:\/\//i.test(url)) return '';
    // 只拦重定向是不够的：直连内网地址同样能打通（SSRF）。这里校验主机。
    let target: URL;
    try {
      target = new URL(url);
      if (target.username || target.password || isBlockedHost(target.hostname)) return '';
    } catch {
      return '';
    }
    const hash = createHash('sha256').update(url).digest('hex');
    const dir = join(resolveHubHome(), 'plugin-screenshots');
    pruneScreenshotCache(dir);
    const path = join(dir, hash + '.img');
    try {
      if (existsSync(path)) {
        const bytes = readFileSync(path);
        return 'data:image/*;base64,' + bytes.toString('base64');
      }
      // 不跟随重定向：否则 302 能把请求带到内网地址（SSRF）。
      const addresses = await resolvePublicHost(target.hostname);
      const res = await fetchPinnedHttps(target, addresses, AbortSignal.timeout(5000));
      if (res.status >= 300 && res.status < 400) return '';
      if (res.status < 200 || res.status >= 300) return '';
      const type = res.contentType;
      if (!/^image\//i.test(type)) return '';
      const bytes = res.body;
      if (bytes.length > 2 * 1024 * 1024) return '';
      mkdirSync(dir, { recursive: true });
      writeFileSync(path, bytes, { mode: 0o600 });
      return 'data:' + type + ';base64,' + bytes.toString('base64');
    } catch {
      return '';
    }
  });

  ipcMain.handle('shell:plugin-install', async (_event, rawId: unknown) => {
    const id = String(rawId ?? '');
    // 首字符不允许 - 或 .：否则 `--home` 之类会被当成 CLI flag 注入。
    if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(id)) return { ok: false, error: '插件 id 非法' };
    const candidates = [
      // 打包版：Hub 被放到 Contents/Resources/hub（extraResource），
      // 不查这里的话打包后插件安装/索引 100% 失败。
      join(process.resourcesPath, 'hub', 'main.js'),
      resolve(__dirname, '../../../dist/main.js'),
      join(app.getAppPath(), 'dist/main.js'),
      join(app.getAppPath(), '../dist/main.js'),
    ];
    const cli = candidates.find((path) => existsSync(path));
    if (!cli) return { ok: false, error: '找不到 agent-hub CLI 入口' };
    return await new Promise((resolvePromise) => {
      const child = spawn(process.execPath, [cli, 'plugin', 'install', id, '--home', resolveHubHome()], {
        env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let output = '';
      child.stdout.on('data', (chunk) => { output += chunk; });
      child.stderr.on('data', (chunk) => { output += chunk; });
      child.on('error', (err) => resolvePromise({ ok: false, error: err.message }));
      child.on('exit', (code) => resolvePromise({ ok: code === 0, output, code }));
    });
  });

  ipcMain.handle('shell:plugin-index-load', async (_event, rawUrl: unknown) => {
    const url = String(rawUrl ?? '').trim();
    if (!/^https:\/\//i.test(url)) return { ok: false, error: '索引地址必须是 https' };
    const candidates = [
      // 打包版：Hub 被放到 Contents/Resources/hub（extraResource），
      // 不查这里的话打包后插件安装/索引 100% 失败。
      join(process.resourcesPath, 'hub', 'main.js'),
      resolve(__dirname, '../../../dist/main.js'),
      join(app.getAppPath(), 'dist/main.js'),
      join(app.getAppPath(), '../dist/main.js'),
    ];
    const cli = candidates.find((path) => existsSync(path));
    if (!cli) return { ok: false, error: '找不到 agent-hub CLI 入口' };
    return await new Promise((resolvePromise) => {
      const child = spawn(process.execPath, [cli, 'plugin', 'index', url, '--home', resolveHubHome()], {
        env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let output = '';
      child.stdout.on('data', (chunk) => { output += chunk; });
      child.stderr.on('data', (chunk) => { output += chunk; });
      child.on('error', (err) => resolvePromise({ ok: false, error: err.message }));
      child.on('exit', (code) => resolvePromise({ ok: code === 0, output, code }));
    });
  });

  ipcMain.handle('shell:plugin-index', () => {
    try {
      const raw = JSON.parse(readFileSync(join(resolveHubHome(), 'plugins-index.json'), 'utf8')) as { index?: { plugins?: unknown[] } };
      return raw.index?.plugins ?? [];
    } catch {
      return [];
    }
  });

  ipcMain.handle('shell:plugins', () => {
    try {
      return loadTrustedPlugins(resolveHubHome());
    } catch {
      return [];
    }
  });

  ipcMain.handle('shell:thread', (_evt, id: unknown) => hub.getThread(String(id ?? '')));

  // 目录选择器：新建工作区要挑一个真实存在的目录（Orca 的 Project 选择器等价物）。
  ipcMain.handle('shell:pickDirectory', async (_evt, options: unknown) => {
    const raw = (options ?? {}) as { defaultPath?: unknown; title?: unknown };
    const result = await dialog.showOpenDialog({
      title: typeof raw.title === 'string' && raw.title ? raw.title : '选择工作区目录',
      defaultPath: typeof raw.defaultPath === 'string' && raw.defaultPath ? raw.defaultPath : undefined,
      properties: ['openDirectory', 'createDirectory'],
    });
    if (result.canceled || !result.filePaths.length) return '';
    return result.filePaths[0];
  });

  // 工作区（目录 + 参与 Agent）：Orca worktree 卡片层的等价物。
  ipcMain.handle('shell:workspaceThreads', (_evt, id: unknown) => hub.listWorkspaceThreads(String(id ?? '')));
  ipcMain.handle('shell:postWorkspaceMessage', async (_evt, id: unknown, input: unknown) => {
    const raw = (input ?? {}) as { text?: unknown; to?: unknown; wait?: unknown; new_thread?: unknown };
    return hub.postWorkspaceMessage(String(id ?? ''), {
      text: String(raw.text ?? ''),
      ...(typeof raw.to === 'string' ? { to: raw.to } : {}),
      ...(typeof raw.wait === 'boolean' ? { wait: raw.wait } : {}),
      ...(raw.new_thread === true ? { new_thread: true } : {}),
    });
  });
  // 会话接力：Hub 仲裁 → DSH focus / 桌面深链 / CLI launcher → 原生视图。
  ipcMain.handle('shell:attachAgentSession', async (_evt, input: unknown) => {
    const raw = (input ?? {}) as {threadId?: unknown; surface?: unknown};
    const threadId = String(raw.threadId ?? '');
    if (!threadId) return {mode: 'detail', reason: '缺少 threadId'};
    const surface = raw.surface === 'terminal' || raw.surface === 'web' || raw.surface === 'desktop' ? raw.surface : undefined;
    let descriptor: Awaited<ReturnType<HubClient['getThreadAttachDescriptor']>>;
    try { descriptor = await hub.getThreadAttachDescriptor(threadId, surface); }
    catch (err) { return {mode: 'detail', reason: '查询会话接力信息失败: ' + String(err instanceof Error ? err.message : err)}; }
    const agentId = typeof descriptor.agentId === 'string' ? descriptor.agentId : '';
    if (!agentId) return {mode: 'detail', reason: 'Hub 未返回目标 agentId', descriptor};
    const sessionId = typeof descriptor.sessionId === 'string' ? descriptor.sessionId : '';
    const cwd = typeof descriptor.cwd === 'string' ? descriptor.cwd : '';
    const handoffText = typeof descriptor.handoffText === 'string' ? descriptor.handoffText : '';
    if (descriptor.mode === 'web-session' && typeof descriptor.webUrl === 'string') {
      try {
        await webPane().open(agentId, descriptor.webUrl);
        return {mode: 'web', url: descriptor.webUrl, descriptor};
      } catch (err) {
        // 网页窗未就绪 / URL 未过白名单：回退 detail，不要整段 reject。
        return {mode: 'detail', reason: '网页会话打开失败: ' + String(err instanceof Error ? err.message : err), descriptor};
      }
    }
    if (descriptor.mode === 'cli-resume') {
      const cli = descriptor.cli ?? undefined;
      if (!cli?.command || !Array.isArray(cli.args) || cli.args.length === 0 || !safeLaunchCommand(cli.command) || !safeLaunchArgs(cli.args)) return {mode: 'detail', reason: '不支持该运行时的 CLI 接力', descriptor};
      if (!safeLaunchCwd(cwd)) return {mode: 'detail', reason: '工作目录为空或不存在: ' + cwd, descriptor};
      let launcher: string;
      try { launcher = writeLauncherScript(app.getPath('userData'), threadId, {cwd, command: cli.command, args: cli.args || [], title: String(descriptor.displayName || agentId)}); }
      catch (err) { return {mode: 'detail', reason: '生成启动脚本失败: ' + String(err instanceof Error ? err.message : err), descriptor}; }
      const openErr = await shell.openPath(launcher);
      if (openErr) return {mode: 'detail', reason: '打开启动脚本失败: ' + openErr, descriptor};
      try { await hub.markThreadHandoff(threadId); } catch { /* 标记失败不回滚已打开 */ }
      if (handoffText && !sessionId) clipboard.writeText(handoffText);
      return {mode: 'terminal', launcher, descriptor};
    }
    if (descriptor.mode !== 'desktop-hybrid' && descriptor.mode !== 'desktop-manual') {
      return {mode: 'detail', reason: '不支持的会话接力模式: ' + String(descriptor.mode || '')};
    }
    const runtime = String(descriptor.runtime || agentId);
    const apps = desktopPane().getApps();
    const desktopKey = descriptor.desktop?.desktopKey || [agentId, runtime, runtime.toLowerCase()].find((k) => k && Object.prototype.hasOwnProperty.call(apps, k));
    if (!desktopKey || !Object.prototype.hasOwnProperty.call(apps, desktopKey)) return {mode: 'detail', reason: '没有为 ' + runtime + ' 配置桌面应用，不能走桌面接力', descriptor};
    const deepLink = descriptor.desktop?.deepLink;
    let focusInstalledNow = false;
    if (isDshFamily(runtime) && sessionId) {
      const focused = writeDshFocus({sessionId, threadId, cwd});
      if (!focused.ok) {
        if (handoffText) clipboard.writeText(handoffText);
        return {mode: 'desktop', desktopKey: desktopKey, route: {ok: false, error: 'DSH focus bridge 失败: ' + (focused.reason || '未知')}, descriptor};
      }
      focusInstalledNow = focused.installedNow === true;
    }
    if (handoffText && !sessionId) clipboard.writeText(handoffText);
    try {
      const result = await desktopPane().openDesktopSession(desktopKey, null, {cwd, deepLink: deepLink && isAllowedDesktopDeepLink(deepLink) ? deepLink : undefined});
      return {mode: 'desktop', desktopKey, route: result, descriptor, ...(focusInstalledNow ? {warning: 'DSH focus bridge 已新安装，需重启 DSH 后才会自动切换会话'} : {})};
    } catch (err) {
      // 吸附失败（无辅助功能权限 / 窗口未就绪）不应让前端整段失败：返回 desktop 路由并带错误原因。
      return {mode: 'desktop', desktopKey, route: {ok: false, error: String(err instanceof Error ? err.message : err)}, descriptor};
    }
  });
  // 原生会话接力：descriptor 查询与打开都只走 Hub 生成的命令，renderer 不传 shell 字符串。
  ipcMain.handle('shell:threadResume', async (_evt, threadId: unknown) => hub.getThreadResumeDescriptor(String(threadId ?? '')));
  ipcMain.handle('shell:openAgentSession', async (_evt, input: unknown) => {
    const raw = (input ?? {}) as {threadId?: unknown; terminalId?: unknown};
    const threadId = String(raw.threadId ?? '');
    if (!threadId) return {ok: false, reason: '缺少 threadId'};
    let descriptor;
    try { descriptor = await hub.getThreadResumeDescriptor(threadId); }
    catch (err) { return {ok: false, reason: '查询原生会话接力失败: ' + String(err instanceof Error ? err.message : err)}; }
    const launchCwd = descriptor.cwd || '';
    if (!descriptor.supported || !descriptor.argv?.length || !safeLaunchCwd(launchCwd) || !safeLaunchCommand(descriptor.argv[0]) || !safeLaunchArgs(descriptor.argv.slice(1))) {
      return {ok: false, reason: descriptor.reason || '该线程不支持原生会话接力', descriptor};
    }
    const launchSpec = {cwd: launchCwd, command: descriptor.argv[0], args: descriptor.argv.slice(1), title: 'Quorum · ' + (descriptor.agentId || threadId)};
    const commandLine = 'cd ' + posixQuote(launchCwd) + ' && ' + descriptor.argv.map(posixQuote).join(' ') + '\n';
    try {
      // 优先在终端 App 新建 tab 执行；失败回退：写 launcher 脚本并复制命令到剪贴板。
      const opened = await openInTerminalTab(launchSpec, typeof raw.terminalId === 'string' ? raw.terminalId : undefined);
      if (opened.ok) {
        try { await hub.markThreadHandoff(threadId); } catch { /* 标记失败不回滚已打开 */ }
        return {ok: true, mode: 'terminal-tab', terminal: opened.terminal, descriptor};
      }
      const launcher = writeLauncherScript(app.getPath('userData'), threadId, launchSpec);
      const openErr = await shell.openPath(launcher);
      if (openErr) { clipboard.writeText(commandLine); return {ok: false, reason: '打开启动脚本失败: ' + openErr, descriptor}; }
      clipboard.writeText(commandLine);
      try { await hub.markThreadHandoff(threadId); } catch { /* 标记失败不回滚已打开 */ }
      return {ok: true, mode: 'launcher', launcher, fallbackReason: opened.reason, descriptor};
    } catch (err) {
      try { clipboard.writeText(commandLine); } catch { /* ignore */ }
      return {ok: false, reason: String(err instanceof Error ? err.message : err), descriptor};
    }
  });
  ipcMain.handle('shell:syncThreadTurn', async (_evt, threadId: unknown) => hub.syncThreadTurn(String(threadId ?? '')));
  ipcMain.handle('shell:workspaces', () => hub.listWorkspaces());
  ipcMain.handle('shell:createWorkspace', (_evt, input: unknown) => {
    const raw = (input ?? {}) as { name?: unknown; cwd?: unknown; agentIds?: unknown };
    return hub.createWorkspace({
      name: String(raw.name ?? ''),
      cwd: typeof raw.cwd === 'string' ? raw.cwd : '',
      agentIds: Array.isArray(raw.agentIds) ? raw.agentIds.map(String) : [],
    });
  });
  ipcMain.handle('shell:updateWorkspace', (_evt, id: unknown, patch: unknown) => {
    const raw = (patch ?? {}) as { name?: unknown; cwd?: unknown; agentIds?: unknown };
    return hub.updateWorkspace(String(id ?? ''), {
      ...(typeof raw.name === 'string' ? { name: raw.name } : {}),
      ...(typeof raw.cwd === 'string' ? { cwd: raw.cwd } : {}),
      ...(Array.isArray(raw.agentIds) ? { agentIds: raw.agentIds.map(String) } : {}),
    });
  });
  ipcMain.handle('shell:deleteWorkspace', (_evt, id: unknown) => hub.deleteWorkspace(String(id ?? '')));
  ipcMain.handle('shell:threads', () => hub.getThreads());

  ipcMain.handle('shell:sendGroupMessage', (_evt, text: unknown) =>
    hub.sendGroupMessage(String(text ?? '')),
  );

  ipcMain.handle('shell:replyThread', (_evt, threadId: unknown, text: unknown) =>
    hub.replyThread(String(threadId ?? ''), String(text ?? '')),
  );

  ipcMain.handle('shell:deleteThread', (_evt, id: unknown) =>
    hub.deleteThread(String(id ?? '')),
  );

  ipcMain.handle('shell:cancelThread', (_evt, id: unknown) =>
    hub.cancelThread(String(id ?? '')),
  );

  ipcMain.handle('shell:clearGroupMessages', () => hub.clearGroupMessages());

  ipcMain.handle('shell:emergencyStop', () => hub.stopAll());

  ipcMain.handle('shell:quorumReview', () => hub.quorumReview());

  ipcMain.handle('shell:addAgent', (_evt, spec: unknown) => hub.addAgent((spec ?? {}) as Record<string, unknown>));
  ipcMain.handle('shell:setLimits', (_evt, patch: unknown) => hub.setLimits((patch ?? {}) as Record<string, unknown>));
  ipcMain.handle('shell:purgeHistory', (_evt, scope: unknown) => hub.purgeHistory((scope ?? {}) as Record<string, unknown>));

  // F28：从 UI 删除 Agent（Hub 会连带卸载它的 MCP 接入）。
  ipcMain.handle('shell:removeAgent', (_evt, id: unknown) => hub.removeAgent(String(id ?? '')));
  ipcMain.handle('shell:factoryReset', (_evt, options: unknown) => hub.factoryReset((options ?? {}) as Record<string, unknown>));
  ipcMain.handle('shell:getConfig', () => hub.getConfig());

  ipcMain.handle('shell:setQuorumConfig', (_evt, patch: unknown) =>
    hub.setQuorumConfig((patch ?? {}) as Record<string, unknown>));

  ipcMain.handle('shell:getHosts', () => hub.getHosts());

  ipcMain.handle('shell:patchConfig', (_evt, patch: unknown) =>
    hub.patchConfig((patch ?? {}) as Record<string, unknown>));

  ipcMain.handle('shell:quorumModels', () => hub.quorumModels());
  ipcMain.handle('shell:fetchUpstreamModels', (_e, baseUrl: unknown, apiKey: unknown) =>
    hub.fetchUpstreamModels(String(baseUrl || ''), String(apiKey || '')));

  ipcMain.handle('shell:saveQuorumModel', (_evt, input: unknown) =>
    hub.saveQuorumModel((input ?? {}) as Record<string, unknown>));

  ipcMain.handle('shell:deleteQuorumProvider', (_evt, providerId: unknown) =>
    hub.deleteQuorumProvider(String(providerId ?? '')));

  ipcMain.handle('shell:refreshConnection', () => hub.restart());

  // 状态服务：二进制缺失时 snapshot 返回 null、state.available=false，
  // renderer 据此回落到既有 busy 派生（不报错）。
  ipcMain.handle('status:snapshot', () => getStatus()?.snapshot() ?? null);
  ipcMain.handle('status:state', () => getStatus()?.getState() ?? null);

  ipcMain.handle('webpane:open', (_evt, payload: unknown) => {
    const p = (payload ?? {}) as { agentId?: unknown; url?: unknown };
    return webPane().open(String(p.agentId ?? ''), String(p.url ?? ''));
  });

  ipcMain.handle('webpane:bounds', (_evt, rect: unknown) => {
    const r = (rect ?? {}) as Record<string, unknown>;
    webPane().setBounds({
      x: Number(r.x) || 0,
      y: Number(r.y) || 0,
      width: Number(r.width) || 0,
      height: Number(r.height) || 0,
    });
    return true;
  });

  ipcMain.handle('webpane:visible', (_evt, visible: unknown) => {
    webPane().setVisible(Boolean(visible));
    return true;
  });

  ipcMain.handle('webpane:reload', () => {
    webPane().reload();
    return true;
  });

  ipcMain.handle('webpane:close', () => {
    webPane().close();
    return true;
  });

  ipcMain.handle('webpane:state', () => webPane().getState());

  // 这两个是纯只读探测，不依赖窗口。壳启动早期 renderer 就会来问，
  // 此时 host 还没建好；抛「窗口尚未就绪」会让设置页预填与终端清单直接报错。
  // 空态返回即可：窗口就绪后 renderer 会再次扫描。
  ipcMain.handle('desktoppane:apps', () => {
    const host = getDesktopPane();
    return host ? host.getApps() : {};
  });
  ipcMain.handle('desktoppane:terminals', () => {
    const host = getDesktopPane();
    return host ? host.listTerminals() : [];
  });
  ipcMain.handle('desktoppane:openTerminal', (_evt, payload: unknown) => {
    const p = (payload ?? {}) as { terminalId?: unknown; rect?: Record<string, unknown> | null };
    const terminalId = typeof p.terminalId === 'string' ? p.terminalId : '';
    if (!terminalId) return { ok: false, error: '缺少 terminalId' };
    // rect 为 null：只用原生位置打开终端，不施加壳的贴合矩形
    if (p.rect === null || p.rect === undefined) {
      return desktopPane().openTerminalNative(terminalId);
    }
    const r = p.rect as Record<string, unknown>;
    return desktopPane().openTerminal(terminalId, {
      x: Number(r.x) || 0,
      y: Number(r.y) || 0,
      width: Number(r.width) || 0,
      height: Number(r.height) || 0,
    });
  });
  ipcMain.handle('desktoppane:open', (_evt, payload: unknown) => {
    const p = (payload ?? {}) as { agentId?: unknown; rect?: Record<string, unknown> };
    const r = (p.rect ?? {}) as Record<string, unknown>;
    return desktopPane().open(String(p.agentId ?? ''), {
      x: Number(r.x) || 0,
      y: Number(r.y) || 0,
      width: Number(r.width) || 0,
      height: Number(r.height) || 0,
    });
  });
  ipcMain.handle('desktoppane:bounds', (_evt, rect: unknown) => {
    const r = (rect ?? {}) as Record<string, unknown>;
    desktopPane().setBounds({
      x: Number(r.x) || 0,
      y: Number(r.y) || 0,
      width: Number(r.width) || 0,
      height: Number(r.height) || 0,
    });
    return true;
  });
  ipcMain.handle('desktoppane:activate', () => desktopPane().activate());
  ipcMain.handle('desktoppane:suppress', (_evt, ms: unknown) => {
    desktopPane().suppressReactivation(Number(ms) || 1200);
    return true;
  });
  ipcMain.handle('desktoppane:hide', () => {
    desktopPane().hide();
    return true;
  });
  ipcMain.handle('desktoppane:close', () => {
    desktopPane().close();
    return true;
  });
  ipcMain.handle('desktoppane:state', () => desktopPane().getDebugState());

  // 只接受 agentId，不许 renderer 指定 command / args / env。





  ipcMain.handle('shell:openExternal', async (_evt, rawUrl: unknown) => {
    const url = String(rawUrl ?? '');
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      throw new Error('无效链接');
    }
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      throw new Error('只允许打开 http/https 链接');
    }
    await shell.openExternal(parsed.toString());
    return true;
  });
}
