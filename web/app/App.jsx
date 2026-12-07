import React, {useEffect, useRef, useState} from 'react';
import {HStack, StackItem} from '@astryxdesign/core/Layout';
import {useToast} from '@astryxdesign/core/Toast';
import Sidebar from './Sidebar';
import Onboarding from './Onboarding';
import ChatView from './ChatView';
import NativeView from './NativeView';
import SettingsView from './SettingsView';
import PluginMarketView from './PluginMarketView';
import {useOmb} from './useOmb';
import {closeNative, openNative} from './bridge';

export default function App({skin, setSkin}) {
  const omb = useOmb();
  const showToast = useToast();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [marketOpen, setMarketOpen] = useState(false);
  const [native, setNative] = useState(null);
  const [doneAgents, setDoneAgents] = useState({});
  const [selected, setSelected] = useState('quorum');
  // 群聊有新消息、但人正停在 Agent 原生视图或设置页时，提示他切回会诊。
  const [groupUnread, setGroupUnread] = useState(0);
  const membersRef = useRef(omb.members);
  membersRef.current = omb.members;
  const busyStartsRef = useRef({});
  const [model, setModel] = useState('');
  const [filter, setFilter] = useState('');
  const [size, setSize] = useState(() => {
    try {
      const saved = Number(window.localStorage.getItem('quorum.omb.sidebarWidth'));
      // 旧 OMB 的最小宽度是 200；迁移后默认用 280，避免一进来文本就被截断。
      return Number.isFinite(saved) && saved >= 260 ? saved : 280;
    } catch { return 280; }
  });
  const [onboarded, setOnboarded] = useState(() => {
    try { return window.localStorage.getItem('quorum.omb.onboarded') === '1'; } catch { return true; }
  });

  useEffect(() => {
    window.shell?.getConfig?.().then((cfg) => setModel(cfg?.quorum?.model || '')).catch(() => {});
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
    const off = shell.onStatusEvent((event) => {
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
      const agent = (membersRef.current || []).find((candidate) => candidate.id === id);
      const name = agent?.display_name || agent?.name || id;
      if (to !== 'idle' && to !== 'done' && to !== 'waiting' && to !== 'failed') return;
      const title = to === 'failed' ? '本轮失败' : to === 'waiting' ? '需要你确认' : '本轮完成';
      const body = to === 'failed' ? name + ' 本轮执行失败' : to === 'waiting' ? name + ' 正在等你回复' : name + ' 已完成本轮回复';
      if (to === 'idle' || to === 'done') {
        const started = busyStartsRef.current[id];
        const durationS = started ? Math.max(1, Math.round((Date.now() - started) / 1000)) : null;
        setDoneAgents((previous) => ({...previous, [id]: {at: Date.now(), durationS}}));
      }
      if (document.hasFocus()) {
        showToast({body: <span>{title}：{body}</span>, type: to === 'failed' ? 'error' : 'info', autoHideDuration: 6000, uniqueID: 'agent-' + id + '-' + to});
      } else {
        void shell.notify?.({title: 'Quorum · ' + title, body});
      }
    });
    return () => off?.();
  }, [showToast]);

  // 群聊新消息：只要人不在会诊页（原生 Agent 视图 / 设置 / 市场），就累计未读。
  useEffect(() => {
    const shell = window.shell;
    if (!shell?.onEvent) return undefined;
    const off = shell.onEvent((event) => {
      if (!event) return;
      const kind = String(event.kind || '');
      if (kind !== 'group.message') return;
      const from = String(event.detail?.from ?? '');
      if (from === 'human') return;
      setGroupUnread((count) => count + 1);
    });
    return () => off?.();
  }, []);

  const inGroup = !settingsOpen && !marketOpen && !native && selected === 'quorum';
  useEffect(() => {
    if (inGroup) setGroupUnread(0);
  }, [inGroup]);

  useEffect(() => {
    if (!native) return;
    const slot = document.getElementById('nativeSlot');
    if (!slot) return;
    const r = slot.getBoundingClientRect();
    const rect = {x: r.x, y: r.y, width: r.width, height: r.height};
    const s = window.shell;
    void (async () => {
      try {
        if (native.route.mode === 'terminal') await s?.setDesktopPaneBounds?.(rect);
        else if (native.route.mode === 'web') {
          await s?.setWebPaneBounds?.(rect);
          await s?.setWebPaneVisible?.(true);
        } else if (native.route.mode === 'desktop') {
          await s?.openDesktopPane?.(native.route.desktopKey || native.agent.id, rect);
          // NativeView 首帧布局稳定后 slot 会轻微移动；再同步一次真实矩形，
          // 否则 DSH 这类外部窗口会落在旧 slot 的左上角。
          const sync = () => {
            const current = document.getElementById('nativeSlot');
            if (!current) return;
            const r = current.getBoundingClientRect();
            void s?.setDesktopPaneBounds?.({ x: r.x, y: r.y, width: r.width, height: r.height });
          };
          window.setTimeout(sync, 120);
          window.setTimeout(sync, 400);
        }
      } catch { /* pane 不可用时保留页内视图 */ }
    })();
  }, [native]);

  useEffect(() => {
    if (!native) return undefined;
    const keepPaneFront = (event) => {
      // 点击会诊群 / 设置 / 其他 Agent 时先按住 focus 守护：
      // 否则第一下点击只把 OMB 激活，随后 pane 又被拉回前台。
      if (event.target instanceof Element && event.target.closest('.native-bar, .roster-row, .sidebar-foot')) {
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

  function startResize(e) {
    e.preventDefault();
    const startX = e.clientX;
    const startW = size;
    const move = (ev) => {
      const next = Math.max(96, Math.min(420, startW + ev.clientX - startX));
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
    if (native) await closeNativeView();
    setSelected(agent.id);
    setSettingsOpen(false);
    setMarketOpen(false);
    setDoneAgents((previous) => {
      if (!previous[agent.id]) return previous;
      const next = {...previous};
      delete next[agent.id];
      return next;
    });
    const route = await openNative(agent);
    if (route) setNative({agent, route});
  }

  async function closeNativeView() {
    await closeNative();
    setNative(null);
  }

  async function openSettings() {
    await closeNativeView();
    setMarketOpen(false);
    setSettingsOpen(true);
  }

  async function openMarket() {
    await closeNativeView();
    setSettingsOpen(false);
    setMarketOpen(true);
  }

  function closeMarket() {
    setMarketOpen(false);
  }

  async function selectQuorum() {
    setSelected('quorum');
    setSettingsOpen(false);
    setMarketOpen(false);
    await closeNativeView();
    await omb.openGroup();
  }

  return (
    <HStack className="omb-app" gap={0} style={{height: '100dvh'}}>
      <Sidebar
        quorum={omb.quorum}
        members={omb.members}
        selected={settingsOpen || marketOpen ? '' : selected}
        onSelect={selectAgent}
        onQuorum={selectQuorum}
        onSettings={() => void openSettings()}
        onMarket={() => void openMarket()}
        filter={filter}
        setFilter={setFilter}
        size={size}
        onResizeStart={startResize}
        doneAgents={doneAgents}
        groupUnread={inGroup ? 0 : groupUnread}
      />
      {groupUnread > 0 && !inGroup ? (
        <button className="group-unread-bar" type="button" onClick={() => void selectQuorum()}>
          <span className="group-unread-dot" />
          <span>会诊群有 {groupUnread} 条新消息</span>
          <span className="group-unread-action">回到会诊</span>
        </button>
      ) : null}
      <StackItem size="fill" className="omb-main" id="ombNativeHost">
        {settingsOpen ? (
          <SettingsView onBack={() => setSettingsOpen(false)} members={omb.members} refresh={omb.refresh} skin={skin} setSkin={setSkin} />
        ) : marketOpen ? (
          <PluginMarketView onBack={closeMarket} />
        ) : native ? (
          <NativeView agent={native.agent} route={native.route} onBack={() => void closeNativeView()} />
        ) : (
          <ChatView
            view={omb.view}
            messages={omb.messages}
            quorum={omb.quorum}
            members={omb.members}
            threads={omb.threads}
            send={omb.send}
            onRefresh={omb.refresh}
            onGroup={omb.openGroup}
            onSettings={() => void openSettings()}
            loading={omb.loading}
            error={omb.error}
            model={model}
          />
        )}
      </StackItem>
      {!onboarded ? <Onboarding onDone={finishOnboarding} /> : null}
    </HStack>
  );
}
