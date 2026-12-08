import React from 'react';
import {HStack, VStack, StackItem} from '@astryxdesign/core/Layout';
import {Text} from '@astryxdesign/core/Text';
import AgentHud from './AgentHud';
import {Icon} from '@astryxdesign/core/Icon';
import {Cog6ToothIcon, MagnifyingGlassIcon, PuzzlePieceIcon} from '@heroicons/react/24/outline';
import {brandSrc, stateLabel} from './bridge';

const STATE_META = {
  busy: ['进行中', 'st-busy'],
  waiting: ['等你', 'st-waiting'],
  done: ['完成', 'st-done'],
  failed: ['失败', 'st-failed'],
  idle: ['空闲', 'st-idle'],
};

function relTime(seconds) {
  if (seconds == null) return '';
  if (seconds < 60) return seconds + ' 秒前';
  if (seconds < 3600) return Math.floor(seconds / 60) + ' 分钟前';
  if (seconds < 86400) return Math.floor(seconds / 3600) + ' 小时前';
  return Math.floor(seconds / 86400) + ' 天前';
}

function AgentRow({agent, selected, onSelect, primary, rail, doneInfo, unread = 0, busyCount = 0}) {
  const [label, cls] = STATE_META[agent.state] || STATE_META.idle;
  const meta = primary ? '' : relTime(agent.last_event_age_s);
  return (
    <button
      type="button"
      className={'roster-row' + (selected ? ' selected' : '')}
      onClick={() => onSelect?.(agent)}
      // rail 态只剩头像，用 title 补回名称与状态（悬停可见）。
      title={(agent.display_name || agent.id) + ' · ' + label}
      aria-pressed={selected}>
      <AgentHud agent={agent} rail={rail} label={agent.display_name || agent.id} />
      <span className="row-text">
        <span className="row-title">{agent.display_name || agent.id}</span>
        <span className="row-sub">{agent.last_thread_title || (primary ? '联合会诊 · ' + (busyCount || 0) + ' 个进行中' : '')}</span>
        {agent.waiting_on_you ? <span className="row-badge">待你回复</span> : null}
        {!agent.waiting_on_you && unread > 0 ? <span className="row-badge unread">{unread > 99 ? '99+' : unread} 条新消息</span> : null}
      </span>
      <span className="row-meta">
        {doneInfo && !agent.waiting_on_you
          ? <span className="row-state st-done">完成{doneInfo.durationS != null ? ' · 已用时 ' + doneInfo.durationS + 's' : ''}</span>
          : (!(label === '等你' && agent.waiting_on_you) ? <span className={'row-state ' + cls}>{label}</span> : null)}
        {meta ? <span className="row-age">{meta}</span> : null}
      </span>
    </button>
  );
}

export default function Sidebar({quorum, members, selected, onSelect, onQuorum, onSettings, onMarket, filter, setFilter, size, onResizeStart, doneAgents = {}, groupUnread = 0}) {
  const q = filter.trim().toLowerCase();
  const visible = members.filter((a) => !q || String(a.display_name || a.id).toLowerCase().includes(q) || String(a.id).toLowerCase().includes(q));
  const rail = size < 168;
  // 真实进行中数量：之前写死 0，和实际状态对不上。
  const busyCount = members.filter((a) => a.state === 'busy' || a.state === 'waiting').length;
  return (
    <VStack
      className="sidebar"
      data-state={rail ? 'rail' : 'expanded'}
      gap={0}
      // rail 态不写行内宽度：否则会压过 CSS 里 .sidebar[data-state="rail"] 的 88px，
      // 折叠后侧栏仍然占着拖动时的旧宽度。
      style={rail ? undefined : {width: size, flexBasis: size}}>
      <HStack className="traffic-row" gap={2}>
        <span className="dot red" /><span className="dot yellow" /><span className="dot green" />
      </HStack>

      <HStack className="sidebar-search" gap={2}>
        <Icon icon={MagnifyingGlassIcon} size="sm" className="search-icon" />
        <input
          id="sidebarSearch"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          placeholder="搜索"
          aria-label="搜索会话与 Agent"
        />
      </HStack>

      <VStack className="roster" gap={0}>
        <Text className="roster-group-label">会诊</Text>
        <AgentRow
          agent={quorum || {id: 'quorum', display_name: 'Quorum 会诊群', runtime: 'quorum', state: 'idle'}}
          selected={selected === 'quorum'}
          onSelect={() => onQuorum?.()}
          primary
          rail={rail}
          unread={groupUnread}
          busyCount={busyCount}
        />
        <Text className="roster-group-label">本机 Agent</Text>
        {visible.map((agent) => (
          <AgentRow key={agent.id} agent={agent} selected={selected === agent.id} onSelect={onSelect} rail={rail} doneInfo={doneAgents[agent.id]} />
        ))}
        {visible.length === 0 ? (
          <Text className="row-sub" style={{padding: '8px'}}>
            {filter.trim() ? '没有匹配的 Agent' : '还没有已注册的 Agent'}
          </Text>
        ) : null}
      </VStack>

      <button className="resize-handle" type="button" aria-label="调整侧边栏宽度" onPointerDown={onResizeStart} />

      <VStack className="sidebar-foot" gap={0}>
        <button className="foot-row" type="button" onClick={onMarket} aria-label="插件市场">
          <span className="status-dot online" />
          <span className="foot-label">插件市场</span>
          <span className="foot-spacer" />
          <Icon icon={PuzzlePieceIcon} size="sm" className="foot-gear" />
        </button>
        <button className="foot-row" type="button" onClick={onSettings} aria-label="设置">
          <span className="status-dot online" />
          <span className="foot-label">设置</span>
          <span className="foot-spacer" />
          <Icon icon={Cog6ToothIcon} size="sm" className="foot-gear" />
        </button>
      </VStack>
    </VStack>
  );
}
