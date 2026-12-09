import React from 'react';
import {HStack, VStack, StackItem} from '@astryxdesign/core/Layout';
import {Text} from '@astryxdesign/core/Text';
import {Badge} from '@astryxdesign/core/Badge';
import {Button} from '@astryxdesign/core/Button';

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
    <VStack gap={0} height="100%">
      <HStack gap={2} vAlign="center" paddingBlock={2} paddingInline={2}>
        <Button label="返回" variant="ghost" size="sm" onClick={onBack} />
        <Badge text={BADGE[mode] || '详情'} />
        <Text weight="semibold">{label}</Text>
        {meta ? <Text type="supporting">{meta}</Text> : null}
        <StackItem size="fill" />
        <Button label="关闭" variant="ghost" size="sm" onClick={onBack} />
      </HStack>

      <VStack gap={2} padding={2}>
        {route?.error ? (
          <HStack gap={2} vAlign="center" role="alert">
            <Text color="primary">{route.error}</Text>
            <Button label="返回会诊" variant="secondary" size="sm" onClick={onBack} />
          </HStack>
        ) : null}
        {mode === 'detail' ? (
          <VStack gap={1}>
            <Badge text="详情" />
            <Text>{label}</Text>
            {meta ? <Text type="supporting">{meta}</Text> : null}
          </VStack>
        ) : (
          <VStack id="nativeSlot" gap={1} hAlign="center" vAlign="center" height="100%" aria-label={label + ' 原生面板'}>
            <Text type="supporting">原生面板已贴合</Text>
          </VStack>
        )}
      </VStack>
    </VStack>
  );
}
