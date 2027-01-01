import React, {useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState} from 'react';
import {useToast} from '@astryxdesign/core/Toast';
import {Text} from '@astryxdesign/core/Text';
import {Card} from '@astryxdesign/core/Card';
import Sidebar from './Sidebar';
import Onboarding from './Onboarding';
import ChatView from './ChatView';
import NewWorkspaceDialog from './NewWorkspaceDialog';
import {AlertDialog} from '@astryxdesign/core/AlertDialog';
import NativeView from './NativeView';
import SettingsView from './SettingsView';
import PluginMarketView from './PluginMarketView';
import QuotaView from './QuotaView';
import {useOmb} from './useOmb';
import {attachAgentSession, closeNative, openNative, syncThreadTurn} from './bridge';

const LAST_SEEN_KEY = 'quorum.omb.groupLastSeen';
const NOTIFICATIONS_KEY = 'quorum.omb.notifications';

function readNotifications() {
  try {
    const value = JSON.parse(window.localStorage.getItem(NOTIFICATIONS_KEY) || '[]');
    return Array.isArray(value) ? value.slice(0, 50) : [];
  } catch { return []; }
}

function readLastSeen() {
  try {
    const raw = Number(window.localStorage.getItem(LAST_SEEN_KEY));
    return Number.isFinite(raw) && raw > 0 ? raw : 0;
  } catch { return 0; }
}

function writeLastSeen(ts) {
  try { window.localStorage.setItem(LAST_SEEN_KEY, String(ts)); } catch { /* 隐私模式忽略 */ }
}

const VIEW_KEY = 'quorum.omb.lastView';

function readLastView() {
  try {
    const raw = window.localStorage.getItem(VIEW_KEY);
    return raw && raw !== 'quorum' ? raw : 'quorum';
  } catch { return 'quorum'; }
}

function writeLastView(id) {
  try { window.localStorage.setItem(VIEW_KEY, String(id || 'quorum')); } catch { /* 忽略 */ }
}


function UnreadBar({count, onClick}) {
  const [hovered, setHovered] = useState(false);
  return (
    <Card
      variant={hovered ? 'group-unread-bar-hover' : 'group-unread-bar'}
      role="button"
      tabIndex={0}
      aria-label={'会诊群有 ' + count + ' 条新消息，回到会诊'}
      onClick={onClick}
      onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onClick?.(); } }}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
    >
      <Card variant="group-unread-dot" />
      <Text type="group-unread-text" color="primary">会诊群有 {count} 条新消息</Text>
      <Text type="group-unread-action" color="accent">回到会诊</Text>
    </Card>
  );
}

/** 该 Agent 作为接手方的最新线程（按 updatedAt）。 */
function mergeWorkspaceThreads(prev, next) {
  const byId = new Map((prev || []).map((t) => [t.id, t]));
  return (next || []).map((t) => {
    const old = byId.get(t.id);
    return old ? {...t, syncCursor: old.syncCursor, handoffAt: old.handoffAt || t.handoffAt} : t;
  });
}

function latestHandoffThread(threads, agentId) {
  return (threads || []).filter((t) => t.handoffAt && (agentId == null || String(t.toAgent) === String(agentId))).sort((a, b) => String(b.handoffAt).localeCompare(String(a.handoffAt)))[0] || null;
}

function latestThreadForAgent(threads, agentId) {
  return (threads || [])
    .filter((t) => t.toAgent === agentId)
    .sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')))[0];
}

async function loadWorkspaceThreadsSafe(workspaceId) {
  try { const list = await window.shell?.workspaceThreads?.(workspaceId); return Array.isArray(list) ? list : []; } catch { return []; }
}

export default function App({skin, setSkin}) {
  const omb = useOmb();
  const baseToast = useToast();
  const [notifications, setNotifications] = useState(readNotifications);
  const recordNotification = useCallback((options) => {
    const message = options?.history?.message || (typeof options?.body === 'string' ? options.body : '');
    if (!message) return;
    const entry = {
      id: String(Date.now()) + '-' + Math.random().toString(36).slice(2, 7),
      title: options?.history?.title || (options?.type === 'error' ? '错误' : '通知'),
      message,
      type: options?.type || 'info',
      action: options?.history?.action || null,
      at: Date.now(),
      read: false,
    };
    setNotifications((previous) => [entry, ...previous].slice(0, 50));
  }, []);
  const showToast = useCallback((options) => {
    recordNotification(options);
    if (!options?.onClick) return baseToast(options);
    const {onClick, actionLabel, history, ...rest} = options;
    return baseToast({
      ...rest,
      renderContent: ({body, dismiss}) => (
        <Card
          variant="toast-action"
          role="button"
          tabIndex={0}
          aria-label={actionLabel || '查看'}
          onClick={() => { dismiss(); onClick(); }}
          onKeyDown={(event) => {
            if (event.key !== 'Enter' && event.key !== ' ') return;
            event.preventDefault();
            dismiss();
            onClick();
          }}
        >
          {body}
          <Text type="supporting" color="accent">{actionLabel || '查看'}</Text>
        </Card>
      ),
    });
  }, [baseToast, recordNotification]);
  // 兼容旧调用点（少量非组件路径仍读全局）。在 effect 里写而不是 render 期：
  // render 期改全局属于副作用，并发渲染下会被重复执行。
  useEffect(() => {
    window.__quorumToast = showToast;
    return () => { if (window.__quorumToast === showToast) delete window.__quorumToast; };
  }, [showToast]);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsInitialTab, setSettingsInitialTab] = useState(null);
  // 设置页当前 tab 提升到 App：SettingsView 关闭即卸载，内部 state 会丢，这里记住上次停留。
  const [settingsTab, setSettingsTab] = useState('general');
  const [marketOpen, setMarketOpen] = useState(false);
  const [quotaOpen, setQuotaOpen] = useState(false);
  const [native, setNative] = useState(null);
  const [doneAgents, setDoneAgents] = useState({});
  useEffect(() => {
    try { window.localStorage.setItem(NOTIFICATIONS_KEY, JSON.stringify(notifications)); } catch {}
  }, [notifications]);
  const unreadNotifications = notifications.filter((item) => !item.read).length;
  const [selected, setSelected] = useState(() => readLastView());
  const [workspacePane, setWorkspacePane] = useState(null);
  const [workspaces, setWorkspaces] = useState([]);
  const [workspaceForm, setWorkspaceForm] = useState({open: false, cwd: '', mode: 'workspace'});

  // 工作区列表来自 Hub（/v1/workspaces）；轮询刷新即可，不需要事件推送。
  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const list = await window.__ombData?.loadWorkspaces?.();
        if (alive && Array.isArray(list)) setWorkspaces(list);
      } catch { /* 忽略：下次轮询重试 */ }
    };
    void load();
    const timer = window.setInterval(() => { void load(); }, 5000);
    return () => { alive = false; window.clearInterval(timer); };
  }, []);

  // 打开新建工作区表单（Orca 的 New Workspace 对话框等价物）。
  function openWorkspaceForm(group, mode = 'workspace') {
    setWorkspaceForm({open: true, cwd: group?.cwd || '', mode});
  }

  async function submitWorkspaceForm(input) {
    try {
      const created = await window.shell?.createWorkspace?.({ name: input.name, cwd: input.cwd, agentIds: input.agentIds });
      if (!created) return false;
      const ws = created.workspace || created;
      const list = await window.__ombData?.loadWorkspaces?.();
      if (Array.isArray(list)) setWorkspaces(list);
      const createdAgents = (omb.members || []).filter((agent) => (ws.agentIds || input.agentIds || []).some((id) => String(id) === String(agent.id)));
      await openWorkspaceMessage({key: ws.cwd || input.cwd, name: ws.name || input.name, cwd: ws.cwd || input.cwd, agents: createdAgents, workspace: {id: ws.id, name: ws.name || input.name, cwd: ws.cwd || input.cwd, agentIds: ws.agentIds || input.agentIds || []}, defaultAgent: 'quorum'});
      showToast({ body: (workspaceForm.mode === 'project' ? '项目' : '工作区') + '已创建：' + (ws.name || input.name), type: 'success', uniqueID: 'workspace-created' });
      return true;
    } catch (err) {
      showToast({ body: '新建工作区失败：' + String(err?.message || err), type: 'error', uniqueID: 'workspace-create-failed' });
      return false;
    }
  }

  // 工作区 Agent 从实时 omb.members 派生；cwd 在 snapshot 里（rosterMember 不直接暴露）。
  const workspaceKey = workspacePane ? String(workspacePane.key || workspacePane.cwd || '').replace(/\/+$/, '') : '';
  const workspaceDetail = workspacePane?.workspace || null;
  const workspaceAgents = useMemo(() => {
    if (!workspacePane) return [];
    const snapshot = workspacePane.agents || [];
    const snapshotIds = new Set(snapshot.map((a) => String(a.id)));
    const memberIds = Array.isArray(workspaceDetail?.agentIds) ? new Set(workspaceDetail.agentIds.map(String)) : null;
    const live = (omb.members || []).filter((agent) => {
      if (memberIds) return memberIds.has(String(agent.id));
      const cwd = String(agent.snapshot?.cwd || agent.cwd || '').replace(/\/+$/, '');
      return (workspaceKey && cwd === workspaceKey) || snapshotIds.has(String(agent.id));
    });
    // 刷新瞬间 members 可能为空：回退到打开时的快照，避免控件闪没。
    const fallback = memberIds ? snapshot.filter((agent) => memberIds.has(String(agent.id))) : snapshot;
    return live.length ? live : fallback;
  }, [workspacePane, workspaceKey, omb.members]);
  const workspaceAgentKeys = useMemo(() => {
    const keys = new Set();
    for (const agent of workspaceAgents) {
      if (agent.id) keys.add(String(agent.id));
      if (agent.display_name) keys.add(String(agent.display_name));
    }
    if (workspacePane?.defaultAgent === 'quorum') {
      keys.add('quorum');
      if (omb.quorum?.display_name) keys.add(String(omb.quorum.display_name));
      if (omb.quorum?.name) keys.add(String(omb.quorum.name));
    }
    return keys;
  }, [workspaceAgents, workspacePane?.defaultAgent, omb.quorum]);
  const [workspaceServerThreads, setWorkspaceServerThreads] = useState([]);
  const [workspaceThreadMessageMap, setWorkspaceThreadMessageMap] = useState({});
  const workspaceId = workspaceDetail?.id ? String(workspaceDetail.id) : '';
  // 只按 (id, updatedAt) 变化增量拉取：一条线程更新不该重取整个工作区的消息。
  const workspaceThreadSig = workspaceServerThreads.map((t) => [t.id, t.updatedAt, t.syncCursor ?? ''].join(':')).join('|');

  // 工作区会话线程来自 Hub：threads.workspace_id === 当前工作区。
  useLayoutEffect(() => {
    // 切换工作区时先清空：否则 B 的窗格会短暂显示 A 的线程/消息。
    setWorkspaceServerThreads([]);
    setWorkspaceThreadMessageMap({});
    if (!workspaceId || !window.shell?.workspaceThreads) return undefined;
    let alive = true;
    const load = async () => {
      try {
        const list = await window.shell.workspaceThreads(workspaceId);
        if (alive && Array.isArray(list)) setWorkspaceServerThreads((prev) => mergeWorkspaceThreads(prev, list));
      } catch { /* 下次轮询重试 */ }
    };
    void load();
    const timer = window.setInterval(() => { void load(); }, 3000);
    return () => { alive = false; window.clearInterval(timer); };
  }, [workspaceId]);

  // 每个工作区 Agent 的原生会话接力可用性：按该 Agent 最近一条线程查 resume descriptor。
  const [resumeByAgent, setResumeByAgent] = useState({});
  const resumeAgentIds = workspaceAgents.map((ag) => String(ag.id));
  const resumeProbeSig = workspaceAgents.map((ag) => {
    const t = latestThreadForAgent(workspaceServerThreads, ag.id);
    return JSON.stringify([String(ag.id), String(t?.id || ''), String(t?.updatedAt || ''), String(t?.sessionId || ''), String(t?.status || '')]);
  }).sort().join('|');
  useEffect(() => {
    const ids = resumeProbeSig ? resumeAgentIds : [];
    if (!ids.length) { setResumeByAgent({}); return undefined; }
    let alive = true;
    void (async () => {
      const entries = await Promise.all(ids.map(async (agentId) => {
        const hit = latestThreadForAgent(workspaceServerThreads, agentId);
        if (!hit?.id) return [agentId, {supported: false, reason: '该 Agent 在这个工作区还没有线程'}];
        try { return [agentId, await window.__ombData?.threadResume?.(hit.id)]; }
        catch { return [agentId, {supported: false, reason: '查询原生会话失败'}]; }
      }));
      if (alive) setResumeByAgent(Object.fromEntries(entries));
    })();
    return () => { alive = false; };
  }, [resumeProbeSig]);

  // 执行前确认：命令与 cwd 由 Hub 生成，这里只展示并要求确认（方案 §5 路径 B）。
  const [resumeConfirm, setResumeConfirm] = useState(null);
  const [resumeBusy, setResumeBusy] = useState(false);
  const resumeBusyRef = useRef(false);

  // 在 Agent 原生会话中继续：命令由 Hub 生成，这里只传 threadId。
  async function continueInAgent(agent, group) {
    if (group && !group.workspace?.id) { showToast({body: '未创建的工作区不能接力原生会话', type: 'info', uniqueID: 'resume-unmanaged'}); return; }
    const clickedWs = group?.workspace?.id ? String(group.workspace.id) : '';
    const targetWorkspaceId = (clickedWs || workspaceId).trim();
    let threads = targetWorkspaceId === workspaceId ? (workspaceServerThreads || []) : [];
    if (targetWorkspaceId && !threads.length && window.shell?.workspaceThreads) {
      threads = await loadWorkspaceThreadsSafe(targetWorkspaceId);
    }
    const hit = latestThreadForAgent(threads, agent.id);
    if (!hit?.id) { showToast({body: '该 Agent 还没有可接力的线程', type: 'info', uniqueID: 'resume-no-thread'}); return; }
    let descriptor;
    try { descriptor = await window.__ombData?.threadResume?.(hit.id); }
    catch (err) { showToast({body: '查询原生会话接力失败：' + String(err?.message || err), type: 'error', uniqueID: 'resume-failed'}); return; }
    if (!descriptor?.supported) { showToast({body: descriptor?.reason || '该线程不支持原生会话接力', type: 'info', uniqueID: 'resume-unsupported'}); return; }
    setResumeConfirm({threadId: hit.id, agent, descriptor, workspaceId: targetWorkspaceId});
  }

  async function runResumeConfirmed() {
    const pending = resumeConfirm;
    if (!pending || resumeBusyRef.current) return;
    resumeBusyRef.current = true;
    setResumeBusy(true);
    let out;
    try {
      out = await window.__ombData?.openAgentSession?.({threadId: pending.threadId});
      if (!out?.ok) throw new Error(out?.reason || '未知原因');
    } catch (err) {
      showToast({body: '原生会话接力失败：' + String(err?.message || err), type: 'error', uniqueID: 'resume-failed'});
      return;
    } finally {
      resumeBusyRef.current = false;
      setResumeBusy(false);
    }
    setResumeConfirm(null);
    showToast({body: out.mode === 'terminal-tab' ? '已在 ' + (out.terminal || '终端') + ' 新标签页继续此会话' : '已生成启动脚本并复制命令', type: 'success', uniqueID: 'resume-ok'});
    // 刷新工作区线程，拿到持久化的接管标记。
    if (pending.workspaceId && window.shell?.workspaceThreads) {
      try { const list = await window.shell.workspaceThreads(pending.workspaceId); if (Array.isArray(list)) setWorkspaceServerThreads((prev) => mergeWorkspaceThreads(prev, list)); } catch { /* 下次轮询 */ }
    }
  }

  const loadedSigRef = useRef(new Map());
  const [threadFetchRetry, setThreadFetchRetry] = useState(0);
  useEffect(() => {
    if (!workspaceServerThreads.length) { loadedSigRef.current = new Map(); setWorkspaceThreadMessageMap({}); return undefined; }
    let alive = true;
    let retryTimer = 0;
    const stale = workspaceServerThreads.filter((t) => !workspaceThreadMessageMap[t.id] || loadedSigRef.current.get(String(t.id)) !== [String(t.updatedAt ?? ''), String(t.syncCursor ?? '')].join('|'));
    if (!stale.length) return undefined;
    void (async () => {
      const settled = await Promise.all(stale.map(async (t) => {
        try { return [String(t.id), await window.__ombData?.loadThreadMessages?.(t.id), [String(t.updatedAt ?? ''), String(t.syncCursor ?? '')].join('|')]; }
        catch { return [String(t.id), null, null]; }
      }));
      if (!alive) return;
      const good = settled.filter(([, m, sig]) => m != null && sig != null);
      for (const [id, , sig] of good) loadedSigRef.current.set(id, sig);
      if (good.length) setWorkspaceThreadMessageMap((prev) => ({...prev, ...Object.fromEntries(good.map(([id, m]) => [id, m]))}));
      if (good.length < settled.length) retryTimer = window.setTimeout(() => setThreadFetchRetry((v) => v + 1), 3000);
    })();
    return () => { alive = false; if (retryTimer) window.clearTimeout(retryTimer); };
  }, [workspaceThreadSig, threadFetchRetry]);

  const workspaceThreadTokens = useMemo(() => {
    const tokens = [];
    for (const t of workspaceServerThreads) {
      const m = workspaceThreadMessageMap[t.id];
      if (m == null) continue;
      tokens.push({type: 'day', text: t.title || t.display_name || t.id});
      tokens.push(...m);
    }
    return tokens;
  }, [workspaceServerThreads, workspaceThreadMessageMap]);
  const handedOffAgent = useMemo(() => {
    const hit = latestHandoffThread(workspaceServerThreads);
    if (!hit) return '';
    const found = workspaceAgents.find((x) => String(x.id) === String(hit.toAgent));
    return found?.display_name || hit.toAgent || '';
  }, [workspaceServerThreads, workspaceAgents]);

  // 群聊中属于该工作区 Agent 的发言，以及用户自己通过群聊 API 发出的消息。
  const workspaceGroupMessages = useMemo(() => {
    const tokens = [];
    let speaker = '';
    for (const token of omb.messages || []) {
      if (!token) continue;
      if (token.type === 'speaker' || token.type === 'peer-label') { speaker = token.name || ''; continue; }
      if (token.type === 'bubble-user') {
        tokens.push({type: 'speaker', name: '你', color: '', meta: '', mark: '●'});
        tokens.push(token);
        continue;
      }
      if (token.type === 'bubble' && workspaceAgentKeys.has(speaker)) {
        tokens.push({type: 'speaker', name: speaker, color: '', meta: '', mark: '•'});
        tokens.push(token);
      }
    }
    return tokens;
  }, [omb.messages, workspaceAgentKeys]);
  const workspaceMessages = useMemo(() => [
    ...workspaceGroupMessages,
    ...workspaceThreadTokens,
  ], [workspaceGroupMessages, workspaceThreadTokens]);

  // 工作区会话：发消息走 Hub → router.ask → 真实 Agent，不是本地回显。
  async function sendWorkspaceMessage(text) {
    const value = String(text || '').trim();
    if (!value) return false;
    if (!workspaceId) {
      showToast({ body: '该工作区尚未创建，先点 + 新建工作区', type: 'info', uniqueID: 'workspace-not-created' });
      return false;
    }
    try {
      if (workspacePane?.defaultAgent === 'quorum') {
        const ok = await omb.send('@quorum [工作区:' + (workspacePane.name || workspaceId) + '] ' + value);
        if (ok) return true;
        throw new Error(omb.error || 'Quorum 会话发送失败');
      }
      const handoff = latestHandoffThread(workspaceServerThreads, workspacePane?.focusAgent?.id || workspacePane?.defaultAgent);
      const body = { text: value, wait: false, ...(handoff ? {to: handoff.toAgent, new_thread: true} : workspacePane?.defaultAgent ? {to: workspacePane.defaultAgent} : {}), ...(workspacePane?.newThread ? {new_thread: true} : {}) };
      const result = await window.shell?.postWorkspaceMessage?.(workspaceId, body);
      if (!result?.threadId) throw new Error(result?.error || '无线程返回');
      setWorkspacePane((prev) => prev ? {...prev, newThread: false} : prev);
      // 立刻刷新工作区线程，随后 3s 轮询会带回 Agent 的回答。
      const list = await window.shell?.workspaceThreads?.(workspaceId);
      if (Array.isArray(list)) setWorkspaceServerThreads((prev) => mergeWorkspaceThreads(prev, list));
      return true;
    } catch (err) {
      showToast({ body: '工作区发消息失败：' + String(err?.message || err), type: 'error', uniqueID: 'workspace-send-failed' });
      return false;
    }
  }
  // 群聊有新消息、但人正停在 Agent 原生视图或设置页时，提示他切回会诊。
  const [groupUnread, setGroupUnread] = useState(0);
  // effect 里的事件回调需要读到最新值，用 ref 避免闭包捕获旧的 inGroup。
  const inGroupRef = useRef(false);
  const membersRef = useRef(omb.members);
  const selectAgentRef = useRef(null);
  membersRef.current = omb.members;
  const busyStartsRef = useRef({});
  const [model, setModel] = useState('');
  const [filter, setFilter] = useState('');
  const [size, setSize] = useState(() => {
    try {
      const saved = Number(window.localStorage.getItem('quorum.omb.sidebarWidth'));
      // 折叠态固定 64；展开态接受 168–420 的任意宽度，重启原样恢复。
      if (!Number.isFinite(saved)) return 280;
      if (saved === 64) return 64;
      return saved >= 168 && saved <= 420 ? Math.round(saved) : 280;
    } catch { return 280; }
  });
  useEffect(() => {
    document.documentElement.style.setProperty('--quorum-sidebar-width', (size < 168 ? 64 : size) + 'px');
  }, [size]);
  const [onboarded, setOnboarded] = useState(() => {
    try { return window.localStorage.getItem('quorum.omb.onboarded') === '1'; } catch { return true; }
  });

  // 记住最近一次展开态宽度：rail 展开时回到它，而不是每次都固定 280。
  const expandedWidthRef = useRef(size >= 168 ? size : 280);
  const toggleRail = useCallback(() => {
    const next = size < 168 ? (expandedWidthRef.current || 280) : 64;
    if (size >= 168) expandedWidthRef.current = size;
    setSize(next);
    try { window.localStorage.setItem('quorum.omb.sidebarWidth', String(next)); } catch { /* 隐私模式忽略 */ }
  }, [size]);

  // F25：⌘B / Ctrl+B 在展开(280)与 rail(64)之间切换，并记住宽度。
  useEffect(() => {
    function onKeyDown(e) {
      if (!(e.metaKey || e.ctrlKey) || String(e.key).toLowerCase() !== 'b') return;
      const tag = String(e.target?.tagName || '').toLowerCase();
      if (tag === 'input' || tag === 'textarea') return;
      e.preventDefault();
      toggleRail();
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [toggleRail]);

  async function refreshModel() {
    try {
      const cfg = await window.shell?.getConfig?.();
      setModel(cfg?.quorum?.model || '');
    } catch { /* 顶栏保持旧值 */ }
  }

  useEffect(() => {
    void refreshModel();
  }, []);

  useEffect(() => {
    const onFullScreenKey = (event) => {
      if (event.metaKey && event.ctrlKey && event.key.toLowerCase() === 'f') {
        event.preventDefault();
        void window.shell?.toggleFullScreen?.();
      }
    };
    window.addEventListener('keydown', onFullScreenKey);
    return () => window.removeEventListener('keydown', onFullScreenKey);
  }, []);

  useEffect(() => {
    const off = window.shell?.onPluginsChanged?.(() => {
      void window.__ombData?.reloadPlugins?.().then(() => omb.refresh());
    });
    return () => off?.();
  }, [omb.refresh]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setDoneAgents((previous) => {
        const now = Date.now();
        const next = {};
        let changed = false;
        for (const [id, entry] of Object.entries(previous)) {
          if (now - entry.at < 60000) next[id] = entry;
          else changed = true;
        }
        return changed ? next : previous;
      });
    }, 5000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const shell = window.shell;
    if (!shell?.onStatusEvent) return undefined;
    const off = shell.onStatusEvent(async (event) => {
      if (!event || event.kind !== 'agent.state_changed') return;
      const from = event.detail?.from;
      const to = event.detail?.to;
      const id = event.agent_id;
      if (!id) return;
      if (to === 'busy') {
        busyStartsRef.current[id] = Date.now();
        setDoneAgents((previous) => {
          if (!previous[id]) return previous;
          const next = {...previous};
          delete next[id];
          return next;
        });
        return;
      }
      if (from !== 'busy' && from !== 'waiting') return;
      if (to === 'idle' || to === 'done') {
        const started = busyStartsRef.current[id];
        const durationS = started ? Math.max(1, Math.round((Date.now() - started) / 1000)) : null;
        setDoneAgents((previous) => ({...previous, [id]: {at: Date.now(), durationS}}));
        return;
      }
      if (to !== 'failed') return;
      let snap = null;
      let agent = null;
      try {
        snap = await shell.snapshot?.();
        agent = (snap?.agents || []).find((candidate) => candidate.id === id);
      } catch {}
      agent ||= (membersRef.current || []).find((candidate) => candidate.id === id);
      if (id === 'human' || agent?.role === 'human') return;
      const name = agent?.display_name || agent?.name || id;
      const title = '本轮失败';
      const message = name + ' 本轮执行失败';
      const failedThread = (snap?.attention || []).find((item) => item.kind === 'failed_thread' && item.to === id);
      const threadId = failedThread?.thread_id || null;
      if (document.hasFocus()) {
        showToast({
          body: <Text>{title}：{message}</Text>,
          type: 'error',
          autoHideDuration: 6000,
          uniqueID: 'agent-' + id + '-failed',
          actionLabel: threadId ? '查看会诊' : '查看 Agent',
          history: {title: '本轮失败', message, action: threadId ? {kind: 'thread', id: threadId} : {kind: 'agent', id}},
          onClick: () => { if (threadId) void omb.openThread(threadId); else void selectAgentRef.current?.(agent); },
        });
      } else {
        void shell.notify?.({title: 'Quorum · ' + title, body: message});
      }
    });
    return () => off?.();
  }, [showToast, omb.openThread]);

  // 重启后回到上次的视图：若上次停在某个 Agent，重新打开它的原生面板。
  const restoredRef = useRef(false);
  useEffect(() => {
    if (restoredRef.current) return;
    // 必须等首次数据加载完成：首帧 omb.members 是 []，此时就锁死 restoredRef
    // 会让「重启恢复上次 Agent」永远失败。
    if (omb.loading) return;
    if (selected === 'quorum') { restoredRef.current = true; return; }
    const agent = (omb.members || []).find((candidate) => candidate.id === selected);
    if (!agent) { restoredRef.current = true; return; }
    restoredRef.current = true;
    void (async () => {
      try {
        const route = await openNative(agent);
        if (route) setNative({agent, route});
      } catch (err) {
        // 原生面板不可用时留在会诊页，并把原因交给 NativeView 显示。
        setNative({agent, route: {mode: 'desktop', error: String(err?.message || err)}});
      }
    })();
  }, [selected, omb.members, omb.loading]);

  // 未读持久化：只存「最后一次已读时间」，重启后按群消息时间重算，
  // 这样不会把过期计数带回来，也不会漏掉停机期间的新消息。
  useEffect(() => {
    const shell = window.shell;
    if (!shell) return undefined;
    let alive = true;
    const recount = async () => {
      const since = readLastSeen();
      const snap = await shell.snapshot?.().catch(() => null);
      if (!alive) return;
      const list = (snap && snap.groupMessages) || [];
      const count = (Array.isArray(list) ? list : []).filter((m) => {
        if (!m || m.from === 'human') return false;
        const at = Date.parse(m.createdAt || '');
        if (!Number.isFinite(at)) return false;
        return at > since;
      }).length;
      setGroupUnread(count);
    };
    void recount();
    const off = shell.onEvent?.((event) => {
      if (!event) return;
      if (String(event.kind || '') !== 'group.message') return;
      if (String(event.detail?.from ?? '') === 'human') return;
      // 正停在群聊上时只推进 lastSeen，不累加未读：
      // 否则切走再切回会瞬间弹出一条「N 条新消息」的假提醒。
      if (inGroupRef.current) {
        writeLastSeen(Date.now());
        return;
      }
      setGroupUnread((count) => count + 1);
    });
    return () => { alive = false; off?.(); };
  }, []);

  // 只有真的停在群聊视图才算「在看群聊」：打开了某个会诊线程时
  // 新消息仍然是未读，不能因为 selected === 'quorum' 就清零。
  const inGroup = !settingsOpen && !marketOpen && !quotaOpen && !native && selected === 'quorum' && omb.view?.kind === 'group';
  useEffect(() => {
    inGroupRef.current = inGroup;
    if (!inGroup) return;
    writeLastSeen(Date.now());
    setGroupUnread(0);
  }, [inGroup]);

  useEffect(() => {
    if (!native) return undefined;
    const slot = document.getElementById('nativeSlot');
    if (!slot) return undefined;
    const s = window.shell;
    let alive = true;
    let raf = 0;
    let pending = null;
    const setRouteError = (msg) => {
      if (!alive) return;
      setNative((prev) => {
        if (!alive || !prev || prev.agent.id !== native.agent.id || prev.route !== native.route) return prev;
        return prev.route.error === msg ? prev : {...prev, route: {...prev.route, error: msg}};
      });
    };

    /** 把当前槽位矩形同步给对应 pane；rAF 节流，拖拽时不会刷爆 IPC。 */
    const syncBounds = () => {
      raf = 0;
      if (!alive) return;
      const current = document.getElementById('nativeSlot');
      if (!current) return;
      const r = current.getBoundingClientRect();
      pending = {x: r.x, y: r.y, width: r.width, height: r.height};
      if (native.route.mode === 'web') void s?.setWebPaneBounds?.(pending);
      else void s?.setDesktopPaneBounds?.(pending);
    };
    const schedule = () => {
      if (!alive || raf) return;
      raf = window.requestAnimationFrame(syncBounds);
    };

    void (async () => {
      try {
        const r = slot.getBoundingClientRect();
        const rect = {x: r.x, y: r.y, width: r.width, height: r.height};
        if (native.route.mode === 'terminal') {
          await s?.setDesktopPaneBounds?.(rect);
          if (!alive) return;
        } else if (native.route.mode === 'web') {
          // 先给 bounds 再显示：反过来会先闪一下旧位置。
          await s?.setWebPaneBounds?.(rect);
          if (!alive) return;
          await s?.setWebPaneVisible?.(true);
          if (!alive) return;
        } else if (native.route.mode === 'desktop') {
          const result = await s?.openDesktopPane?.(native.route.desktopKey || native.agent.id, rect);
          if (!alive) return;
          // 打开失败（如缺辅助功能权限）要把原因显示出来，而不是留一块空白槽位。
          // 必须比较后再 set：effect 依赖 [native]，每次都造新对象会无限重试打开。
          if (result && result.ok === false) {
            const msg = result.error || '原生面板打开失败';
            setRouteError(msg);
          }
        }
      } catch (err) {
        const msg = String(err?.message || err);
        setRouteError(msg);
      }
      // 首帧布局稳定后再同步一次（字体/图标加载会轻微改变尺寸）。
      if (!alive) return;
      schedule();
    })();

    // 窗口缩放、侧栏拖拽、视图切换都走这里，不再靠固定 setTimeout 猜时机。
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(schedule) : null;
    observer?.observe(slot);
    window.addEventListener('resize', schedule);
    return () => {
      alive = false;
      if (raf) window.cancelAnimationFrame(raf);
      observer?.disconnect();
      window.removeEventListener('resize', schedule);
    };
  }, [native]);

  useEffect(() => {
    if (!native) return undefined;
    const keepPaneFront = (event) => {
      // 点击会诊群 / 设置 / 其他 Agent 时先按住 focus 守护：
      // 否则第一下点击只把 OMB 激活，随后 pane 又被拉回前台。
      // 未读条是独立浮层，点它不该把 pane 抢回前台。
      if (event.target instanceof Element && event.target.closest('[data-variant="native-bar"], [data-testid="roster-row"], [data-variant="sidebar-footer"], [data-variant^="group-unread-bar"]')) {
        void window.shell?.suppressPaneFocusGuard?.(1200);
        return;
      }
      // 点击 OMB 任意区域会把 Electron 窗口抬到前台；把已贴合的 pane 再激活一次。
      window.setTimeout(() => {
        if (native.route.mode === 'terminal' || native.route.mode === 'desktop') {
          void window.shell?.activateDesktopPane?.();
        } else if (native.route.mode === 'web') {
          void window.shell?.setWebPaneVisible?.(true);
        }
      }, 40);
    };
    document.addEventListener('pointerdown', keepPaneFront, true);
    return () => document.removeEventListener('pointerdown', keepPaneFront, true);
  }, [native]);

  // 订阅原生面板状态：缺辅助功能权限、外窗被关等错误要立刻反映到 NativeView 的红色 Banner。
  useEffect(() => {
    if (!native) return undefined;
    const s = window.shell;
    const onState = (state) => {
      if (!state) return;
      const err = state.error || (state.needsAccessibility ? '需要「辅助功能」权限：系统设置 → 隐私与安全性 → 辅助功能，勾选 Quorum 后重试' : '');
      setNative((prev) => {
        if (!prev) return prev;
        const nextErr = err;
        const needsAccessibility = Boolean(state.needsAccessibility);
        if ((prev.route.error || '') === (nextErr || '') && Boolean(prev.route.needsAccessibility) === needsAccessibility) return prev;
        return {...prev, route: {...prev.route, error: nextErr || undefined, needsAccessibility}};
      });
    };
    const offDesktop = s?.onDesktopPaneState?.(onState);
    const offWeb = s?.onWebPaneState?.(onState);
    return () => {
      if (typeof offDesktop === 'function') offDesktop();
      if (typeof offWeb === 'function') offWeb();
    };
  }, [native]);

  function startResize(e) {
    e.preventDefault();
    const startX = e.clientX;
    const startW = size;
    const move = (ev) => {
      const raw = startW + ev.clientX - startX;
      // 低于折叠阈值直接吸附到 64；否则保留 168–420 的真实宽度。
      const next = raw < 168 ? 64 : Math.max(168, Math.min(420, raw));
      // 拖出来的展开宽度同样记进 ref，否则折叠后再展开会回到初始 280。
      if (next >= 168) expandedWidthRef.current = next;
      setSize(next);
      try { window.localStorage.setItem('quorum.omb.sidebarWidth', String(next)); } catch { /* ignore */ }
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  }

  function finishOnboarding() {
    try { window.localStorage.setItem('quorum.omb.onboarded', '1'); } catch { /* ignore */ }
    setOnboarded(true);
  }

  async function selectAgent(agent) {
    if (!agent) return;
    if (native) await closeNativeView();
    setSelected(agent.id);
    writeLastView(agent.id);
    setSettingsOpen(false);
    setMarketOpen(false);
    setQuotaOpen(false);
    setDoneAgents((previous) => {
      if (!previous[agent.id]) return previous;
      const next = {...previous};
      delete next[agent.id];
      return next;
    });
    const route = await openNative(agent);
    if (route) setNative({agent, route});
  }
  selectAgentRef.current = selectAgent;


  // 项目视图：点工作区先打开消息窗格；只有点「查看 Agent」才吸附到 Agent。
  async function openWorkspaceMessage(group) {
    if (native) await closeNativeView();
    setSettingsOpen(false);
    setMarketOpen(false);
    setQuotaOpen(false);
    const next = group ? {...group, defaultAgent: group.focusAgent?.runtime === 'quorum' ? 'quorum' : (group.focusAgent?.id || group.defaultAgent || 'quorum')} : null;
    setWorkspacePane(next);
    setSelected(next?.defaultAgent === 'quorum' ? 'quorum' : '');
    await omb.openGroup();
  }

  // 侧栏「会话 / 项目」切换：进入项目视图时退出工作区消息窗格，回到会诊群默认视图。
  async function handleProjectViewChange(next) {
    // 进入/离开项目视图都清掉工作区窗格：否则返回会话后主区仍显示 workspaceMessages。
    if (native) await closeNativeView();
    setSettingsOpen(false);
    setMarketOpen(false);
    setQuotaOpen(false);
    setWorkspacePane(null);
    setSelected('quorum');
    writeLastView('quorum');
    if (next) void omb.openGroup();
  }

  // 项目视图：点 Agent 时直接接力当前 workspace 线程，不再只打开一个泛化 Agent 视图。
  async function viewWorkspaceAgent(agent, group) {
    if (group && !group.workspace?.id) { await selectAgent(agent); return; }
    if (native) await closeNativeView();
    setSettingsOpen(false);
    setMarketOpen(false);
    setQuotaOpen(false);
    // 点击的工作区优先于当前打开的工作区窗格：否则会去查错工作区的线程。
    const clickedWs = group?.workspace?.id ? String(group.workspace.id) : '';
    const targetWorkspaceId = (clickedWs || workspaceId).trim();
    const sameAsOpen = !!targetWorkspaceId && targetWorkspaceId === workspaceId;
    let threads = sameAsOpen ? (workspaceServerThreads || []) : [];
    if (targetWorkspaceId && threads.length === 0 && window.shell?.workspaceThreads) {
      try {
        const list = await window.shell.workspaceThreads(targetWorkspaceId);
        // 只在就是当前打开的工作区时写回 state，别把别的工作区线程塞进当前窗格。
        if (Array.isArray(list)) { threads = list; if (sameAsOpen) setWorkspaceServerThreads((prev) => mergeWorkspaceThreads(prev, list)); }
      } catch { /* 回退 selectAgent */ }
    }
    // attach descriptor 是按 toAgent 解析的：只匹配该 Agent 作为接手方的线程，且取最新。
    const hit = latestThreadForAgent(threads, agent.id);
    if (!hit?.id) { await selectAgent(agent); return; }
    // 只有确定有可接力线程时才切换工作区窗格，避免 no-thread 回退把 pane 清掉。
    if (!sameAsOpen && group) setWorkspacePane(group);
    const route = await attachAgentSession({threadId: hit.id, agentId: agent.id});
    if (!route || route.mode === 'detail') { await selectAgent(agent); return; }
    // 保留 workspacePane：NativeView 关闭后凭它回到离开前的工作区消息窗格。
    setSelected(agent.id);
    const nestedError = route?.route && route.route.ok === false ? (route.route.error || '原生面板打开失败') : '';
    setNative({agent, route: {...route, ...(nestedError ? {error: nestedError} : {}), descriptor: route.descriptor || null}});
  }

  // 只负责关 native（不碰选中态）；选中态由调用方决定。
  async function closeNativeView() {
    const threadId = native?.route?.descriptor?.threadId;
    // 同步回采不阻塞关闭：hub 离线时让它后台失败即可（bridge.syncThreadTurn 自身已 catch）。
    if (threadId) void syncThreadTurn(threadId);
    await closeNative();
    setNative(null);
    // openSettings/openMarket 关 native 后不会再改选中态：补回会诊页回落，避免侧栏高亮 agent 但主区是 ChatView。
    if (!workspacePane && selected !== 'quorum') { setSelected('quorum'); writeLastView('quorum'); }
  }

  async function backFromNative() {
    await closeNativeView();
    if (workspacePane) { setSelected(''); return; }
    setSelected('quorum'); writeLastView('quorum');
  }

  async function openSettings(tab) {
    await closeNativeView();
    setMarketOpen(false);
    setQuotaOpen(false);
    // 顶栏模型胶囊点击时直接落到「模型」页；侧栏齿轮进入时传 null，
    // 让 SettingsView 保留原有 tab（首次打开才由它自己回落到 general）。
    setSettingsInitialTab(tab || null);
    setSettingsOpen(true);
  }

  async function openMarket() {
    await closeNativeView();
    setSettingsOpen(false);
    setQuotaOpen(false);
    setMarketOpen(true);
  }

  async function openQuota() {
    await closeNativeView();
    setSettingsOpen(false);
    setMarketOpen(false);
    setQuotaOpen(true);
  }

  function closeQuota() {
    setQuotaOpen(false);
  }

  function closeMarket() {
    setMarketOpen(false);
  }

  async function selectQuorum() {
    setSelected('quorum');
    writeLastView('quorum');
    setWorkspacePane(null);
    setSettingsOpen(false);
    setMarketOpen(false);
    setQuotaOpen(false);
    await closeNativeView();
    await omb.openGroup();
  }

  function markNotificationsRead() {
    setNotifications((previous) => previous.map((item) => item.read ? item : {...item, read: true}));
  }

  function clearNotifications() {
    setNotifications([]);
  }

  async function openNotification(item) {
    markNotificationsRead();
    if (item.action?.kind === 'thread') {
      if (native) await closeNativeView();
      setSettingsOpen(false);
      setMarketOpen(false);
      setQuotaOpen(false);
      setWorkspacePane(null);
      await omb.openThread(item.action.id);
      return;
    }
    if (item.action?.kind === 'agent') {
      const agent = (omb.members || []).find((candidate) => candidate.id === item.action.id);
      if (agent) void selectAgentRef.current?.(agent);
    }
  }

  return (
    <Card variant="app-shell">
      <Card variant="app-backdrop" aria-hidden="true" />
      <Card variant="app-body" data-rail={size < 168 ? '1' : '0'}>
      <Sidebar
        quorum={omb.quorum}
        members={omb.members}
        selected={settingsOpen || marketOpen || quotaOpen ? '' : selected}
        settingsOpen={settingsOpen}
        marketOpen={marketOpen}
        quotaOpen={quotaOpen}
        onSelect={selectAgent}
        onQuorum={selectQuorum}
        // Sidebar 接收的 prop 名是 onSettings；这里写成 onOpenSettings 会让
        // 侧栏「设置」按钮点了完全没反应（T6 改 prop 名时漏改了这一处）。
        onSettings={() => void openSettings()}
        onMarket={() => void openMarket()}
        onQuota={() => void openQuota()}
        onRefresh={() => void omb.refresh()}
        onOpenWorkspace={(group) => void openWorkspaceMessage(group)}
        onViewAgent={(agent, group) => void viewWorkspaceAgent(agent, group)}
        onProjectViewChange={handleProjectViewChange}
        onToast={showToast}
        workspaces={workspaces}
        onCreateWorkspace={(group) => openWorkspaceForm(group)}
        onCreateProject={() => openWorkspaceForm(null, 'project')}
        selectedWorkspaceId={workspacePane?.workspace?.id || ''}
        onExpandRail={toggleRail}
        onToggleRail={toggleRail}
        filter={filter}
        setFilter={setFilter}
        size={size}
        onResizeStart={startResize}
        doneAgents={doneAgents}
        groupUnread={inGroup ? 0 : groupUnread}
        notifications={notifications}
        unreadNotifications={unreadNotifications}
        onNotificationsOpen={markNotificationsRead}
        onNotificationClear={clearNotifications}
        onNotificationOpen={openNotification}
      />
      {groupUnread > 0 && !inGroup ? <UnreadBar count={groupUnread} onClick={() => void selectQuorum()} /> : null}
      <Card variant="app-main" id="ombNativeHost">
        {quotaOpen ? (
          <QuotaView
            members={omb.members}
            threads={omb.threads}
            quorum={omb.quorum}
            onBack={closeQuota}
            onViewAgent={(agent) => void selectAgent(agent)}
            onOpenSettings={(tab) => void openSettings(tab)}
          />
        ) : marketOpen ? (
          <PluginMarketView onBack={closeMarket} />
        ) : native ? (
          <NativeView agent={native.agent} route={native.route} onBack={() => void backFromNative()} onSync={() => { const id = native.route?.descriptor?.threadId; if (id) void syncThreadTurn(id).then(() => void omb.refresh()); }} />
        ) : (
          <ChatView
            view={omb.view}
            messages={workspacePane ? workspaceMessages : omb.messages}
            send={workspacePane ? sendWorkspaceMessage : omb.send}
            quorum={omb.quorum}
            members={omb.members}
            threads={omb.threads}
            onRefresh={omb.refresh}
            onGroup={omb.openGroup}
            onOpenThread={omb.openThread}
            onOpenSettings={(tab) => void openSettings(tab)}
            onModelSaved={() => void refreshModel()}
            onToast={showToast}
            loading={omb.loading}
            error={omb.error}
            model={model}
            workspace={workspacePane ? {...workspacePane, agents: workspaceAgents, handedOffAgent} : undefined}
            onViewAgent={(agent, group) => void viewWorkspaceAgent(agent, group)}
            onContinueInAgent={(agent, group) => void continueInAgent(agent, group)}
            resumeByAgent={resumeByAgent}
          />
        )}
      </Card>
      </Card>
      {settingsOpen ? (
        <SettingsView
          onBack={() => setSettingsOpen(false)}
          members={omb.members}
          refresh={omb.refresh}
          skin={skin}
          setSkin={setSkin}
          initialTab={settingsInitialTab}
          activeTab={settingsTab}
          onTabChange={setSettingsTab}
          online={omb.online}
          workspaces={workspaces}
          onWorkspacesChanged={async () => {
            const list = await window.__ombData?.loadWorkspaces?.();
            if (Array.isArray(list)) setWorkspaces(list);
          }}
          onOpenMarket={() => void openMarket()}
          onRerunOnboarding={() => {
            try { window.localStorage.removeItem('quorum.omb.onboarded'); } catch { /* ignore */ }
            setSettingsOpen(false);
            setOnboarded(false);
          }}
          onModelSaved={() => { void refreshModel(); void omb.refresh(); }}
        />
      ) : null}
      <AlertDialog
        isOpen={!!resumeConfirm}
        onOpenChange={(open) => { if (!open && !resumeBusy) setResumeConfirm(null); }}
        title="在 Agent 原生会话中继续此会话？"
        description={(resumeConfirm ? ['目录：' + (resumeConfirm.descriptor.cwd || ''), '命令：' + ((resumeConfirm.descriptor.argv || []).join(' ') || ''), '（执行后原生回复不会回写 Hub）'].join('\n') : '')}
        cancelLabel="取消"
        actionLabel="打开原生会话"
        onAction={() => void runResumeConfirmed()}
        isActionLoading={resumeBusy}
      />
      <NewWorkspaceDialog
        isOpen={workspaceForm.open}
        onOpenChange={(open) => setWorkspaceForm((prev) => ({...prev, open}))}
        agents={omb.members}
        workspaces={workspaces}
        defaultCwd={workspaceForm.cwd}
        mode={workspaceForm.mode}
        onSubmit={submitWorkspaceForm}
      />
      {!onboarded ? <Onboarding onDone={finishOnboarding} /> : null}
    </Card>
  );
}
