import React from 'react';
import {HStack, VStack, StackItem} from '@astryxdesign/core/Layout';
import {Text} from '@astryxdesign/core/Text';
import {Card} from '@astryxdesign/core/Card';
import {TextInput} from '@astryxdesign/core/TextInput';
import {Icon} from '@astryxdesign/core/Icon';
import {Cog6ToothIcon, PuzzlePieceIcon} from '@heroicons/react/24/outline';
import AgentHud from './AgentHud';

const STATE_META = {
  busy: ['进行中', 'warning'],
  waiting: ['等你', 'warning'],
  done: ['完成', 'success'],
  failed: ['失败', 'error'],
  idle: ['空闲', 'muted'],
};

function relTime(seconds) {
  if (seconds == null) return '';
  if (seconds < 60) return seconds + ' 秒前';
  if (seconds < 3600) return Math.floor(seconds / 60) + ' 分钟前';
  if (seconds < 86400) return Math.floor(seconds / 3600) + ' 小时前';
  return Math.floor(seconds / 86400) + ' 天前';
}

function AgentRow({agent, selected, onSelect, primary, rail, doneInfo, unread = 0, busyCount = 0}) {
  const [label, tone] = STATE_META[agent.state] || STATE_META.idle;
  const meta = primary ? '' : relTime(agent.last_event_age_s);
  const name = agent.display_name || agent.id;
  return (
    <Card
      data-testid="roster-row"
      variant={selected ? 'row-selected' : 'row'}
      role="button"
      tabIndex={0}
      aria-pressed={selected}
      title={name + ' · ' + label}
      onClick={() => onSelect?.(agent)}>
      <HStack gap={2.5} vAlign="center" width="100%">
        <AgentHud agent={agent} rail={rail} label={name} />
        {rail ? null : (
          <VStack gap={0.5} width="100%">
            <Text weight="medium" maxLines={1}>{name}</Text>
            <Text type="supporting" maxLines={1}>{agent.last_thread_title || (primary ? '联合会诊 · ' + (busyCount || 0) + ' 个进行中' : '')}</Text>
            {agent.waiting_on_you ? <Text type="supporting" tone="warning">待你回复</Text> : null}
            {!agent.waiting_on_you && unread > 0 ? <Text type="supporting" tone="info">{(unread > 99 ? '99+' : unread) + ' 条新消息'}</Text> : null}
          </VStack>
        )}
        {rail ? null : (
          <VStack gap={0.5} hAlign="end">
            {doneInfo && !agent.waiting_on_you
              ? <Text type="supporting" tone="success">完成{doneInfo.durationS != null ? ' · 已用时 ' + doneInfo.durationS + 's' : ''}</Text>
              : (!(label === '等你' && agent.waiting_on_you) ? <Text type="supporting" tone={tone}>{label}</Text> : null)}
            {meta ? <Text type="supporting">{meta}</Text> : null}
          </VStack>
        )}
      </HStack>
    </Card>
  );
}

function FootRow({label, icon, onClick, rail, id}) {
  return (
    <Card data-testid={id} variant="footrow" role="button" tabIndex={0} aria-label={label} onClick={onClick}>
      <HStack gap={2.5} vAlign="center" width="100%">
        <Text tone="success">●</Text>
        {rail ? null : <Text>{label}</Text>}
        <StackItem size="fill" />
        {rail ? null : <Icon icon={icon} size="sm" />}
      </HStack>
    </Card>
  );
}

export default function Sidebar({quorum, members, selected, onSelect, onQuorum, onSettings, onMarket, filter, setFilter, size, onResizeStart, doneAgents = {}, groupUnread = 0}) {
  const q = filter.trim().toLowerCase();
  const visible = members.filter((a) => !q || String(a.display_name || a.id).toLowerCase().includes(q) || String(a.id).toLowerCase().includes(q));
  const rail = size < 168;
  const busyCount = members.filter((a) => a.state === 'busy' || a.state === 'waiting').length;
  return (
    <Card data-testid="sidebar" variant="sidebar" data-state={rail ? 'rail' : 'expanded'} width={rail ? 88 : size} height="100%">
      <HStack height={46} paddingInlineStart={72} />
      {rail ? null : (
        <TextInput
          id="sidebarSearch"
          size="sm"
          label="搜索会话与 Agent"
          isLabelHidden
          value={filter}
          onChange={(v) => setFilter(v)}
          placeholder="搜索"
        />
      )}
      <VStack gap={0} isScrollable paddingInline={2}>
        {rail ? null : <Text type="supporting" paddingBlock={1} paddingInline={2}>会诊</Text>}
        <AgentRow
          agent={quorum || {id: 'quorum', display_name: 'Quorum 会诊群', runtime: 'quorum', state: 'idle'}}
          selected={selected === 'quorum'}
          onSelect={() => onQuorum?.()}
          primary
          rail={rail}
          unread={groupUnread}
          busyCount={busyCount}
        />
        {rail ? null : <Text type="supporting" paddingBlock={1} paddingInline={2}>本机 Agent</Text>}
        {visible.map((agent) => (
          <AgentRow key={agent.id} agent={agent} selected={selected === agent.id} onSelect={onSelect} rail={rail} doneInfo={doneAgents[agent.id]} />
        ))}
        {visible.length === 0 && !rail ? (
          <Text type="supporting" padding={2}>{filter.trim() ? '没有匹配的 Agent' : '还没有已注册的 Agent'}</Text>
        ) : null}
      </VStack>
      <StackItem size="fill" />
      <VStack gap={1} padding={2}>
        <FootRow id="market-btn" label="插件市场" icon={PuzzlePieceIcon} onClick={onMarket} rail={rail} />
        <FootRow id="settings-btn" label="设置" icon={Cog6ToothIcon} onClick={onSettings} rail={rail} />
      </VStack>
    </Card>
  );
}
