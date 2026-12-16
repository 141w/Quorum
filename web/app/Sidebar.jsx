import React, {useEffect, useState} from 'react';
import {HStack, VStack, StackItem} from '@astryxdesign/core/Layout';
import {Text} from '@astryxdesign/core/Text';
import {Card} from '@astryxdesign/core/Card';
import {TextInput} from '@astryxdesign/core/TextInput';
import {Icon} from '@astryxdesign/core/Icon';
import {Popover} from '@astryxdesign/core/Popover';
import {Item} from '@astryxdesign/core/Item';
import {ArrowPathIcon, BellIcon, ChatBubbleLeftEllipsisIcon, Cog6ToothIcon, FolderIcon, MagnifyingGlassIcon, PlusIcon, PuzzlePieceIcon, UserPlusIcon, ViewColumnsIcon} from '@heroicons/react/24/outline';
import AgentHud from './AgentHud';
import WorkspaceTree from './WorkspaceTree';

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
      <Card variant="row-inner">
        <AgentHud agent={agent} rail={rail} label={name} />
        {rail ? null : (
          <Card variant="row-content"><Card variant="row-text">
            <Text type="row-title" color="row-primary" maxLines={1}>{name}</Text>
            <Text type="row-sub" color="secondary" maxLines={1}>{agent.last_thread_title || (primary ? '联合会诊 · ' + (busyCount || 0) + ' 个进行中' : '')}</Text>
            {agent.waiting_on_you ? <Text type="row-badge" color="warning">待你回复</Text> : null}
            {!agent.waiting_on_you && unread > 0 ? <Text type="row-badge">{(unread > 99 ? '99+' : unread) + ' 条新消息'}</Text> : null}
          </Card></Card>
        )}
        {rail ? null : (
          <Card variant="row-meta">
            {doneInfo && !agent.waiting_on_you
              ? <Text type="row-state-done" color="success">完成{doneInfo.durationS != null ? ' · 已用时 ' + doneInfo.durationS + 's' : ''}</Text>
              : (!(label === '等你' && agent.waiting_on_you) ? <Text type={'row-state-' + (agent.state || 'idle')} color={agent.state === 'busy' || agent.state === 'done' ? 'success' : agent.state === 'failed' ? 'error' : 'disabled'}>{label}</Text> : null)}
            {meta ? <Text type="row-age" color="disabled">{meta}</Text> : null}
          </Card>
        )}
      </Card>
    </Card>
  );
}

function FootRow({label, icon, onClick, rail, id, badge = 0}) {
  return (
    <Card data-testid={id} variant={rail ? 'footrow-rail' : 'footrow'} role="button" tabIndex={0} aria-label={label} title={label} onClick={onClick} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onClick?.(); } }}>
      <Card variant={rail ? 'footrow-rail-inner' : 'footrow-inner'}>
        {rail ? <StackItem size="fill" /> : <Text type="foot-label" color="row-primary">{label}</Text>}
        {rail ? null : <StackItem size="fill" />}
        {badge > 0 ? <Card variant="footrow-badge">{badge > 99 ? '99+' : badge}</Card> : null}
        <Icon icon={icon} size="sm" color="secondary" />
        {rail ? <StackItem size="fill" /> : null}
      </Card>
    </Card>
  );
}

function FootIcon({label, icon, onClick, id, badge = 0, active = false}) {
  return (
    <Card
      data-testid={id}
      variant={active ? 'foot-icon-btn-active' : 'foot-icon-btn'}
      role="button"
      tabIndex={0}
      aria-label={label}
      title={label}
      onClick={onClick}
      onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onClick?.(); } }}
    >
      <Icon icon={icon} size="sm" color={active ? 'accent' : 'secondary'} />
      {badge > 0 ? <Card variant="foot-icon-badge">{badge > 99 ? '99+' : badge}</Card> : null}
    </Card>
  );
}

function NotificationPanel({notifications, onClear, onOpen, onItemClick}) {
  return (
    <Card variant="notification-panel">
      <Card variant="notification-head">
        <Text type="supporting" color="primary">通知</Text>
        <StackItem size="fill" />
        <Card variant="notification-clear" role="button" tabIndex={0} aria-label="清空通知" onClick={onClear} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onClear?.(); } }}>
          <Text type="supporting" color="secondary">清空</Text>
        </Card>
      </Card>
      {notifications.length ? notifications.map((item) => (
        <Item
          key={item.id}
          data-testid="notification-row"
          label={item.title}
          description={item.message}
          descriptionLines={2}
          onClick={() => { onOpen?.(item); onItemClick?.(); }}
          endContent={<Text type="supporting" color="disabled">{relTime(Math.round((Date.now() - item.at) / 1000))}</Text>}
        />
      )) : (
        <Card variant="notification-empty"><Text type="supporting" color="secondary">暂无通知</Text></Card>
      )}
    </Card>
  );
}

export default function Sidebar({quorum, members, selected, onSelect, onQuorum, onSettings, onMarket, onRefresh, onExpandRail, onOpenWorkspace, onViewAgent, onProjectViewChange, filter, setFilter, size, onResizeStart, doneAgents = {}, groupUnread = 0, notifications = [], unreadNotifications = 0, onNotificationsOpen, onNotificationClear, onNotificationOpen}) {
  const q = filter.trim().toLowerCase();
  const visible = members.filter((a) => !q || String(a.display_name || a.id).toLowerCase().includes(q) || String(a.id).toLowerCase().includes(q));
  const rail = size < 168;
  const [snapshotAgents, setSnapshotAgents] = useState([]);
  useEffect(() => {
    let alive = true;
    try { Promise.resolve(window.shell?.snapshot?.()).then((snap) => { if (alive && Array.isArray(snap?.agents)) setSnapshotAgents(snap.agents); }).catch(() => {}); } catch { /* ignore */ }
    return () => { alive = false; };
  }, []);
  const treeAgents = members.map((agent) => {
    const raw = snapshotAgents.find((a) => a && a.id === agent.id);
    return {...agent, cwd: raw?.cwd || agent.cwd || ''};
  });
  const treeVisible = treeAgents.filter((agent) => !q || [agent.display_name, agent.id, agent.last_thread_title, agent.runtime, agent.cwd].some((value) => String(value || '').toLowerCase().includes(q)));
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [projectView, setProjectView] = useState(false);
  const busyCount = members.filter((a) => a.state === 'busy' || a.state === 'waiting').length;
  return (
    <Card data-testid="sidebar" variant="sidebar" data-state={rail ? 'rail' : 'expanded'} width={rail ? 64 : size} height="100%">
      {rail ? <HStack height={46} paddingInlineStart={72} /> : (
        <Card variant="sidebar-brandrow">
          <Text type="sidebar-brand">Quorum</Text>
          <StackItem size="fill" />
          <Card variant="sidebar-chrome-btn" role="button" tabIndex={0} aria-label="切换侧边栏" title="切换侧边栏（⌘B）" onClick={() => window.dispatchEvent(new KeyboardEvent('keydown', {key: 'b', metaKey: true, ctrlKey: true, bubbles: true}))} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); window.dispatchEvent(new KeyboardEvent('keydown', {key: 'b', metaKey: true, ctrlKey: true, bubbles: true})); } }}>
            <Icon icon={ViewColumnsIcon} size="sm" color="secondary" />
          </Card>
        </Card>
      )}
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
      {rail ? null : (
        <Card variant="sidebar-nav">
          <Card variant={projectView ? 'sidebar-nav-item-active' : 'sidebar-nav-item'} role="button" tabIndex={0} aria-label={projectView ? '返回会话' : '切换到项目视图'} aria-expanded={projectView} title={projectView ? '返回会话' : '切换到项目视图'} onClick={() => setProjectView((value) => { const next = !value; onProjectViewChange?.(next); return next; })} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); setProjectView((value) => { const next = !value; onProjectViewChange?.(next); return next; }); } }}>
            <Icon icon={projectView ? FolderIcon : ChatBubbleLeftEllipsisIcon} size="sm" color="secondary" />
            <Text type="sidebar-nav-label">{projectView ? '项目' : '会话'}</Text>
            {projectView ? null : <StackItem size="fill" />}
            {projectView ? null : <Text type="sidebar-nav-count">{members.length}</Text>}
          </Card>
        </Card>
      )}
      <VStack gap={0} isScrollable paddingInline={rail ? 0 : 2}>
        {projectView ? null : (
          <>
            {rail ? null : (<Card variant="sidebar-section-row"><Text type="sidebar-section-title" color="secondary">会诊</Text></Card>)}
            <AgentRow
              agent={quorum || {id: 'quorum', display_name: 'Quorum 会诊群', runtime: 'quorum', state: 'idle'}}
              selected={selected === 'quorum'}
              onSelect={() => onQuorum?.()}
              primary
              rail={rail}
              unread={groupUnread}
              busyCount={busyCount}
            />
          </>
        )}
        {rail ? null : (
          <Card variant="sidebar-section-row">
            <Card
              variant="sidebar-section-title-btn"
              role="button"
              tabIndex={0}
              title={projectView ? '返回本机 Agent 视图' : '切换到项目视图'}
              aria-label={projectView ? '返回本机 Agent 视图' : '切换到项目视图'}
              aria-expanded={projectView}
              onClick={() => setProjectView((value) => !value)}
              onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); setProjectView((value) => !value); } }}
            >
              <Icon icon={projectView ? FolderIcon : ChatBubbleLeftEllipsisIcon} size="xsm" color="secondary" />
              <Text type="sidebar-section-title" color="secondary">{projectView ? '项目' : '本机 Agent'}</Text>
              <Card variant="sidebar-host-count">{members.length}</Card>
            </Card>
            <StackItem size="fill" />
            <Card variant="sidebar-section-actions">
              <Card variant="sidebar-section-action" role="button" tabIndex={0} title="新建会话" aria-label="新建会话" onClick={() => onQuorum?.()} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onQuorum?.(); } }}>
                <Icon icon={PlusIcon} size="xsm" color="secondary" />
              </Card>
              <Card variant="sidebar-section-action" role="button" tabIndex={0} title="新建 Agent" aria-label="新建 Agent" onClick={() => onSettings?.('agents')} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onSettings?.('agents'); } }}>
                <Icon icon={UserPlusIcon} size="xsm" color="secondary" />
              </Card>
              <Card variant="sidebar-section-action" role="button" tabIndex={0} title="刷新 Agent 列表" aria-label="刷新 Agent 列表" onClick={() => onRefresh?.()} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onRefresh?.(); } }}>
                <Icon icon={ArrowPathIcon} size="xsm" color="secondary" />
              </Card>
            </Card>
          </Card>
        )}
        {projectView && !rail && !filter.trim() ? (
          <>
            {rail ? null : (<Card variant="sidebar-section-row"><Text type="sidebar-section-title" color="secondary">工作区</Text></Card>)}
            <WorkspaceTree agents={treeVisible} selected={selected} onOpenWorkspace={onOpenWorkspace} onViewAgent={onViewAgent} />
          </>
        ) : (
          visible.map((agent) => (
            <AgentRow key={agent.id} agent={agent} selected={selected === agent.id} onSelect={onSelect} rail={rail} doneInfo={doneAgents[agent.id]} />
          ))
        )}
        {visible.length === 0 && !rail ? (
          <Text type="supporting" padding={2}>{filter.trim() ? '没有匹配的 Agent' : '还没有已注册的 Agent'}</Text>
        ) : null}
      </VStack>
      <StackItem size="fill" />
      <Card variant="sidebar-footer">
        {rail ? (
          <>
            <FootRow id="rail-expand-btn" label="展开侧边栏" icon={ViewColumnsIcon} onClick={onExpandRail} rail={rail} />
            <FootRow id="market-btn" label="插件市场" icon={PuzzlePieceIcon} onClick={onMarket} rail={rail} />
            <FootRow id="settings-btn" label="设置" icon={Cog6ToothIcon} onClick={onSettings} rail={rail} />
          </>
        ) : (
          <>
            <Card variant="footer-icons">
              <FootIcon id="settings-btn" label="设置" icon={Cog6ToothIcon} onClick={onSettings} />
              <Popover
                label="通知中心"
                placement="above"
                alignment="start"
                width={320}
                padding={0}
                isOpen={notificationsOpen}
                onOpenChange={(open) => { setNotificationsOpen(open); if (open) onNotificationsOpen?.(); }}
                content={<NotificationPanel notifications={notifications} onClear={onNotificationClear} onOpen={onNotificationOpen} onItemClick={() => setNotificationsOpen(false)} />}
              >
                <FootIcon id="notifications-btn" label="通知" icon={BellIcon} badge={unreadNotifications} />
              </Popover>
              <FootIcon id="market-btn" label="插件市场" icon={PuzzlePieceIcon} onClick={onMarket} />
            </Card>
            <Card variant="foot-icon-spacer" />
            <Card variant="footer-icons">
              <FootIcon id="rail-toggle-btn" label="切换侧边栏" icon={ViewColumnsIcon} onClick={() => window.dispatchEvent(new KeyboardEvent('keydown', {key: 'b', metaKey: true, ctrlKey: true, bubbles: true}))} />
            </Card>
          </>
        )}
      </Card>
      <Card variant="resize-handle" role="separator" aria-label="调整侧边栏宽度" onPointerDown={onResizeStart} />
    </Card>
  );
}
