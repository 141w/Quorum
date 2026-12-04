import React, {useEffect, useState} from 'react';
import {HStack, StackItem} from '@astryxdesign/core/Layout';
import Sidebar from './Sidebar';
import Onboarding from './Onboarding';
import ChatView from './ChatView';
import SettingsView from './SettingsView';
import {useOmb} from './useOmb';
import {closeNative, openNative} from './bridge';

export default function App({skin, setSkin}) {
  const omb = useOmb();
  const [settingsOpen, setSettingsOpen] = useState(false);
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
    const host = document.getElementById('ombNativeHost');
    if (!host || !route) return;
    const r = host.getBoundingClientRect();
    const rect = {x: r.x, y: r.y, width: r.width, height: r.height};
    const s = window.shell;
    try {
      if (route.mode === 'terminal') await s?.setDesktopPaneBounds?.(rect);
      else if (route.mode === 'web') {
        await s?.setWebPaneBounds?.(rect);
        await s?.setWebPaneVisible?.(true);
      } else if (route.mode === 'desktop') await s?.openDesktopPane?.(agent.id, rect);
    } catch { /* 原生 pane 不可用时保持聊天界面 */ }
  }

  async function selectQuorum() {
    setSelected('quorum');
    setSettingsOpen(false);
    await closeNative();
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
