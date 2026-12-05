import React, {useEffect, useRef, useState} from 'react';
import {HStack, StackItem} from '@astryxdesign/core/Layout';
import {useToast} from '@astryxdesign/core/Toast';
import Sidebar from './Sidebar';
import Onboarding from './Onboarding';
import ChatView from './ChatView';
import NativeView from './NativeView';
import SettingsView from './SettingsView';
import {useOmb} from './useOmb';
import {closeNative, openNative} from './bridge';

export default function App({skin, setSkin}) {
  const omb = useOmb();
  const showToast = useToast();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [native, setNative] = useState(null);
  const [doneAgents, setDoneAgents] = useState({});
  const [selected, setSelected] = useState('quorum');
  const membersRef = useRef(omb.members);
  membersRef.current = omb.members;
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
    const timer = window.setInterval(() => {
      setDoneAgents((previous) => {
        const now = Date.now();
        const next = {};
        let changed = false;
        for (const [id, at] of Object.entries(previous)) {
          if (now - at < 60000) next[id] = at;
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
      if (!id || (from !== 'busy' && from !== 'waiting')) return;
      const agent = (membersRef.current || []).find((candidate) => candidate.id === id);
      const name = agent?.display_name || agent?.name || id;
      if (to === 'busy') {
        setDoneAgents((previous) => {
          if (!previous[id]) return previous;
          const next = {...previous};
          delete next[id];
          return next;
        });
        return;
      }
      if (to !== 'idle' && to !== 'done' && to !== 'waiting' && to !== 'failed') return;
      const title = to === 'failed' ? '本轮失败' : to === 'waiting' ? '需要你确认' : '本轮完成';
      const body = to === 'failed' ? name + ' 本轮执行失败' : to === 'waiting' ? name + ' 正在等你回复' : name + ' 已完成本轮回复';
      if (to === 'idle' || to === 'done') setDoneAgents((previous) => ({...previous, [id]: Date.now()}));
      if (document.hasFocus()) {
        showToast({body: <span>{title}：{body}</span>, type: to === 'failed' ? 'error' : 'info', autoHideDuration: 6000, uniqueID: 'agent-' + id + '-' + to});
      } else {
        void shell.notify?.({title: 'Quorum · ' + title, body});
      }
    });
    return () => off?.();
  }, [showToast]);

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
        } else if (native.route.mode === 'desktop') await s?.openDesktopPane?.(native.agent.id, rect);
      } catch { /* pane 不可用时保留页内视图 */ }
    })();
  }, [native]);

  useEffect(() => {
    if (!native) return undefined;
    const keepPaneFront = (event) => {
      // 点击会诊群 / 设置等导航时不拉回 pane，否则刚关掉的原生视图会被重新激活。
      if (event.target instanceof Element && event.target.closest('.native-bar, .roster-row, .sidebar-foot')) return;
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
    setSelected(agent.id);
    setSettingsOpen(false);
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
    setSettingsOpen(true);
  }

  async function selectQuorum() {
    setSelected('quorum');
    setSettingsOpen(false);
    await closeNativeView();
    await omb.openGroup();
  }

  return (
    <HStack className="omb-app" gap={0} style={{height: '100dvh'}}>
      <Sidebar
        quorum={omb.quorum}
        members={omb.members}
        selected={settingsOpen ? '' : selected}
        onSelect={selectAgent}
        onQuorum={selectQuorum}
        onSettings={() => void openSettings()}
        filter={filter}
        setFilter={setFilter}
        size={size}
        onResizeStart={startResize}
        doneAgents={doneAgents}
      />
      <StackItem size="fill" className="omb-main" id="ombNativeHost">
        {settingsOpen ? (
          <SettingsView onBack={() => setSettingsOpen(false)} members={omb.members} refresh={omb.refresh} skin={skin} setSkin={setSkin} />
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
            onOpenThread={omb.openThread}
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
