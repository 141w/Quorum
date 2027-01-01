import React, {useEffect, useState} from 'react';
import {VStack, StackItem} from '@astryxdesign/core/Layout';
import {Text} from '@astryxdesign/core/Text';
import {Card} from '@astryxdesign/core/Card';
import {TextInput} from '@astryxdesign/core/TextInput';
import {Icon} from '@astryxdesign/core/Icon';
import {Popover} from '@astryxdesign/core/Popover';
import {Item} from '@astryxdesign/core/Item';
import {ArrowPathIcon, BellIcon, ChartBarIcon, Cog6ToothIcon, FolderIcon, ListBulletIcon, MagnifyingGlassIcon, PlusIcon, PuzzlePieceIcon, Squares2X2Icon, ViewColumnsIcon} from '@heroicons/react/24/outline';
import AgentHud from './AgentHud';
import WorkspaceTree from './WorkspaceTree';
import {stateMeta} from './agent-state';

function relTime(seconds) {
  if (seconds == null) return '';
  if (seconds < 60) return seconds + ' 秒前';
  if (seconds < 3600) return Math.floor(seconds / 60) + ' 分钟前';
  if (seconds < 86400) return Math.floor(seconds / 3600) + ' 小时前';
  return Math.floor(seconds / 86400) + ' 天前';
}

function AgentRow({agent, selected, onSelect, primary, rail, doneInfo, unread = 0, busyCount = 0}) {
  const [label] = stateMeta(agent);
  const meta = primary ? '' : relTime(agent.last_event_age_s);
  const name = agent.display_name || agent.id;
  const subtitle = agent.last_thread_title || (primary ? (busyCount || 0) + ' 个进行中' : '');
  function renderStateChip() {
    if (agent.waiting_on_you) return <Text type="row-badge" color="warning">待你回复</Text>;
    if (unread > 0) return <Text type="row-badge" color="accent">{(unread > 99 ? '99+' : unread) + ' 条新消息'}</Text>;
    if (doneInfo) return <Text type="row-state-done" color="success">完成{doneInfo.durationS != null ? ' · 已用时 ' + doneInfo.durationS + 's' : ''}</Text>;
    let tone = 'disabled';
    if (agent.state === 'busy' || agent.state === 'done') tone = 'success';
    else if (agent.state === 'failed') tone = 'error';
    return <Text type={'row-state-' + (agent.state || 'idle')} color={tone}>{label}</Text>;
  }
  const stateChip = renderStateChip();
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
          <Card variant="row-content">
            <Card variant="row-line-top">
              <Text type="row-title" color="row-primary" maxLines={1}>{name}</Text>
              {meta ? <Text type="row-age" color="disabled">{meta}</Text> : null}
            </Card>
            <Card variant="row-line-bottom">
              <Text type="row-sub" color="secondary" maxLines={1}>{subtitle}</Text>
              {stateChip}
            </Card>
          </Card>
        )}
      </Card>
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
      <Icon icon={icon} size="sm" color={active ? 'primary' : 'secondary'} />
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

export default function Sidebar({quorum, members, selected, selectedWorkspaceId, settingsOpen = false, marketOpen = false, quotaOpen = false, onSelect, onQuorum, onSettings, onMarket, onQuota, onRefresh, onExpandRail, onToggleRail, onOpenWorkspace, onViewAgent, onProjectViewChange, workspaces = [], onCreateWorkspace, onCreateProject, filter, setFilter, size, onResizeStart, doneAgents = {}, groupUnread = 0, notifications = [], unreadNotifications = 0, onNotificationsOpen, onNotificationClear, onNotificationOpen, onToast = null}) {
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

  // 展开/折叠按钮：优先用 App 传入的回调，缺省时退回合成 ⌘B，避免宿主没接线时按钮完全失效。
  function requestToggleRail() {
    if (onToggleRail) { onToggleRail(); return; }
    if (onExpandRail) { onExpandRail(); return; }
    try { window.dispatchEvent(new KeyboardEvent('keydown', {key: 'b', metaKey: true, bubbles: true})); } catch { /* ignore */ }
  }
  function requestExpandRail() {
    if (onExpandRail) { onExpandRail(); return; }
    requestToggleRail();
  }
  async function openWorkspacesQuick() {
    const target = (workspaces || []).find((w) => String(w.id) === String(selectedWorkspaceId || '')) || (workspaces || [])[0];
    if (!target || !onOpenWorkspace) {
      changeProjectView(true);
      return;
    }
    // 先走共享的项目视图切换（关闭设置/市场/额度/原生等覆盖层并清空旧窗格），
    // 再在它完成后打开目标工作区；串行执行避免 closeNativeView 的异步清空覆盖刚设置的窗格。
    try {
      await onProjectViewChange?.(true);
      setProjectView(true);
      const wsAgents = members.filter((agent) => (target.agentIds || []).some((id) => String(id) === String(agent.id)));
      // 必须 await：App 侧 openWorkspaceMessage 会 await closeNativeView/openGroup，
      // 不 await 的话它内部的失败不会进上面的 catch，用户仍然看不到提示。
      await onOpenWorkspace({
        key: target.cwd || target.id,
        name: target.name || '未命名工作区',
        cwd: target.cwd || '',
        agents: wsAgents,
        workspace: {id: target.id, name: target.name || '未命名工作区', cwd: target.cwd || '', agentIds: target.agentIds || []},
        defaultAgent: 'quorum',
      });
    } catch (err) {
      console.error('[sidebar] 打开工作区失败', err);
      // 失败必须让用户看见，否则点了工作区毫无反应。
      onToast?.({body: '打开工作区失败：' + String(err?.message || err), type: 'error', uniqueID: 'workspace-open-failed'});
    }
  }
  function handleRailKeyDown(event) {
    const keys = ['ArrowDown', 'ArrowUp', 'Home', 'End'];
    if (!keys.includes(event.key)) return;
    const items = Array.from(event.currentTarget.querySelectorAll('[data-testid^="tool-"]'));
    if (!items.length) return;
    const idx = items.indexOf(document.activeElement);
    if (idx === -1) return;
    event.preventDefault();
    let next;
    if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = items.length - 1;
    else if (event.key === 'ArrowDown') next = (idx + 1) % items.length;
    else next = (idx - 1 + items.length) % items.length;
    items[next].focus();
  }
  function newWorkspace(group) { onCreateWorkspace?.({name: '新工作区', cwd: group?.cwd || '', agents: []}); }
  function newProject() { onCreateProject?.({name: '新项目', cwd: '', agents: []}); }
  return (
    <Card data-testid="sidebar" variant="sidebar" data-state={rail ? 'rail' : 'expanded'} width={rail ? 64 : size} height="100%">
      <Card variant={rail ? 'sidebar-topbar-rail' : 'sidebar-topbar'}>
        {rail ? null : <Text type="sidebar-topbar-title">Quorum</Text>}
        {rail ? (
          <Card
            data-testid="rail-expand-btn"
            variant="sidebar-chrome-btn"
            role="button"
            tabIndex={0}
            aria-label="展开侧边栏"
            title="展开侧边栏（⌘B）"
            onClick={requestExpandRail}
            onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); requestExpandRail(); } }}
          >
            <Icon icon={ViewColumnsIcon} size="sm" color="secondary" />
          </Card>
        ) : (
          <Card
            data-testid="rail-toggle-btn"
            variant="sidebar-chrome-btn"
            role="button"
            tabIndex={0}
            aria-label="切换侧边栏"
            title="切换侧边栏（⌘B）"
            onClick={requestToggleRail}
            onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); requestToggleRail(); } }}
          >
            <Icon icon={ViewColumnsIcon} size="sm" color="secondary" />
          </Card>
        )}
      </Card>
      <Card variant="sidebar-body-row">
      <Card variant="sidebar-toolrail" role="toolbar" aria-orientation="vertical" aria-label="主导航" onKeyDown={handleRailKeyDown}>
        <ToolIcon id="tool-projects-btn" label="项目" icon={Squares2X2Icon} active={!settingsOpen && !marketOpen && !quotaOpen && projectView} onClick={() => changeProjectView(true)} />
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
          <ToolIcon id="tool-notifications-btn" label="通知" icon={BellIcon} active={notificationsOpen} badge={unreadNotifications} />
        </Popover>
        <ToolIcon id="tool-sessions-btn" label="会话" icon={ListBulletIcon} active={!settingsOpen && !marketOpen && !quotaOpen && !projectView} onClick={() => changeProjectView(false)} />
        <ToolIcon id="tool-workspaces-btn" label="工作区会话" icon={FolderIcon} active={!settingsOpen && !marketOpen && !quotaOpen && Boolean(selectedWorkspaceId)} onClick={openWorkspacesQuick} />
        <ToolIcon id="tool-quota-btn" label="额度与用量" icon={ChartBarIcon} active={quotaOpen} onClick={onQuota} />
        <ToolIcon id="tool-market-btn" label="插件市场" icon={PuzzlePieceIcon} active={marketOpen} onClick={onMarket} />
        <StackItem size="fill" />
        <ToolIcon id="tool-refresh-btn" label="刷新" icon={ArrowPathIcon} onClick={onRefresh} />
        <ToolIcon id="tool-settings-btn" label="设置" icon={Cog6ToothIcon} active={settingsOpen} onClick={onSettings} />
      </Card>
      <Card variant="sidebar-content" data-collapsed={rail ? 'true' : 'false'}>
      {rail ? null : (
        <Card variant="sidebar-search-wrap">
          <Card variant="search-icon"><Icon icon={MagnifyingGlassIcon} size="xsm" color="tertiary" /></Card>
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
          <Card variant="workspace-empty"><Text type="supporting" color="secondary">暂无项目，点 + 新建</Text></Card>
        ) : (filter.trim() || !projectView) && visible.length === 0 && !rail ? (
          <Text type="supporting" padding={2}>{filter.trim() ? '没有匹配的 Agent' : '还没有已注册的 Agent'}</Text>
        ) : null}
      </VStack>
      <StackItem size="fill" />
      <Card variant="resize-handle" role="separator" aria-label="调整侧边栏宽度" onPointerDown={onResizeStart} />
      </Card>
      </Card>
    </Card>
  );
}
