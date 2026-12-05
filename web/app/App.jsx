import React, {useEffect, useState} from 'react';
import {HStack, StackItem} from '@astryxdesign/core/Layout';
import Sidebar from './Sidebar';
import Onboarding from './Onboarding';
import ChatView from './ChatView';
import NativeView from './NativeView';
import SettingsView from './SettingsView';
import {useOmb} from './useOmb';
import {closeNative, openNative} from './bridge';

export default function App({skin, setSkin}) {
  const omb = useOmb();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [native, setNative] = useState(null);
  const [selected, setSelected] = useState('quorum');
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
    const route = await openNative(agent);
    if (route) setNative({agent, route});
  }

  async function closeNativeView() {
    await closeNative();
    setNative(null);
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
        onSettings={() => setSettingsOpen(true)}
        filter={filter}
        setFilter={setFilter}
        size={size}
        onResizeStart={startResize}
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
            onSettings={() => setSettingsOpen(true)}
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
