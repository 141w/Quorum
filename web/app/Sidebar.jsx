import React, {useEffect, useState} from 'react';
import {HStack, VStack, StackItem} from '@astryxdesign/core/Layout';
import {Text} from '@astryxdesign/core/Text';
import {Card} from '@astryxdesign/core/Card';
import {TextInput} from '@astryxdesign/core/TextInput';
import {Icon} from '@astryxdesign/core/Icon';
import {Popover} from '@astryxdesign/core/Popover';
import {Item} from '@astryxdesign/core/Item';
import {ArrowPathIcon, BellIcon, ChatBubbleLeftEllipsisIcon, ClockIcon, Cog6ToothIcon, EllipsisHorizontalCircleIcon, FolderIcon, ListBulletIcon, MagnifyingGlassIcon, PlusIcon, PuzzlePieceIcon, Squares2X2Icon, UserPlusIcon, ViewColumnsIcon} from '@heroicons/react/24/outline';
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

function ToolIcon({label, icon, onClick, id, active = false, badge = 0}) {
  return (
    <Card
      data-testid={id}
      variant={active ? 'sidebar-tool-active' : 'sidebar-tool'}
      role="button"
      tabIndex={0}
      aria-label={label}
      aria-pressed={active}
      title={label}
      onClick={onClick}
      onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onClick?.(); } }}
    >
      <Icon icon={icon} size="sm" color={active ? 'accent' : 'secondary'} />
      {badge > 0 ? <Card variant="sidebar-tool-badge">{badge > 99 ? '99+' : badge}</Card> : null}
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

export default function Sidebar({quorum, members, selected, selectedWorkspaceId, onSelect, onQuorum, onSettings, onMarket, onRefresh, onExpandRail, onOpenWorkspace, onViewAgent, onProjectViewChange, workspaces = [], onCreateWorkspace, onCreateProject, filter, setFilter, size, onResizeStart, doneAgents = {}, groupUnread = 0, notifications = [], unreadNotifications = 0, onNotificationsOpen, onNotificationClear, onNotificationOpen}) {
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
  function changeProjectView(next) {
    setProjectView(next);
    onProjectViewChange?.(next);
  }
  function newWorkspace(group) { onCreateWorkspace?.({name: '新工作区', cwd: group?.cwd || '', agents: []}); }
  function newProject() { onCreateProject?.({name: '新项目', cwd: '', agents: []}); }
  return (
    <Card data-testid="sidebar" variant="sidebar" data-state={rail ? 'rail' : 'expanded'} width={rail ? 64 : size} height="100%">
      <HStack height="100%" gap={0}>
      <Card variant="sidebar-toolrail">
        <ToolIcon id="tool-projects-btn" label="项目" icon={Squares2X2Icon} active={projectView} onClick={() => changeProjectView(true)} />
        <Popover
          label="通知中心"
          placement="right"
          alignment="start"
          width={320}
          padding={0}
          isOpen={notificationsOpen}
          onOpenChange={(open) => { setNotificationsOpen(open); if (open) onNotificationsOpen?.(); }}
          content={<NotificationPanel notifications={notifications} onClear={onNotificationClear} onOpen={onNotificationOpen} onItemClick={() => setNotificationsOpen(false)} />}
        >
          <ToolIcon id="tool-notifications-btn" label="通知" icon={BellIcon} badge={unreadNotifications} />
        </Popover>
        <ToolIcon id="tool-sessions-btn" label="会话" icon={ListBulletIcon} active={!projectView} onClick={() => changeProjectView(false)} />
        <ToolIcon id="tool-workspaces-btn" label="工作区" icon={ClockIcon} active={projectView} onClick={() => changeProjectView(true)} />
        <ToolIcon id="tool-market-btn" label="插件市场" icon={EllipsisHorizontalCircleIcon} onClick={onMarket} />
        <StackItem size="fill" />
        <ToolIcon id="tool-refresh-btn" label="刷新" icon={ArrowPathIcon} onClick={onRefresh} />
        {rail ? <ToolIcon id="rail-expand-btn" label="展开侧边栏" icon={ViewColumnsIcon} onClick={onExpandRail} /> : null}
        <ToolIcon id="tool-settings-btn" label="设置" icon={Cog6ToothIcon} onClick={onSettings} />
      </Card>
      <Card variant="sidebar-content" data-collapsed={rail ? 'true' : 'false'}>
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
          <Card variant="sidebar-view-switch">
            <Card variant={!projectView ? 'sidebar-nav-item-active' : 'sidebar-nav-item'} role="button" tabIndex={0} aria-label="会话视图" aria-pressed={!projectView} onClick={() => changeProjectView(false)} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); changeProjectView(false); } }}>
              <Icon icon={ChatBubbleLeftEllipsisIcon} size="sm" color="secondary" />
              <Text type="sidebar-nav-label">会话</Text>
              <Text type="sidebar-nav-count">{members.length}</Text>
            </Card>
            <Card variant={projectView ? 'sidebar-nav-item-active' : 'sidebar-nav-item'} role="button" tabIndex={0} aria-label="项目视图" aria-pressed={projectView} onClick={() => changeProjectView(true)} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); changeProjectView(true); } }}>
              <Icon icon={FolderIcon} size="sm" color="secondary" />
              <Text type="sidebar-nav-label">项目</Text>
              <Text type="sidebar-nav-count">{workspaces.length}</Text>
            </Card>
          </Card>
        </Card>
      )}
      <VStack gap={0} isScrollable paddingInline={rail ? 0 : 2}>
        {projectView && !rail ? null : (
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
        {projectView ? null : (rail ? null : (
          <Card variant="sidebar-section-row"><Text type="sidebar-section-title" color="secondary">本机 Agent</Text><StackItem size="fill" /><Card variant="sidebar-host-count">{members.length}</Card></Card>
        ))}
        {projectView && !rail && !filter.trim() ? (
          <>
            {rail ? null : (
              <Card variant="sidebar-section-row">
                <Text type="sidebar-section-title" color="secondary">项目</Text>
                <StackItem size="fill" />
                <Card variant="sidebar-section-actions">
                  <Card variant="sidebar-section-action" role="button" tabIndex={0} title="新建项目" aria-label="新建项目" onClick={newProject} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); newProject(); } }}><Icon icon={PlusIcon} size="xsm" color="secondary" /></Card>
                  <Card variant="sidebar-section-action" role="button" tabIndex={0} title="新建工作区" aria-label="新建工作区" onClick={() => newWorkspace()} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); newWorkspace(); } }}><Icon icon={FolderIcon} size="xsm" color="secondary" /></Card>
                  <Card variant="sidebar-section-action" role="button" tabIndex={0} title="新建 Agent" aria-label="新建 Agent" onClick={() => onSettings?.('agents')} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onSettings?.('agents'); } }}><Icon icon={UserPlusIcon} size="xsm" color="secondary" /></Card>
                  <Card variant="sidebar-section-action" role="button" tabIndex={0} title="刷新项目与 Agent" aria-label="刷新项目与 Agent" onClick={onRefresh} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onRefresh?.(); } }}><Icon icon={ArrowPathIcon} size="xsm" color="secondary" /></Card>
                </Card>
              </Card>
            )}
            <WorkspaceTree agents={treeVisible} workspaces={workspaces} quorum={quorum} selected={selected} selectedWorkspaceId={selectedWorkspaceId} onOpenWorkspace={onOpenWorkspace} onViewAgent={onViewAgent} onCreateWorkspace={newWorkspace} />
          </>
        ) : (
          visible.map((agent) => (
            <AgentRow key={agent.id} agent={agent} selected={selected === agent.id} onSelect={onSelect} rail={rail} doneInfo={doneAgents[agent.id]} />
          ))
        )}
        {projectView && !rail && !filter.trim() && treeVisible.length === 0 && workspaces.length === 0 ? (
          <Card variant="workspace-empty"><Text type="supporting" color="secondary">还没有项目，点击右上角 + 新建项目。</Text></Card>
        ) : !projectView && visible.length === 0 && !rail ? (
          <Text type="supporting" padding={2}>{filter.trim() ? '没有匹配的 Agent' : '还没有已注册的 Agent'}</Text>
        ) : null}
      </VStack>
      <StackItem size="fill" />
      <Card variant="sidebar-footer">
        {rail ? (
          <>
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
      </HStack>
    </Card>
  );
}
