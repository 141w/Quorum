import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';

type EventCallback = (payload: unknown) => void;

function subscribe(channel: string, cb: EventCallback): () => void {
  const listener = (_evt: IpcRendererEvent, payload: unknown): void => cb(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

contextBridge.exposeInMainWorld('shell', {
  version: '0.1.0',
  snapshot: () => ipcRenderer.invoke('shell:snapshot'),
  getThread: (id: string) => ipcRenderer.invoke('shell:thread', id),
  threads: () => ipcRenderer.invoke('shell:threads'),
  sendGroupMessage: (text: string) => ipcRenderer.invoke('shell:sendGroupMessage', text),
  replyThread: (threadId: string, text: string) =>
    ipcRenderer.invoke('shell:replyThread', threadId, text),
  deleteThread: (id: string) => ipcRenderer.invoke('shell:deleteThread', id),
  clearGroupMessages: () => ipcRenderer.invoke('shell:clearGroupMessages'),
  emergencyStop: () => ipcRenderer.invoke('shell:emergencyStop'),
  quorumReview: () => ipcRenderer.invoke('shell:quorumReview'),
  getConfig: () => ipcRenderer.invoke('shell:getConfig'),
  setQuorumConfig: (patch: Record<string, unknown>) =>
    ipcRenderer.invoke('shell:setQuorumConfig', patch),
  quorumModels: () => ipcRenderer.invoke('shell:quorumModels'),
  getHosts: () => ipcRenderer.invoke('shell:getHosts'),
  patchConfig: (patch: Record<string, unknown>) =>
    ipcRenderer.invoke('shell:patchConfig', patch),
  saveQuorumModel: (input: Record<string, unknown>) =>
    ipcRenderer.invoke('shell:saveQuorumModel', input),
  refreshConnection: () => ipcRenderer.invoke('shell:refreshConnection'),
  openExternal: (url: string) => ipcRenderer.invoke('shell:openExternal', url),
  copyText: (text: string) => ipcRenderer.invoke('shell:copyText', text),
  openWebPane: (agentId: string, url: string) =>
    ipcRenderer.invoke('webpane:open', { agentId, url }),
  setWebPaneBounds: (rect: { x: number; y: number; width: number; height: number }) =>
    ipcRenderer.invoke('webpane:bounds', rect),
  setWebPaneVisible: (visible: boolean) => ipcRenderer.invoke('webpane:visible', visible),
  reloadWebPane: () => ipcRenderer.invoke('webpane:reload'),
  closeWebPane: () => ipcRenderer.invoke('webpane:close'),
  webPaneState: () => ipcRenderer.invoke('webpane:state'),
  desktopApps: () => ipcRenderer.invoke('desktoppane:apps'),
  listTerminals: () => ipcRenderer.invoke('desktoppane:terminals'),
  openTerminalPane: (terminalId: string, rect: { x: number; y: number; width: number; height: number }) =>
    ipcRenderer.invoke('desktoppane:openTerminal', { terminalId, rect }),
  openDesktopPane: (agentId: string, rect: { x: number; y: number; width: number; height: number }) =>
    ipcRenderer.invoke('desktoppane:open', { agentId, rect }),
  setDesktopPaneBounds: (rect: { x: number; y: number; width: number; height: number }) =>
    ipcRenderer.invoke('desktoppane:bounds', rect),
  activateDesktopPane: () => ipcRenderer.invoke('desktoppane:activate'),
  hideDesktopPane: () => ipcRenderer.invoke('desktoppane:hide'),
  closeDesktopPane: () => ipcRenderer.invoke('desktoppane:close'),
  desktopPaneState: () => ipcRenderer.invoke('desktoppane:state'),
  openPty: (agentId: string, cols: number, rows: number) =>
    ipcRenderer.invoke('ptypane:open', { agentId, cols, rows }),
  writePty: (data: string) => ipcRenderer.invoke('ptypane:input', data),
  resizePty: (cols: number, rows: number) => ipcRenderer.invoke('ptypane:resize', cols, rows),
  closePty: () => ipcRenderer.invoke('ptypane:close'),
  ptyState: () => ipcRenderer.invoke('ptypane:state'),
  statusSnapshot: () => ipcRenderer.invoke('status:snapshot'),
  statusState: () => ipcRenderer.invoke('status:state'),
  onStatusEvent: (cb: EventCallback) => subscribe('status:event', cb),
  onStatusState: (cb: EventCallback) => subscribe('status:state', cb),
  onEvent: (cb: EventCallback) => subscribe('hub:event', cb),
  onStatus: (cb: EventCallback) => subscribe('hub:status', cb),
  onWebPaneState: (cb: EventCallback) => subscribe('webpane:state', cb),
  onDesktopPaneState: (cb: EventCallback) => subscribe('desktoppane:state', cb),
  onPtyData: (cb: EventCallback) => subscribe('pty:data', cb),
  onPtyState: (cb: EventCallback) => subscribe('pty:state', cb),
});
