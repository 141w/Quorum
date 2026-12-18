import React, {useState} from 'react';
import {Text} from '@astryxdesign/core/Text';
import {Badge} from '@astryxdesign/core/Badge';
import {Card} from '@astryxdesign/core/Card';

const BADGE = {cli: 'CLI', web: '网页', desktop: '桌面', terminal: '终端', detail: '详情'};
const SYNC_BADGE = {
  'ledger-auto': {label: '账本自动同步', variant: 'success'},
  'mcp-assisted': {label: 'MCP 协同同步', variant: 'info'},
  'clipboard-manual': {label: '手动同步', variant: 'neutral'},
};

function ClickableCard({label, title, variant, hoverVariant, onClick, children}) {
  const [hovered, setHovered] = useState(false);
  return (
    <Card
      variant={hovered ? hoverVariant : variant}
      role="button"
      tabIndex={0}
      aria-label={label}
      title={title}
      onClick={onClick}
      onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onClick?.(); } }}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
    >
      {children}
    </Card>
  );
}

export default function NativeView({agent, route, onBack, onSync}) {
  const mode = route?.mode || 'detail';
  const label = agent?.display_name || agent?.name || agent?.id || 'Agent';
  const descriptor = route?.descriptor || null;
  const syncStrategy = descriptor?.syncStrategy || 'clipboard-manual';
  const syncBadge = SYNC_BADGE[syncStrategy] || SYNC_BADGE['clipboard-manual'];
  const meta = mode === 'terminal'
    ? '默认终端 · ' + (route?.terminalId || 'warp')
    : mode === 'detail'
      ? (route?.reason || '')
      : (agent?.runtime || '');

  return (
    <Card variant="agent-native" role="region" aria-label={label + ' 原生视图'}>
      <Card variant="native-bar">
        <ClickableCard label="返回会诊" title="返回会诊" variant="native-icon-btn" hoverVariant="native-icon-btn-hover" onClick={onBack}>‹</ClickableCard>
        <Text type="native-badge" color="secondary">{BADGE[mode] || '详情'}</Text>
        <Text type="native-title" color="row-primary">{label}</Text>
        <Text type="native-meta" color="disabled">{meta}</Text>
        {descriptor ? <Badge variant={syncBadge.variant} label={syncBadge.label} /> : null}
        {descriptor?.mode === 'desktop-hybrid' || descriptor?.mode === 'desktop-manual' ? (
          <Text type="native-meta" color="warning">原生会话已接管 · 后续消息以桌面端为准</Text>
        ) : null}
        {descriptor?.mcpInstalled ? <Badge variant="success" label="MCP 已连接" /> : null}
        {descriptor && syncStrategy === 'ledger-auto' ? (
          <ClickableCard label="刷新同步" title="立即从共享账本回采" variant="native-icon-btn" hoverVariant="native-icon-btn-hover" onClick={() => onSync?.()}>⟳</ClickableCard>
        ) : null}
        <Card variant="native-spacer" />
        <ClickableCard label="关闭原生视图" title="关闭原生视图" variant="native-icon-btn" hoverVariant="native-icon-btn-hover" onClick={onBack}>✕</ClickableCard>
      </Card>

      <Card variant="native-body">
        {route?.error ? (
          <Card variant="app-banner" data-tone="danger" role="alert">
            <Text type="app-banner-text" color="error">{route.error}</Text>
            <ClickableCard label="返回会诊" variant="app-banner-action" onClick={onBack}>返回会诊</ClickableCard>
          </Card>
        ) : null}
        {mode === 'detail' ? (
          <Card variant="native-detail">
            <Text type="native-badge" color="secondary">详情</Text>
            <Text type="native-title" color="row-primary">{label}</Text>
            {meta ? <Text type="native-meta" color="disabled">{meta}</Text> : null}
          </Card>
        ) : (
          <Card id="nativeSlot" variant="native-slot" role="region" aria-label={label + ' 原生面板'}>
            <Card variant="native-slot-hint">
              <Text type="native-meta" color="disabled">原生面板已贴合</Text>
            </Card>
          </Card>
        )}
      </Card>
    </Card>
  );
}
