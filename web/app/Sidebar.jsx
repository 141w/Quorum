import React from 'react';
import {HStack, VStack, StackItem} from '@astryxdesign/core/Layout';
import {Text} from '@astryxdesign/core/Text';
import {StatusDot} from '@astryxdesign/core/StatusDot';
import {Card} from '@astryxdesign/core/Card';
import {TextInput} from '@astryxdesign/core/TextInput';
import {Icon} from '@astryxdesign/core/Icon';
import {Cog6ToothIcon, MagnifyingGlassIcon, PuzzlePieceIcon} from '@heroicons/react/24/outline';
import AgentHud from './AgentHud';

const SearchIcon = (props) => React.createElement(Icon, {...props, icon: MagnifyingGlassIcon, size: 'xsm', color: 'disabled'});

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
      variant={rail ? (selected ? 'row-rail-selected' : 'row-rail') : selected ? 'row-selected' : 'row'}
      role="button"
      tabIndex={0}
      aria-pressed={selected}
      title={name + ' · ' + label}
      onClick={() => onSelect?.(agent)}
      onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onSelect?.(agent); } }}>
      <HStack gap={0} vAlign="center" width="100%" hAlign={rail ? 'center' : undefined}>
        <AgentHud agent={agent} rail={rail} label={name} />
        {rail ? null : (
          <Card variant="row-content"><VStack gap={0}>
            <Text type="row-title" color="row-primary" maxLines={1}>{name}</Text>
            <Text type="row-sub" color="secondary" maxLines={1}>{agent.last_thread_title || (primary ? '联合会诊 · ' + (busyCount || 0) + ' 个进行中' : '')}</Text>
            {agent.waiting_on_you ? <Text type="row-badge" color="warning">待你回复</Text> : null}
            {!agent.waiting_on_you && unread > 0 ? <Text type="row-badge">{(unread > 99 ? '99+' : unread) + ' 条新消息'}</Text> : null}
          </VStack></Card>
        )}
        {rail ? null : (
          <HStack gap={1.5} hAlign="end">
            {doneInfo && !agent.waiting_on_you
              ? <Text type="row-state-done" color="success">完成{doneInfo.durationS != null ? ' · 已用时 ' + doneInfo.durationS + 's' : ''}</Text>
              : (!(label === '等你' && agent.waiting_on_you) ? <Text type={'row-state-' + (agent.state || 'idle')} color={agent.state === 'busy' || agent.state === 'done' ? 'success' : agent.state === 'failed' ? 'error' : 'disabled'}>{label}</Text> : null)}
            {meta ? <Text type="row-age" color="disabled">{meta}</Text> : null}
          </HStack>
        )}
      </HStack>
    </Card>
  );
}

function FootRow({label, icon, onClick, rail, id}) {
  return (
    <Card data-testid={id} variant="footrow" role="button" tabIndex={0} aria-label={label} onClick={onClick} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onClick?.(); } }}>
      <HStack gap={2.5} vAlign="center" width="100%">
        <Card variant="foot-dot"><StatusDot variant="success" label="可用" /></Card>
        {rail ? null : <Text type="foot-label" color="row-primary">{label}</Text>}
        <StackItem size="fill" />
        {rail ? null : <Icon icon={icon} size="sm" color="secondary" />}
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
      {rail ? null : <Card variant="search-icon"><Icon icon={MagnifyingGlassIcon} size="xsm" color="tertiary" /></Card>}
      {rail ? null : (
        <TextInput
          id="sidebarSearch"
          size="sm"
          type="search"
          label="搜索会话与 Agent"
          isLabelHidden
          value={filter}
          onChange={(v) => setFilter(v)}
          placeholder="搜索"
        />
      )}
      <VStack gap={0} isScrollable paddingInline={2}>
        {rail ? null : <Text type="group-label" color="secondary">会诊</Text>}
        <AgentRow
          agent={quorum || {id: 'quorum', display_name: 'Quorum 会诊群', runtime: 'quorum', state: 'idle'}}
          selected={selected === 'quorum'}
          onSelect={() => onQuorum?.()}
          primary
          rail={rail}
          unread={groupUnread}
          busyCount={busyCount}
        />
        {rail ? null : <Text type="group-label" color="secondary">本机 Agent</Text>}
        {visible.map((agent) => (
          <AgentRow key={agent.id} agent={agent} selected={selected === agent.id} onSelect={onSelect} rail={rail} doneInfo={doneAgents[agent.id]} />
        ))}
        {visible.length === 0 && !rail ? (
          <Text type="supporting" padding={2}>{filter.trim() ? '没有匹配的 Agent' : '还没有已注册的 Agent'}</Text>
        ) : null}
      </VStack>
      <StackItem size="fill" />
      <Card variant="sidebar-footer">
        <FootRow id="market-btn" label="插件市场" icon={PuzzlePieceIcon} onClick={onMarket} rail={rail} />
        <FootRow id="settings-btn" label="设置" icon={Cog6ToothIcon} onClick={onSettings} rail={rail} />
      </Card>
      <Card variant="resize-handle" role="separator" aria-label="调整侧边栏宽度" onPointerDown={onResizeStart} />
    </Card>
  );
}
