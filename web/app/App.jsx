import React, {useEffect, useState} from 'react';
import {HStack, VStack, StackItem} from '@astryxdesign/core/Layout';
import {Card} from '@astryxdesign/core/Card';
import {Button} from '@astryxdesign/core/Button';
import {Heading, Text} from '@astryxdesign/core/Text';
import {ResizeHandle, useResizable} from '@astryxdesign/core/Resizable';
import Sidebar from './Sidebar';
import ChatView from './ChatView';
import SettingsView from './SettingsView';
import {useOmb} from './useOmb';
import {closeNative, openNative} from './bridge';

function Onboarding({onDone}) {
  const [step, setStep] = useState(0);
  return (
    <VStack style={{position: 'fixed', inset: 0, zIndex: 50, background: 'var(--color-background-body)'}} hAlign="center" vAlign="center" padding={4}>
      <Card padding={6} width={520}>
        <VStack gap={3}>
          <Heading level={1}>欢迎使用 Quorum</Heading>
          <Text color="secondary">三步完成初始设置；凭据只保存在本机。</Text>
          <Text weight="medium">{step + 1}. {['选择默认终端', '扫描本机 Agent', '配置群主模型'][step]}</Text>
          <Text type="supporting" color="secondary">
            {step === 0 ? '设置页可以随时切换终端。' : step === 1 ? '扫描后可在设置页逐个添加 Agent。' : '群主需要一个 OpenAI 兼容模型；也可以先跳过。'}
          </Text>
          <HStack gap={2} justify="end">
            {step > 0 ? <Button label="上一步" variant="ghost" onClick={() => setStep(step - 1)} /> : null}
            {step < 2 ? <Button label="下一步" variant="primary" onClick={() => setStep(step + 1)} /> : <Button label="开始使用" variant="primary" onClick={onDone} />}
          </HStack>
        </VStack>
      </Card>
    </VStack>
  );
}

export default function App({skin, setSkin}) {
  const omb = useOmb();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [selected, setSelected] = useState('quorum');
  const [filter, setFilter] = useState('');
  const [onboarded, setOnboarded] = useState(() => {
    try { return window.localStorage.getItem('quorum.omb.onboarded') === '1'; } catch { return true; }
  });
  const resizable = useResizable({
    defaultSize: 260,
    minSize: 96,
    maxSize: 420,
    autoSaveId: 'quorum.omb.sidebar.width',
  });

  useEffect(() => {
    if (onboarded) return;
    // 首次进入不阻塞数据加载；用户点开始后写入标记。
  }, [onboarded]);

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
      if (route.mode === 'terminal') {
        await s?.setDesktopPaneBounds?.(rect);
      } else if (route.mode === 'web') {
        await s?.setWebPaneBounds?.(rect);
        await s?.setWebPaneVisible?.(true);
      } else if (route.mode === 'desktop') {
        await s?.openDesktopPane?.(agent.id, rect);
      }
    } catch { /* 原生 pane 不可用时保持聊天界面 */ }
  }

  async function selectQuorum() {
    setSelected('quorum');
    setSettingsOpen(false);
    await closeNative();
    await omb.openGroup();
  }

  return (
    <HStack height="100%" gap={0} style={{height: '100dvh', overflow: 'hidden', background: 'var(--color-background-body)', color: 'var(--color-text-primary)'}}>
      <Card width={resizable.size} height="100%" padding={0} variant="muted">
        <Sidebar
          quorum={omb.quorum}
          members={omb.members}
          selected={settingsOpen ? '' : selected}
          onSelect={selectAgent}
          onQuorum={selectQuorum}
          onSettings={() => setSettingsOpen(true)}
          filter={filter}
          setFilter={setFilter}
          size={resizable.size}
        />
      </Card>
      <ResizeHandle direction="horizontal" resizable={resizable.props} label="调整侧边栏宽度" />
      <StackItem size="fill">
        <VStack height="100%" className="omb-main" id="ombNativeHost">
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
            />
          )}
        </VStack>
      </StackItem>
      {!onboarded ? <Onboarding onDone={finishOnboarding} /> : null}
    </HStack>
  );
}
