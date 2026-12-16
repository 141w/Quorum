import React from 'react';
import {Card} from '@astryxdesign/core/Card';
import {Text} from '@astryxdesign/core/Text';
import {Icon} from '@astryxdesign/core/Icon';
import {StackItem} from '@astryxdesign/core/Layout';
import {TextInput} from '@astryxdesign/core/TextInput';
import {ArrowPathIcon, EyeIcon, FolderIcon, PaperAirplaneIcon} from '@heroicons/react/24/outline';

function speakerFor(token) {
  return token && token.type === 'speaker' ? token : null;
}

/**
 * Orca 风格「工作区消息窗格」：点工作区打开的是消息流，不是直接吸附 Agent。
 * 数据全部来自现有 groupMessages / threads / agents；点击「查看 Agent」才调用 onViewAgent。
 */
export default function WorkspaceMessageView({workspace, messages = [], threads = [], onViewAgent, onSend, onRefresh, onOpenThread, loading = false, error = ''}) {
  const [draft, setDraft] = React.useState('');
  const [sending, setSending] = React.useState(false);
  const agents = workspace?.agents || [];
  const name = workspace?.name || '工作区';
  const agentIds = new Set(agents.map((a) => String(a.id || a.display_name || '')));
  const agentNames = new Set(agents.map((a) => String(a.display_name || a.id || '')));

  const cards = React.useMemo(() => {
    const out = [];
    let speaker = null;
    for (const token of messages || []) {
      if (!token || typeof token !== 'object') continue;
      if (token.type === 'speaker' || token.type === 'peer-label') { speaker = speakerFor(token); continue; }
      if (token.type === 'bubble-user' || token.type === 'bubble') {
        const who = token.type === 'bubble-user' ? '你' : (speaker?.name || 'Quorum');
        const isAgent = token.type === 'bubble' && (agentIds.has(String(speaker?.name || '')) || agentNames.has(String(speaker?.name || '')));
        const agent = agents.find((a) => String(a.display_name || a.id) === String(speaker?.name || ''));
        out.push({who, text: String(token.text || ''), isAgent, agent, meta: speaker?.meta || ''});
      }
    }
    return out;
  }, [messages, agents, agentIds, agentNames]);

  const relatedThreads = React.useMemo(() => {
    const text = Array.from(agentNames).join(' ');
    return (threads || []).filter((t) => {
      const hay = String(t.title || t.display_name || t.last_thread_title || '');
      return !text || Array.from(agentNames).some((n) => n && hay.includes(n));
    }).slice(0, 8);
  }, [threads, agentNames]);

  async function submit() {
    const value = String(draft || '').trim();
    if (!value || sending) return;
    setSending(true);
    try { await onSend?.(value); setDraft(''); } finally { setSending(false); }
  }

  return (
    <Card variant="ws-pane" data-testid="workspace-message-view">
      <Card variant="ws-pane-head">
        <Icon icon={FolderIcon} size="sm" color="secondary" />
        <Text type="ws-pane-title" maxLines={1}>{name}</Text>
        <Text type="ws-pane-sub">{agents.length} 个 Agent · {relatedThreads.length} 条会诊</Text>
        <StackItem size="fill" />
        {agents[0] ? (
          <Card variant="ws-view-agent" role="button" tabIndex={0} aria-label="查看 Agent" title="查看并吸附该工作区的 Agent" data-testid="view-agent-btn" onClick={() => onViewAgent?.(agents[0])} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onViewAgent?.(agents[0]); } }}>
            <Icon icon={EyeIcon} size="xsm" color="secondary" />
            <Text type="ws-view-agent-text">查看 Agent</Text>
          </Card>
        ) : null}
        <Card variant="ws-refresh" role="button" tabIndex={0} aria-label="刷新工作区消息" title="刷新" onClick={() => void onRefresh?.()}>
          <Icon icon={ArrowPathIcon} size="xsm" color="secondary" />
        </Card>
      </Card>

      <Card variant="ws-pane-scroll" isScrollable>
        <Card variant="ws-task-card">
          <Card variant="ws-task-head">
            <Icon icon={FolderIcon} size="xsm" color="secondary" />
            <Text type="ws-task-title" color="row-primary">{name}</Text>
          </Card>
          <Text type="ws-task-body">工作区消息流 · 与 Orca 一致，先读消息，再按需查看某个 Agent。</Text>
          <Card variant="ws-agent-chips">
            {agents.map((agent) => (
              <Card key={agent.id} variant="ws-agent-chip" role="button" tabIndex={0} title={'查看 ' + (agent.display_name || agent.id)} onClick={() => onViewAgent?.(agent)}>
                <Text type="ws-agent-chip-text">{agent.display_name || agent.id}</Text>
              </Card>
            ))}
          </Card>
        </Card>

        {cards.length ? cards.map((card, i) => (
          <Card key={i} variant="ws-msg-card">
            <Card variant="ws-msg-head">
              <Card variant="ws-msg-dot" />
              <Text type="ws-msg-who" color="row-primary">{card.who}</Text>
              {card.meta ? <Text type="ws-msg-meta" color="secondary">{card.meta}</Text> : null}
              <StackItem size="fill" />
              {card.isAgent && card.agent ? <Text type="ws-msg-agent-hint" color="secondary">来自该工作区的 Agent</Text> : null}
            </Card>
            <Text type="ws-msg-text">{card.text}</Text>
          </Card>
        )) : (
          <Card variant="ws-empty"><Text type="ws-empty-text" color="secondary">该工作区暂无会诊消息。你可以在下面发一条，或从会诊列表打开已有线程。</Text></Card>
        )}

        {relatedThreads.length ? (
          <Card variant="ws-threads">
            <Text type="ws-section-label" color="secondary">会诊线程</Text>
            {relatedThreads.map((thread) => (
              <Card key={thread.id} variant="ws-thread-row">
                <Card variant="ws-thread-dot" />
                <Text type="ws-thread-title" maxLines={1}>{thread.title || thread.display_name || thread.id}</Text>
                <StackItem size="fill" />
                <Text type="ws-thread-meta" color="secondary">{thread.fromAgent || thread.last_thread_title || thread.status || ''}</Text>
                <Card variant="ws-thread-open" role="button" tabIndex={0} aria-label="查看会诊" title="查看会诊" onClick={() => void onOpenThread?.(thread.id)}>
                  <Text type="ws-thread-open-text">›</Text>
                </Card>
              </Card>
            ))}
          </Card>
        ) : null}
      </Card>

      <Card variant="ws-composer-dock">
        <TextInput
          id="workspaceComposer"
          size="composer"
          type="text"
          label="发消息到当前工作区"
          isLabelHidden
          value={draft}
          onChange={setDraft}
          placeholder="发消息到当前工作区…"
          onKeyDown={(event) => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); void submit(); } }}
        />
        <Card variant="ws-composer-send" role="button" tabIndex={0} aria-label="发送消息" title="发送" onClick={() => void submit()}>
          <Icon icon={PaperAirplaneIcon} size="xsm" color="secondary" />
        </Card>
      </Card>
      {error ? <Text type="ws-error" color="error">{error}</Text> : null}
      {loading ? <Text type="ws-loading" color="muted">加载中…</Text> : null}
    </Card>
  );
}
