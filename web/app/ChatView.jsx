import React, {useMemo, useState} from 'react';
import {VStack, HStack, StackItem} from '@astryxdesign/core/Layout';
import {Heading, Text} from '@astryxdesign/core/Text';
import {Badge} from '@astryxdesign/core/Badge';
import {Avatar} from '@astryxdesign/core/Avatar';
import {DropdownMenu} from '@astryxdesign/core/DropdownMenu';
import {IconButton} from '@astryxdesign/core/IconButton';
import {Icon} from '@astryxdesign/core/Icon';
import {ChatLayout, ChatMessageList, ChatMessage, ChatMessageBubble, ChatSystemMessage, ChatComposer} from '@astryxdesign/core/Chat';
import {Markdown} from '@astryxdesign/core/Markdown';
import {ArrowPathIcon, StopIcon, Cog6ToothIcon} from '@heroicons/react/24/outline';
import {brandSrc, stateLabel} from './bridge';

function tokensToNodes(tokens) {
  const nodes = [];
  let speaker = null;
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (!t) continue;
    if (t.type === 'day') {
      nodes.push(<ChatSystemMessage key={'day-' + i} variant="divider">{t.text}</ChatSystemMessage>);
      continue;
    }
    if (t.type === 'speaker') { speaker = t; continue; }
    if (t.type === 'bubble-user') {
      nodes.push(
        <ChatMessage key={'u-' + i} sender="user">
          <ChatMessageBubble><Markdown density="compact">{t.text}</Markdown></ChatMessageBubble>
        </ChatMessage>
      );
      continue;
    }
    if (t.type === 'bubble') {
      nodes.push(
        <ChatMessage key={'a-' + i} sender="assistant" avatar={<Avatar src={brandSrc(speaker?.color || 'generic')} name={speaker?.name || 'Agent'} size="sm" tooltip={false} />}>
          <ChatMessageBubble><Markdown density="compact">{t.text}</Markdown></ChatMessageBubble>
        </ChatMessage>
      );
      continue;
    }
    if (t.type === 'peer') {
      nodes.push(<ChatSystemMessage key={'p-' + i}>{t.text}</ChatSystemMessage>);
    }
  }
  return nodes;
}

export default function ChatView({view, messages, quorum, members, threads, send, onRefresh, onGroup, onOpenThread, onSettings, loading, error}) {
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const nodes = useMemo(() => tokensToNodes(messages || []), [messages]);
  const thread = view.kind === 'thread' ? threads.find((t) => t.id === view.id) : null;
  const title = thread ? (thread.display_name || thread.id) : (quorum?.display_name || 'Quorum 会诊群');
  const subtitle = thread ? (thread.last_thread_title || '线程') : (quorum?.last_thread_title || '所有 Agent 的会诊现场');

  async function submit() {
    const text = draft.trim();
    if (!text || sending) return;
    setSending(true);
    const ok = await send(text);
    if (ok) setDraft('');
    setSending(false);
  }

  return (
    <VStack height="100%" className="omb-main" gap={0}>
      <HStack gap={2} padding={3} vAlign="center">
        <StackItem size="fill">
          <VStack gap={0.5}>
            <HStack gap={1} vAlign="center">
              <Heading level={1}>{title}</Heading>
              {view.kind === 'thread' ? <Badge text="线程" tone="info" /> : null}
              {quorum?.state ? <Badge text={stateLabel(quorum.state)} tone={quorum.state === 'waiting' ? 'warning' : 'neutral'} /> : null}
            </HStack>
            <Text type="supporting" color="secondary" maxLines={1}>{subtitle}</Text>
          </VStack>
        </StackItem>
        <DropdownMenu
          button={{label: '线程', variant: 'ghost', size: 'sm'}}
          items={[
            {label: 'Quorum 会诊群', onClick: onGroup},
            ...(threads || []).map((t) => ({label: t.display_name || t.id, onClick: () => onOpenThread?.(t.id)})),
          ]}
        />
        <IconButton label="刷新" tooltip="刷新" variant="ghost" icon={<Icon icon={ArrowPathIcon} />} onClick={() => onRefresh?.()} />
        <IconButton label="停止" tooltip="紧急停止" variant="ghost" icon={<Icon icon={StopIcon} />} onClick={() => window.shell?.emergencyStop?.()} />
        <IconButton label="设置" tooltip="设置" variant="ghost" icon={<Icon icon={Cog6ToothIcon} />} onClick={onSettings} />
      </HStack>

      {error ? <HStack paddingInline={3}><Text color="critical">{error}</Text></HStack> : null}

      <ChatLayout
        density="balanced"
        style={{flex: 1, minHeight: 0}}
        composer={
          <ChatComposer
            value={draft}
            onChange={setDraft}
            onSubmit={submit}
            placeholder={view.kind === 'thread' ? '回复这个线程…' : '发消息给会诊群…'}
            isDisabled={sending}
          />
        }>
        <ChatMessageList>
          {loading && nodes.length === 0 ? <ChatSystemMessage>正在加载…</ChatSystemMessage> : null}
          {!loading && nodes.length === 0 ? (
            <ChatSystemMessage>还没有消息。在下面输入内容，开始第一次会诊。</ChatSystemMessage>
          ) : null}
          {nodes}
        </ChatMessageList>
      </ChatLayout>
    </VStack>
  );
}
