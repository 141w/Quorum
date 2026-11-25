import { clipboard, ipcMain, shell } from 'electron';
import type { HubClient } from './hub-client';
import type { WebPaneHost } from './web-pane';
import type { DesktopPaneHost } from './desktop-pane';
import type { CliPane } from './cli-pane';
import type { StatusClient } from './status-client';

/**
 * IPC 白名单。CLI 面板只接受 agentId；命令/环境/cwd 由 main 的 CliPane 决定，
 * renderer 不能直接指定 command/env/cwd（见 DESIGN.md P0 建议）。
 */
export function registerIpc(
  hub: HubClient,
  getWebPane: () => WebPaneHost | null,
  getDesktopPane: () => DesktopPaneHost | null,
  getCliPane: () => CliPane | null,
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
  const cliPane = (): CliPane => {
    const host = getCliPane();
    if (!host) throw new Error('窗口尚未就绪');
    return host;
  };

  ipcMain.handle('shell:snapshot', () => hub.snapshot());

  ipcMain.handle('shell:thread', (_evt, id: unknown) => hub.getThread(String(id ?? '')));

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

  ipcMain.handle('shell:clearGroupMessages', () => hub.clearGroupMessages());

  ipcMain.handle('shell:emergencyStop', () => hub.stopAll());

  ipcMain.handle('shell:quorumReview', () => hub.quorumReview());

  ipcMain.handle('shell:getConfig', () => hub.getConfig());

  ipcMain.handle('shell:setQuorumConfig', (_evt, patch: unknown) =>
    hub.setQuorumConfig((patch ?? {}) as Record<string, unknown>));

  ipcMain.handle('shell:getHosts', () => hub.getHosts());

  ipcMain.handle('shell:patchConfig', (_evt, patch: unknown) =>
    hub.patchConfig((patch ?? {}) as Record<string, unknown>));

  ipcMain.handle('shell:quorumModels', () => hub.quorumModels());

  ipcMain.handle('shell:saveQuorumModel', (_evt, input: unknown) =>
    hub.saveQuorumModel((input ?? {}) as Record<string, unknown>));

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

  ipcMain.handle('desktoppane:apps', () => desktopPane().getApps());
  ipcMain.handle('desktoppane:terminals', () => desktopPane().listTerminals());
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
  ipcMain.handle('desktoppane:hide', () => {
    desktopPane().hide();
    return true;
  });
  ipcMain.handle('desktoppane:close', () => {
    desktopPane().close();
    return true;
  });
  ipcMain.handle('desktoppane:state', () => desktopPane().getDebugState());

  // CLI 面板：只接受 agentId，不许 renderer 指定 command / args / env。
  ipcMain.handle('ptypane:open', async (_evt, payload: unknown) => {
    const p = (payload ?? {}) as { agentId?: unknown; cols?: unknown; rows?: unknown };
    const agentId = String(p.agentId ?? '');
    const snap = await hub.snapshot();
    const agent = (snap.agents || []).find((a) => a.id === agentId);
    if (!agent) throw new Error('Agent 不存在或 Hub 离线：' + agentId);
    return cliPane().open(
      { id: agent.id, runtime: agent.runtime, cwd: agent.cwd },
      Number(p.cols) || 80,
      Number(p.rows) || 24,
    );
  });

  ipcMain.handle('ptypane:input', (_evt, data: unknown) => {
    cliPane().write(String(data ?? ''));
    return true;
  });

  ipcMain.handle('ptypane:resize', (_evt, cols: unknown, rows: unknown) => {
    cliPane().resize(Number(cols) || 80, Number(rows) || 24);
    return true;
  });

  ipcMain.handle('ptypane:close', () => {
    cliPane().close();
    return true;
  });

  ipcMain.handle('ptypane:state', () => cliPane().getState());

  ipcMain.handle('shell:copyText', (_evt, text: unknown) => {
    clipboard.writeText(String(text ?? ''));
    return true;
  });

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
