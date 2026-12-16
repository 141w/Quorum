import React, {useMemo, useState} from 'react';
import {Card} from '@astryxdesign/core/Card';
import {Text} from '@astryxdesign/core/Text';
import {Icon} from '@astryxdesign/core/Icon';
import {StackItem} from '@astryxdesign/core/Layout';
import {ChevronDownIcon, ChevronRightIcon, EyeIcon, FolderIcon} from '@heroicons/react/24/outline';

/** 取工作目录最后两段，作为「项目」名；同一 cwd 的 Agent 归到同一项目下。 */
function projectOf(cwd) {
  const raw = String(cwd || '').replace(/\/+$/, '');
  if (!raw) return '未指定工作目录';
  const parts = raw.split('/').filter(Boolean);
  if (!parts.length) return raw;
  return parts.slice(-1)[0];
}

function projectKey(cwd) {
  return String(cwd || '').replace(/\/+$/, '') || 'unknown';
}

function stateMeta(agent) {
  if (agent.waiting_on_you) return ['等你', 'warning'];
  const map = {
    busy: ['进行中', 'success'],
    waiting: ['等你', 'warning'],
    done: ['完成', 'success'],
    failed: ['失败', 'error'],
    idle: ['空闲', 'muted'],
  };
  return map[agent.state] || map.idle;
}

function ageLabel(seconds) {
  const s = Number(seconds);
  if (!Number.isFinite(s)) return '';
  if (s < 60) return s + ' 秒前';
  if (s < 3600) return Math.floor(s / 60) + ' 分钟前';
  if (s < 86400) return Math.floor(s / 3600) + ' 小时前';
  return Math.floor(s / 86400) + ' 天前';
}

function WorkspaceRow({agent, selected, group, onOpenWorkspace, onViewAgent, depth}) {
  const [label, tone] = stateMeta(agent);
  const name = agent.display_name || agent.id;
  const meta = ageLabel(agent.last_event_age_s);
  const subtitle = agent.last_thread_title || (agent.open_threads ? agent.open_threads + ' 个线程' : '');
  return (
    <Card
      data-testid="workspace-row"
      data-depth={depth}
      variant={selected ? 'workspace-row-selected' : 'workspace-row'}
      role="button"
      tabIndex={0}
      aria-pressed={selected}
      title={name + ' · ' + label + ' · 查看消息'}
      onClick={() => onOpenWorkspace?.({...group, focusAgent: agent})}
      onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onOpenWorkspace?.({...group, focusAgent: agent}); } }}
    >
      <Card variant={'workspace-status-' + (agent.state || 'idle')} aria-hidden="true" />
      <Card variant="workspace-row-text">
        <Text type="workspace-title" color="row-primary" maxLines={1}>{name}</Text>
        {subtitle ? <Text type="workspace-sub" color="secondary" maxLines={1}>{subtitle}</Text> : null}
      </Card>
      <StackItem size="fill" />
      {meta ? <Text type="workspace-meta" color="disabled">{meta}</Text> : null}
      <Text type={'workspace-state-' + tone} color={tone === 'muted' ? 'disabled' : tone}>{label}</Text>
      <Card variant="workspace-view-agent" role="button" tabIndex={0} aria-label="查看 Agent" title="查看并吸附 Agent" onClick={(event) => { event.stopPropagation(); onViewAgent?.(agent); }} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); event.stopPropagation(); onViewAgent?.(agent); } }}>
        <Icon icon={EyeIcon} size="xsm" color="secondary" />
      </Card>
    </Card>
  );
}

/**
 * Orca 风「workspace / worktree 树」：按 Agent 的 cwd 聚成项目，项目下每个 Agent 是一行 worktree。
 * 与 Orca 的 repo→worktree 结构同构，但用的是 Quorum 真实字段（cwd / runtime / state）。
 */
export default function WorkspaceTree({agents = [], selected, onOpenWorkspace, onViewAgent}) {
  const [collapsed, setCollapsed] = useState({});
  const groups = useMemo(() => {
    const map = new Map();
    for (const agent of agents) {
      const key = projectKey(agent.cwd);
      if (!map.has(key)) map.set(key, {key, name: projectOf(agent.cwd), cwd: agent.cwd || '', agents: []});
      map.get(key).agents.push(agent);
    }
    return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
  }, [agents]);

  if (!groups.length) return null;

  return (
    <Card variant="workspace-tree" role="tree" aria-label="工作区">
      {groups.map((group) => {
        const isCollapsed = collapsed[group.key] === true;
        return (
          <Card key={group.key} variant="workspace-project" role="treeitem" aria-expanded={!isCollapsed}>
            <Card
              variant="workspace-project-row"
              role="button"
              tabIndex={0}
              aria-label={(isCollapsed ? '展开 ' : '折叠 ') + group.name}
              onClick={() => setCollapsed((prev) => ({...prev, [group.key]: !isCollapsed}))}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault();
                  setCollapsed((prev) => ({...prev, [group.key]: !isCollapsed}));
                }
              }}
            >
              <Icon icon={isCollapsed ? ChevronRightIcon : ChevronDownIcon} size="xsm" color="secondary" />
              <Icon icon={FolderIcon} size="sm" color="secondary" />
              <Text type="workspace-project-name" color="row-primary" maxLines={1}>{group.name}</Text>
              <StackItem size="fill" />
              <Card variant="workspace-project-count">{group.agents.length}</Card>
            </Card>
            {isCollapsed ? null : group.agents.map((agent) => (
              <WorkspaceRow
                key={agent.id}
                agent={agent}
                depth={1}
                selected={selected === agent.id}
                group={group}
                onOpenWorkspace={onOpenWorkspace}
                onViewAgent={onViewAgent}
              />
            ))}
          </Card>
        );
      })}
    </Card>
  );
}
