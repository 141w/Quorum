import React from 'react';
import {HStack, VStack, StackItem} from '@astryxdesign/core/Layout';
import {Text} from '@astryxdesign/core/Text';

const BADGE = {cli: 'CLI', web: '网页', desktop: '桌面', terminal: '终端', detail: '详情'};

export default function NativeView({agent, route, onBack}) {
  const mode = route?.mode || 'detail';
  const label = agent?.display_name || agent?.name || agent?.id || 'Agent';
  const meta = mode === 'terminal'
    ? '默认终端 · ' + (route?.terminalId || 'warp')
    : mode === 'detail'
      ? (route?.reason || '')
      : (agent?.runtime || '');

  return (
    <VStack className="agent-native" gap={0}>
      <HStack className="native-bar" gap={2} vAlign="center">
        <button className="native-back" type="button" onClick={onBack} title="返回会诊" aria-label="返回会诊">‹</button>
        <Text className="native-badge">{BADGE[mode] || '详情'}</Text>
        <Text className="native-title">{label}</Text>
        <Text className="native-meta">{meta}</Text>
        <StackItem size="fill" />
        <button className="native-close" type="button" onClick={onBack} title="关闭原生视图" aria-label="关闭原生视图">✕</button>
      </HStack>

      <VStack className="native-body" gap={0}>
        {route?.error ? (
          <Text as="div" className="app-banner" data-tone="danger" role="alert">
            <Text className="app-banner-text">{route.error}</Text>
            <button className="app-banner-action" type="button" onClick={onBack}>返回会诊</button>
          </Text>
        ) : null}
        {mode === 'detail' ? (
          <Text as="div" className="native-detail">
            <Text className="native-badge">详情</Text>
            <Text>{label}</Text>
            {meta ? <Text className="native-meta">{meta}</Text> : null}
          </Text>
        ) : (
          <Text as="div" id="nativeSlot" className="native-slot" aria-label={label + ' 原生面板'}>
            <Text className="native-slot-hint">原生面板已贴合</Text>
          </Text>
        )}
      </VStack>
    </VStack>
  );
}
