import React, {useMemo, useState} from 'react';
import {Card} from '@astryxdesign/core/Card';
import {Text} from '@astryxdesign/core/Text';
import {Icon} from '@astryxdesign/core/Icon';
import {StackItem} from '@astryxdesign/core/Layout';
import {ChevronDownIcon, ChevronRightIcon, EyeIcon, FolderIcon} from '@heroicons/react/24/outline';
import {stateMeta, ageLabel, needsYouBadge} from './agent-state';

/** cwd → path segments；空 cwd 归为「未指定目录」。 */
function pathParts(cwd) {
  const raw = String(cwd || '').replace(/\/+$/, '');
  if (!raw) return ['未指定目录'];
  return raw.split('/').filter(Boolean);
}

function projectKey(cwd) {
  return String(cwd || '').replace(/\/+$/, '') || 'unknown';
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
      {needsYouBadge(agent) ? <Text type="workspace-needs-you" color="warning">待你回复</Text> : null}
      <Text type={'workspace-state-' + tone} color={tone === 'muted' ? 'disabled' : tone}>{label}</Text>
      <Card variant="workspace-view-agent" role="button" tabIndex={0} aria-label="查看 Agent" title="查看并吸附 Agent" onClick={(event) => { event.stopPropagation(); onViewAgent?.(agent); }} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); event.stopPropagation(); onViewAgent?.(agent); } }}>
        <Icon icon={EyeIcon} size="xsm" color="secondary" />
      </Card>
    </Card>
  );
}

function countAgents(node) {
  let n = node.agents.length;
  for (const child of node.children.values()) n += countAgents(child);
  return n;
}

function FolderNode({node, depth, collapsed, toggle, selected, onOpenWorkspace, onViewAgent}) {
  // 单链目录合并成一行（如 Applications / Quorum.app / Contents / Resources / hub），
  // 避免 5 层缩进把名字挤到截断；到有分支或叶子 Agent 的节点为止。
  let view = node;
  const chain = [node.name];
  while (view.children.size === 1 && view.agents.length === 0 && !view.group) {
    view = Array.from(view.children.values())[0];
    chain.push(view.name);
  }
  const isCollapsed = collapsed[view.path] === true;
  const total = countAgents(view);
  const hasChildren = view.children.size > 0 || view.agents.length > 0;
  return (
    <Card variant="workspace-project" role="treeitem" aria-expanded={!isCollapsed}>
      <Card
        data-testid="workspace-folder-row"
        data-depth={depth}
        variant="workspace-project-row"
        role="button"
        tabIndex={0}
        aria-label={(isCollapsed ? '展开 ' : '折叠 ') + chain.join(' / ')}
        title={view.path}
        onClick={() => hasChildren && toggle(view.path)}
        onKeyDown={(event) => { if ((event.key === 'Enter' || event.key === ' ') && hasChildren) { event.preventDefault(); toggle(view.path); } }}
      >
        <Icon icon={isCollapsed ? ChevronRightIcon : ChevronDownIcon} size="xsm" color="secondary" />
        <Icon icon={FolderIcon} size="sm" color="secondary" />
        <Text type="workspace-project-name" color="row-primary" maxLines={1}>{chain.join(' / ')}</Text>
        <StackItem size="fill" />
        <Card variant="workspace-project-count">{total}</Card>
      </Card>
      {isCollapsed ? null : (
        <>
          {Array.from(view.children.values()).sort((a, b) => a.name.localeCompare(b.name)).map((child) => (
            <FolderNode key={child.path} node={child} depth={depth + 1} collapsed={collapsed} toggle={toggle}
              selected={selected} onOpenWorkspace={onOpenWorkspace} onViewAgent={onViewAgent} />
          ))}
          {view.agents.map((agent) => (
            <WorkspaceRow key={agent.id} agent={agent} depth={depth + 1} selected={selected === agent.id}
              group={view.group} onOpenWorkspace={onOpenWorkspace} onViewAgent={onViewAgent} />
          ))}
        </>
      )}
    </Card>
  );
}

/**
 * Orca 风项目视图：按 cwd 拆成**文件夹层级树**（Applications → … → hub），
 * 叶子文件夹下面再挂该目录的 Agent 会话行。目录 = 分类单位，Agent 只是会话。
 */
export default function WorkspaceTree({agents = [], selected, onOpenWorkspace, onViewAgent}) {
  const [collapsed, setCollapsed] = useState({});
  const tree = useMemo(() => {
    const root = {name: '', path: '', children: new Map(), agents: [], group: null};
    for (const agent of agents) {
      const parts = pathParts(agent.cwd);
      let node = root;
      let path = '';
      for (const part of parts) {
        path += '/' + part;
        if (!node.children.has(part)) node.children.set(part, {name: part, path, children: new Map(), agents: [], group: null});
        node = node.children.get(part);
      }
      node.agents.push(agent);
      if (!node.group) node.group = {key: projectKey(agent.cwd), name: parts[parts.length - 1], cwd: agent.cwd || '', agents: []};
      node.group.agents.push(agent);
    }
    return root;
  }, [agents]);
  if (!agents.length) return null;
  const toggle = (path) => setCollapsed((prev) => ({...prev, [path]: !prev[path]}));
  const roots = Array.from(tree.children.values()).sort((a, b) => a.name.localeCompare(b.name));
  return (
    <Card variant="workspace-tree" role="tree" aria-label="文件夹">
      {roots.map((node) => (
        <FolderNode key={node.path} node={node} depth={1} collapsed={collapsed} toggle={toggle}
          selected={selected} onOpenWorkspace={onOpenWorkspace} onViewAgent={onViewAgent} />
      ))}
    </Card>
  );
}
