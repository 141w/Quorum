import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';

type EventCallback = (payload: unknown) => void;

function subscribe(channel: string, cb: EventCallback): () => void {
  const listener = (_evt: IpcRendererEvent, payload: unknown): void => cb(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

contextBridge.exposeInMainWorld('shell', {
  version: '0.3.0',
  snapshot: () => ipcRenderer.invoke('shell:snapshot'),
  getThread: (id: string) => ipcRenderer.invoke('shell:thread', id),
  pickDirectory: (options?: { defaultPath?: string; title?: string }) => ipcRenderer.invoke('shell:pickDirectory', options ?? {}),
  workspaceThreads: (id: string) => ipcRenderer.invoke('shell:workspaceThreads', id),
  postWorkspaceMessage: (id: string, input: { text: string; to?: string; wait?: boolean; new_thread?: boolean }) => ipcRenderer.invoke('shell:postWorkspaceMessage', id, input),
  attachAgentSession: (input: {threadId: string; agentId: string; surface?: 'desktop' | 'terminal' | 'web'}) => ipcRenderer.invoke('shell:attachAgentSession', input),
  syncThreadTurn: (threadId: string) => ipcRenderer.invoke('shell:syncThreadTurn', threadId),
  threadResume: (threadId: string) => ipcRenderer.invoke('shell:threadResume', threadId),
  openAgentSession: (input: {threadId: string; terminalId?: string}) => ipcRenderer.invoke('shell:openAgentSession', input),
  workspaces: () => ipcRenderer.invoke('shell:workspaces'),
  createWorkspace: (input: { name: string; cwd?: string; agentIds?: string[] }) =>
    ipcRenderer.invoke('shell:createWorkspace', input),
  updateWorkspace: (id: string, patch: { name?: string; cwd?: string; agentIds?: string[] }) =>
    ipcRenderer.invoke('shell:updateWorkspace', id, patch),
  deleteWorkspace: (id: string) => ipcRenderer.invoke('shell:deleteWorkspace', id),
  threads: () => ipcRenderer.invoke('shell:threads'),
  cancelThread: (id: string) => ipcRenderer.invoke('shell:cancelThread', id),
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
  fetchUpstreamModels: (baseUrl: string, apiKey: string) => ipcRenderer.invoke('shell:fetchUpstreamModels', baseUrl, apiKey),
  getHosts: () => ipcRenderer.invoke('shell:getHosts'),
  addAgent: (spec: unknown) => ipcRenderer.invoke('shell:addAgent', spec),
  setLimits: (patch: unknown) => ipcRenderer.invoke('shell:setLimits', patch),
  purgeHistory: (scope: unknown) => ipcRenderer.invoke('shell:purgeHistory', scope),
  removeAgent: (id: string) => ipcRenderer.invoke('shell:removeAgent', id),
  factoryReset: (options: unknown) => ipcRenderer.invoke('shell:factoryReset', options),
  patchConfig: (patch: Record<string, unknown>) =>
    ipcRenderer.invoke('shell:patchConfig', patch),
  saveQuorumModel: (input: Record<string, unknown>) =>
    ipcRenderer.invoke('shell:saveQuorumModel', input),
  deleteQuorumProvider: (providerId: string) => ipcRenderer.invoke('shell:deleteQuorumProvider', providerId),
  refreshConnection: () => ipcRenderer.invoke('shell:refreshConnection'),
  toggleFullScreen: () => ipcRenderer.invoke('shell:toggleFullScreen'),
  notify: (payload: {title: string; body: string}) => ipcRenderer.invoke('shell:notify', payload),
  plugins: () => ipcRenderer.invoke('shell:plugins'),
  pluginIndex: () => ipcRenderer.invoke('shell:plugin-index'),
  loadPluginIndex: (url: string) => ipcRenderer.invoke('shell:plugin-index-load', url),
  installPlugin: (id: string) => ipcRenderer.invoke('shell:plugin-install', id),
  pluginScreenshot: (url: string) => ipcRenderer.invoke('shell:plugin-screenshot', url),
  onPluginsChanged: (cb: EventCallback) => subscribe('shell:plugins-changed', cb),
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
  suppressPaneFocusGuard: (ms: number) => ipcRenderer.invoke('desktoppane:suppress', ms),
  hideDesktopPane: () => ipcRenderer.invoke('desktoppane:hide'),
  closeDesktopPane: () => ipcRenderer.invoke('desktoppane:close'),
  desktopPaneState: () => ipcRenderer.invoke('desktoppane:state'),
  statusSnapshot: () => ipcRenderer.invoke('status:snapshot'),
  statusState: () => ipcRenderer.invoke('status:state'),
  onStatusEvent: (cb: EventCallback) => subscribe('status:event', cb),
  onStatusState: (cb: EventCallback) => subscribe('status:state', cb),
  onEvent: (cb: EventCallback) => subscribe('hub:event', cb),
  onStatus: (cb: EventCallback) => subscribe('hub:status', cb),
  onWebPaneState: (cb: EventCallback) => subscribe('webpane:state', cb),
  onDesktopPaneState: (cb: EventCallback) => subscribe('desktoppane:state', cb),
});
