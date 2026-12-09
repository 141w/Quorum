import React from 'react';
import {HStack, VStack, StackItem} from '@astryxdesign/core/Layout';
import {Text} from '@astryxdesign/core/Text';
import {Badge} from '@astryxdesign/core/Badge';
import {Button} from '@astryxdesign/core/Button';
import {TextInput} from '@astryxdesign/core/TextInput';
import AgentHud from './AgentHud';

const STATE_META = { busy: '进行中', waiting: '等你', done: '完成', failed: '失败', idle: '空闲' };

function relTime(seconds) {
  if (seconds == null) return '';
  if (seconds < 60) return seconds + ' 秒前';
  if (seconds < 3600) return Math.floor(seconds / 60) + ' 分钟前';
  if (seconds < 86400) return Math.floor(seconds / 3600) + ' 小时前';
  return Math.floor(seconds / 86400) + ' 天前';
}

function AgentRow({agent, selected, onSelect, primary, rail, doneInfo, unread = 0, busyCount = 0}) {
  const label = STATE_META[agent.state] || STATE_META.idle;
  const meta = primary ? '' : relTime(agent.last_event_age_s);
  const name = agent.display_name || agent.id;
  return (
    <HStack data-testid="roster-row" gap={2} vAlign="center" paddingBlock={1} paddingInline={2}
      role="button" tabIndex={0} aria-pressed={selected}
      onClick={() => onSelect?.(agent)}>
      <AgentHud agent={agent} rail={rail} label={name} />
      <VStack gap={0.5} width="100%">
        <Text weight={selected ? 'semibold' : 'normal'} maxLines={1}>{name}</Text>
        {agent.last_thread_title || primary
          ? <Text type="supporting" maxLines={1}>{agent.last_thread_title || ('联合会诊 · ' + (busyCount || 0) + ' 个进行中')}</Text>
          : null}
        {agent.waiting_on_you ? <Badge text="待你回复" tone="warning" /> : null}
        {!agent.waiting_on_you && unread > 0 ? <Badge text={(unread > 99 ? '99+' : unread) + ' 条新消息'} tone="info" /> : null}
      </VStack>
      <StackItem size="fill" />
      <VStack gap={0.5} hAlign="end">
        {doneInfo && !agent.waiting_on_you
          ? <Text type="supporting">完成{doneInfo.durationS != null ? ' · ' + doneInfo.durationS + 's' : ''}</Text>
          : (label === '等你' && agent.waiting_on_you ? null : <Text type="supporting">{label}</Text>)}
        {meta ? <Text type="supporting">{meta}</Text> : null}
      </VStack>
    </HStack>
  );
}

export default function Sidebar({quorum, members, selected, onSelect, onQuorum, onSettings, onMarket, filter, setFilter, size, onResizeStart, doneAgents = {}, groupUnread = 0}) {
  const q = filter.trim().toLowerCase();
  const visible = members.filter((a) => !q || String(a.display_name || a.id).toLowerCase().includes(q) || String(a.id).toLowerCase().includes(q));
  const rail = size < 168;
  const busyCount = members.filter((a) => a.state === 'busy' || a.state === 'waiting').length;
  return (
    <VStack data-testid="sidebar" gap={2} width={rail ? 88 : size} height="100%" padding={2}>
      <TextInput label="搜索" isLabelHidden value={filter} onChange={(v) => setFilter(v)} placeholder="搜索" />
      <VStack gap={1}>
        <Text type="label" color="secondary">会诊</Text>
        <AgentRow
          agent={quorum || {id: 'quorum', display_name: 'Quorum 会诊群', runtime: 'quorum', state: 'idle'}}
          selected={selected === 'quorum'}
          onSelect={() => onQuorum?.()}
          primary
          rail={rail}
          unread={groupUnread}
          busyCount={busyCount}
        />
        <Text type="label" color="secondary">本机 Agent</Text>
        {visible.map((agent) => (
          <AgentRow key={agent.id} agent={agent} selected={selected === agent.id} onSelect={onSelect} rail={rail} doneInfo={doneAgents[agent.id]} />
        ))}
        {visible.length === 0 ? (
          <Text type="supporting">{filter.trim() ? '没有匹配的 Agent' : '还没有已注册的 Agent'}</Text>
        ) : null}
      </VStack>
      <StackItem size="fill" />
      <Button label="调整侧边栏宽度" variant="ghost" size="sm" onPointerDown={onResizeStart} />
      <VStack gap={1}>
        <Button data-testid="market-btn" label="插件市场" variant="ghost" onClick={onMarket} />
        <Button data-testid="settings-btn" label="设置" variant="ghost" onClick={onSettings} />
      </VStack>
    </VStack>
  );
}
