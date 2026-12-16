import React, {useMemo, useState} from 'react';
import {Card} from '@astryxdesign/core/Card';
import {Text} from '@astryxdesign/core/Text';
import {Icon} from '@astryxdesign/core/Icon';
import {StackItem} from '@astryxdesign/core/Layout';
import {ChevronDownIcon, ChevronRightIcon, EyeIcon, FolderIcon, GlobeAltIcon} from '@heroicons/react/24/outline';
import {stateMeta, ageLabel, needsYouBadge} from './agent-state';

function pathParts(cwd) {
  const raw = String(cwd || '').replace(/\/+$/, '');
  if (!raw) return ['未指定目录'];
  return raw.split('/').filter(Boolean);
}

function projectKey(cwd) {
  return String(cwd || '').replace(/\/+$/, '') || 'unknown';
}

/** 项目名：Orca 用仓库名；这里取 cwd 最后一段，若像 .app 包则再往上一层。 */
function projectName(parts) {
  const last = parts[parts.length - 1] || '未指定目录';
  const prev = parts[parts.length - 2];
  if (prev && /\.app$/i.test(last)) return prev + '/' + last;
  return last;
}

/** Orca 的 agent 行：状态点 + 任务名 + 模型 + 时间，右侧眼睛进入 Agent。 */
function AgentRow({agent, group, selected, onOpenWorkspace, onViewAgent}) {
  const [label, tone] = stateMeta(agent);
  const name = agent.display_name || agent.id;
  const meta = ageLabel(agent.last_event_age_s);
  const task = agent.last_thread_title || (agent.open_threads ? agent.open_threads + ' 个线程' : '空闲中');
  return (
    <Card
      data-testid="workspace-row"
      variant={selected ? 'workspace-agent-row-selected' : 'workspace-agent-row'}
      role="button"
      tabIndex={0}
      aria-pressed={selected}
      title={name + ' · ' + task}
      onClick={() => onOpenWorkspace?.({...group, focusAgent: agent})}
      onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onOpenWorkspace?.({...group, focusAgent: agent}); } }}
    >
      <Card variant={'workspace-agent-dot-' + (agent.state || 'idle')} aria-hidden="true" />
      <Text type="workspace-agent-model" color="row-primary" maxLines={1}>{name}</Text>
      <StackItem size="fill" />
      {needsYouBadge(agent) ? <Text type="workspace-needs-you" color="warning">待你回复</Text> : null}
      <Text type="workspace-agent-time" color="secondary" maxLines={1}>{meta || task}</Text>
      <Card variant="workspace-view-agent" role="button" tabIndex={0} aria-label="查看 Agent" title={label + ' · 查看并吸附 Agent'} onClick={(event) => { event.stopPropagation(); onViewAgent?.(agent); }} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); event.stopPropagation(); onViewAgent?.(agent); } }}>
        <Icon icon={EyeIcon} size="xsm" color="secondary" />
      </Card>
    </Card>
  );
}

/**
 * Orca 侧栏的四层结构：
 *   1. Projects 分组标题（右侧 3 个图标）
 *   2. 项目（= 一个 cwd / 文件夹）
 *   3. 工作区卡片（Orca 的 worktree 卡：圆角 hairline、分支行、内部 agent 列表）
 *   4. Agent 行（状态点 + 任务 + 模型 + 时间）
 * Quorum 没有 git worktree，卡片层用「运行时（runtime）」聚合，代表同一目录下的一个工作区。
 */
export default function WorkspaceTree({agents = [], selected, onOpenWorkspace, onViewAgent}) {
  const [collapsed, setCollapsed] = useState({});
  const projects = useMemo(() => {
    const map = new Map();
    for (const agent of agents) {
      const parts = pathParts(agent.cwd);
      const key = projectKey(agent.cwd);
      if (!map.has(key)) map.set(key, {key, cwd: agent.cwd || '', name: projectName(parts), agents: []});
      map.get(key).agents.push(agent);
    }
    return Array.from(map.values())
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((project) => {
        const workspaces = new Map();
        for (const agent of project.agents) {
          const runtime = String(agent.runtime || agent.id || 'agent');
          if (!workspaces.has(runtime)) workspaces.set(runtime, {key: runtime, runtime, agents: [], project});
          workspaces.get(runtime).agents.push(agent);
        }
        return {...project, workspaces: Array.from(workspaces.values())};
      });
  }, [agents]);

  if (!projects.length) return null;
  const toggle = (key) => setCollapsed((prev) => ({...prev, [key]: !prev[key]}));

  return (
    <Card variant="workspace-tree" role="tree" aria-label="项目">
      {projects.map((project) => {
        const projectCollapsed = collapsed['p:' + project.key] === true;
        return (
          <Card key={project.key} variant="workspace-project" role="treeitem" aria-expanded={!projectCollapsed}>
            <Card
              data-testid="workspace-project-row"
              variant="workspace-project-row"
              role="button"
              tabIndex={0}
              aria-label={(projectCollapsed ? '展开 ' : '折叠 ') + project.name}
              title={project.cwd}
              onClick={() => toggle('p:' + project.key)}
              onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); toggle('p:' + project.key); } }}
            >
              <Icon icon={projectCollapsed ? ChevronRightIcon : ChevronDownIcon} size="xsm" color="secondary" />
              <Icon icon={GlobeAltIcon} size="sm" color="secondary" />
              <Text type="workspace-project-name" color="row-primary" maxLines={1}>{project.name}</Text>
              <StackItem size="fill" />
              <Card variant="workspace-project-count">{project.agents.length}</Card>
            </Card>
            {projectCollapsed ? null : project.workspaces.map((workspace) => {
              const wsCollapsed = collapsed['w:' + project.key + ':' + workspace.key] === true;
              const primary = workspace.agents[0];
              const wsName = workspace.runtime;
              return (
                <Card
                  key={workspace.key}
                  data-testid="workspace-card"
                  variant="workspace-card"
                  role="treeitem"
                  aria-expanded={!wsCollapsed}
                >
                  <Card
                    variant="workspace-card-head"
                    role="button"
                    tabIndex={0}
                    aria-label={(wsCollapsed ? '展开 ' : '折叠 ') + wsName}
                    onClick={() => toggle('w:' + project.key + ':' + workspace.key)}
                    onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); toggle('w:' + project.key + ':' + workspace.key); } }}
                  >
                    <Card variant={'workspace-agent-dot-' + (primary.state || 'idle')} aria-hidden="true" />
                    <Text type="workspace-card-title" color="row-primary" maxLines={1}>{wsName}</Text>
                    <StackItem size="fill" />
                    <Text type="workspace-card-meta" color="secondary" maxLines={1}>{workspace.agents.length} 个 Agent</Text>
                  </Card>
                  <Text type="workspace-card-branch" color="secondary" maxLines={1}>{project.cwd || '未指定目录'}</Text>
                  {wsCollapsed ? null : workspace.agents.map((agent) => (
                    <AgentRow
                      key={agent.id}
                      agent={agent}
                      group={{key: project.key, name: project.name, cwd: project.cwd, agents: project.agents}}
                      selected={selected === agent.id}
                      onOpenWorkspace={onOpenWorkspace}
                      onViewAgent={onViewAgent}
                    />
                  ))}
                </Card>
              );
            })}
          </Card>
        );
      })}
    </Card>
  );
}
