import React, {useMemo, useState} from 'react';
import {Card} from '@astryxdesign/core/Card';
import {Text} from '@astryxdesign/core/Text';
import {Icon} from '@astryxdesign/core/Icon';
import {StackItem} from '@astryxdesign/core/Layout';
import {ChevronDownIcon, ChevronRightIcon, EyeIcon, FolderIcon, GlobeAltIcon, PlusIcon} from '@heroicons/react/24/outline';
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
function AgentRow({agent, group, selected, defaultSession, onOpenWorkspace, onViewAgent}) {
  const [label] = stateMeta(agent);
  const name = agent.runtime === 'quorum' ? 'Quorum' : (agent.display_name || agent.id);
  const meta = ageLabel(agent.last_event_age_s);
  const task = agent.last_thread_title || (agent.open_threads ? agent.open_threads + ' 个线程' : '空闲中');
  const open = () => onOpenWorkspace?.({...group, focusAgent: agent, defaultAgent: agent.runtime === 'quorum' ? 'quorum' : (group.defaultAgent || agent.id)});
  return (
    <Card data-testid="workspace-row" variant="workspace-agent-item">
      <Card
        variant={selected ? 'workspace-agent-row-selected' : 'workspace-agent-row'}
        role="button"
        tabIndex={0}
        aria-pressed={selected}
        title={name + ' · ' + task}
        onClick={open}
        onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); open(); } }}
      >
        <Card variant={'workspace-agent-dot-' + (agent.state || 'idle')} aria-hidden="true" />
        <Text type="workspace-agent-model" color="row-primary" maxLines={1}>{name}</Text>
        {defaultSession ? <Text type="workspace-default-badge" color="accent">默认</Text> : null}
        <StackItem size="fill" />
        {needsYouBadge(agent) ? <Text type="workspace-needs-you" color="warning">待你回复</Text> : null}
        {defaultSession ? null : <Text type="workspace-agent-time" color="secondary" maxLines={1}>{meta || task}</Text>}
      </Card>
      {agent.runtime === 'quorum' ? null : (
        <Card variant="workspace-view-agent" role="button" tabIndex={0} aria-label="查看 Agent" title={label + ' · 查看并吸附 Agent'} onClick={() => onViewAgent?.(agent, group)} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onViewAgent?.(agent, group); } }}>
          <Icon icon={EyeIcon} size="xsm" color="secondary" />
        </Card>
      )}
    </Card>
  );
}

function NewSessionRow({group, onOpenWorkspace}) {
  const open = () => onOpenWorkspace?.({...group, newThread: true, defaultAgent: group.agents?.[0]?.id || 'quorum'});
  return (
    <Card variant="workspace-new-session" role="button" tabIndex={0} aria-label="新建会话" title="在当前工作区新建会话" onClick={open} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); open(); } }}>
      <Icon icon={PlusIcon} size="xsm" color="secondary" />
      <Text type="workspace-agent-model" color="secondary">新建会话</Text>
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
const TREE_COLLAPSED_KEY = 'quorum.omb.treeCollapsed';

function readTreeCollapsed() {
  try {
    const raw = JSON.parse(window.localStorage.getItem(TREE_COLLAPSED_KEY) || '{}');
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
    const out = {};
    for (const [k, v] of Object.entries(raw)) {
      if ((k.startsWith('p:') || k.startsWith('w:')) && v === true) out[k] = true;
    }
    return out;
  } catch { return {}; }
}

export default function WorkspaceTree({agents = [], workspaces = [], quorum, selected, selectedWorkspaceId, onOpenWorkspace, onViewAgent, onCreateWorkspace}) {
  const [collapsed, setCollapsed] = useState(readTreeCollapsed);
  const quorumAgent = useMemo(() => ({id: 'quorum', display_name: quorum?.display_name || quorum?.name || 'Quorum', runtime: 'quorum', state: 'idle', cwd: ''}), [quorum]);
  const projects = useMemo(() => {
    const map = new Map();
    const byId = new Map(agents.map((a) => [String(a.id), a]));
    for (const agent of agents) {
      const parts = pathParts(agent.cwd);
      const key = projectKey(agent.cwd);
      if (!map.has(key)) map.set(key, {key, cwd: agent.cwd || '', name: projectName(parts), agents: [], workspaces: []});
      map.get(key).agents.push(agent);
    }
    // 真实 workspace 优先；没有对应 workspace 的目录按 runtime 回退，保证任何 Agent 都可见。
    const placedWorkspaceIds = new Set();
    for (const project of map.values()) {
      const matched = (workspaces || []).filter((ws) => {
        const wsCwd = String(ws.cwd || '').replace(/\/+$/, '');
        if (wsCwd) return wsCwd === project.key;
        const owner = Array.from(map.values()).find((candidate) => (ws.agentIds || []).some((id) => candidate.agents.some((a) => String(a.id) === String(id))));
        return owner === project;
      });
      const covered = new Set();
      for (const ws of matched) {
        placedWorkspaceIds.add(String(ws.id));
        const members = (ws.agentIds || []).map((id) => byId.get(String(id))).filter(Boolean);
        for (const m of members) covered.add(String(m.id));
        project.workspaces.push({
          key: ws.id,
          id: ws.id,
          name: ws.name || '未命名工作区',
          cwd: ws.cwd || project.cwd,
          agents: members,
          managed: true,
        });
      }
      const rest = project.agents.filter((a) => !covered.has(String(a.id)));
      const fallback = new Map();
      for (const agent of rest) {
        const runtime = String(agent.runtime || agent.id || 'agent');
        if (!fallback.has(runtime)) fallback.set(runtime, {key: 'rt:' + runtime, id: '', name: runtime, cwd: project.cwd, agents: [], managed: false});
        fallback.get(runtime).agents.push(agent);
      }
      project.workspaces.push(...fallback.values());
    }
    // 没有 Agent 的 workspace 也要显示（Orca 里空 worktree 同样在列表里）。
    const projectKeys = new Set(Array.from(map.keys()));
    for (const ws of workspaces || []) {
      if (placedWorkspaceIds.has(String(ws.id))) continue;
      const wsCwd = String(ws.cwd || '').replace(/\/+$/, '');
      if (wsCwd && projectKeys.has(wsCwd)) continue;
      const parts = pathParts(wsCwd || '');
      const key = wsCwd || ('ws:' + ws.id);
      if (!map.has(key)) map.set(key, {key, cwd: wsCwd, name: projectName(parts), agents: [], workspaces: []});
      const project = map.get(key);
      if (!project.workspaces.some((w) => w.id === ws.id)) {
        const members = (ws.agentIds || []).map((id) => byId.get(String(id))).filter(Boolean);
        project.workspaces.push({key: ws.id, id: ws.id, name: ws.name || '未命名工作区', cwd: ws.cwd || wsCwd, agents: members, managed: true});
      }
    }
    return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
  }, [agents, workspaces]);
  if (!projects.length) return null;
  const toggle = (key) => {
    const next = {...collapsed, [key]: !collapsed[key]};
    if (!next[key]) delete next[key];
    setCollapsed(next);
    try { window.localStorage.setItem(TREE_COLLAPSED_KEY, JSON.stringify(next)); } catch { /* 隐私模式忽略 */ }
  };

  return (
    <Card variant="workspace-tree" role="tree" aria-label="项目">
      {projects.map((project) => {
        const projectCollapsed = collapsed['p:' + project.key] === true;
        return (
          <Card key={project.key} variant="workspace-project" role="treeitem" aria-expanded={!projectCollapsed}>
            <Card data-testid="workspace-project-row" variant="workspace-project-row">
              <Card variant="workspace-project-toggle" role="button" tabIndex={0} aria-label={(projectCollapsed ? '展开 ' : '折叠 ') + project.name} title={project.cwd} onClick={() => toggle('p:' + project.key)} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); toggle('p:' + project.key); } }}>
                <Icon icon={projectCollapsed ? ChevronRightIcon : ChevronDownIcon} size="xsm" color="secondary" />
                <Icon icon={GlobeAltIcon} size="sm" color="secondary" />
                <Text type="workspace-project-name" color="row-primary" maxLines={1}>{project.name}</Text>
                <StackItem size="fill" />
                <Card variant="workspace-project-count">{project.workspaces.length}</Card>
              </Card>
              <Card variant="workspace-project-add" role="button" tabIndex={0} aria-label="在项目中新建工作区" title="在项目中新建工作区" onClick={() => onCreateWorkspace?.(project)} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onCreateWorkspace?.(project); } }}><Icon icon={PlusIcon} size="xsm" color="secondary" /></Card>
            </Card>
            {projectCollapsed ? null : project.workspaces.map((workspace) => {
              const wsCollapsed = collapsed['w:' + project.key + ':' + workspace.key] === true;
              const primary = workspace.agents[0] || {state: 'idle'};
              const wsName = workspace.name;
              const group = {key: project.key, name: project.name, cwd: project.cwd, agents: workspace.managed ? workspace.agents : project.agents, workspace: workspace.managed ? {id: workspace.id, name: workspace.name, cwd: workspace.cwd, agentIds: workspace.agents.map((a) => String(a.id))} : null, defaultAgent: 'quorum'};
              return (
                <Card key={workspace.key} data-testid="workspace-card" variant="workspace-card" role="treeitem" aria-expanded={!wsCollapsed}>
                  <Card variant="workspace-card-head">
                    <Card variant="workspace-card-toggle" role="button" tabIndex={0} aria-label={(wsCollapsed ? '展开 ' : '折叠 ') + wsName} onClick={() => toggle('w:' + project.key + ':' + workspace.key)} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); toggle('w:' + project.key + ':' + workspace.key); } }}>
                      <Card variant={'workspace-agent-dot-' + (primary.state || 'idle')} aria-hidden="true" />
                      <Text type="workspace-card-title" color="row-primary" maxLines={1}>{wsName}</Text>
                      <StackItem size="fill" />
                      {workspace.managed ? null : <Text type="workspace-card-tag" color="disabled">未建工作区</Text>}
                      <Text type="workspace-card-meta" color="secondary" maxLines={1}>{workspace.agents.length + 1} 个会话</Text>
                    </Card>
                  </Card>
                  {wsCollapsed ? null : (
                    <>
                      <AgentRow agent={quorumAgent} group={group} selected={selected === 'quorum' && String(selectedWorkspaceId || '') === String(workspace.id || '')} defaultSession onOpenWorkspace={onOpenWorkspace} />
                      {workspace.agents.map((agent) => (
                        <AgentRow key={agent.id} agent={agent} group={{...group, defaultAgent: agent.id}} selected={selected === agent.id} onOpenWorkspace={onOpenWorkspace} onViewAgent={onViewAgent} />
                      ))}
                      <NewSessionRow group={group} onOpenWorkspace={onOpenWorkspace} />
                    </>
                  )}
                </Card>
              );
            })}
          </Card>
        );
      })}
    </Card>
  );
}
