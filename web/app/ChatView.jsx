import React, {useEffect, useMemo, useRef, useState} from 'react';
import {Heading} from '@astryxdesign/core/Heading';
import {Text} from '@astryxdesign/core/Text';
import {Card} from '@astryxdesign/core/Card';
import {Button} from '@astryxdesign/core/Button';
import {Popover} from '@astryxdesign/core/Popover';
import {TextArea} from '@astryxdesign/core/TextArea';
import {TextInput} from '@astryxdesign/core/TextInput';
import {Icon} from '@astryxdesign/core/Icon';
import {CheckIcon, ClipboardDocumentIcon, ExclamationCircleIcon} from '@heroicons/react/24/outline';
import {brandSrc} from './bridge';
import {stateMeta, needsYouBadge} from './agent-state';


const chatImageStyles = {
  message: {width: '20px', height: '20px', objectFit: 'contain', display: 'block'},
  mark: {width: '100%', height: '100%', objectFit: 'contain', display: 'block'},
  member: {width: '100%', height: '100%', objectFit: 'contain', maxWidth: '100%', maxHeight: '100%', display: 'block'},
  mention: {width: '16px', height: '16px', objectFit: 'contain', display: 'block'},
};

function formatElapsed(ms) {
  const total = Math.max(0, Math.floor(ms / 1000));
  const s = total % 60;
  const m = Math.floor(total / 60) % 60;
  const h = Math.floor(total / 3600);
  if (h) return h + ' 时 ' + m + ' 分 ' + s + ' 秒';
  if (m) return m + ' 分 ' + s + ' 秒';
  return s + ' 秒';
}
function BrandImage({kind = 'message', ...props}) { return React.createElement('img', {...props, style: chatImageStyles[kind] || chatImageStyles.message}); }

function ClickableCard({label, role = 'button', isDisabled = false, hoverOpacity, onClick, onKeyDown, children, ...props}) {
  return (
    <Card
      {...props}
      role={role}
      tabIndex={0}
      aria-label={label || props['aria-label']}
      aria-disabled={isDisabled || props['aria-disabled'] || undefined}
      onClick={(event) => { if (!isDisabled) onClick?.(event); }}
      onMouseEnter={(event) => { if (hoverOpacity) event.currentTarget.style.opacity = String(hoverOpacity); }}
      onMouseLeave={(event) => { if (hoverOpacity) event.currentTarget.style.opacity = ''; }}
      onKeyDown={(event) => {
        if (onKeyDown) { onKeyDown(event); return; }
        if (isDisabled) return;
        if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onClick?.(event); }
      }}
    >
      {children}
    </Card>
  );
}

const Bubble = React.memo(function Bubble({type, text, joined = false}) {
  const ref = useRef(null);
  const [copyState, setCopyState] = useState('');
  const copyTimerRef = useRef(0);
  useEffect(() => () => { if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current); }, []);
  useEffect(() => {
    if (!ref.current) return;
    const host = document.createElement('div');
    if (type === 'bubble' && window.OmbMarkdown) {
      window.OmbMarkdown.render(host, text);
    } else {
      host.textContent = String(text ?? '');
    }
    ref.current.replaceChildren(...Array.from(host.childNodes));
    ref.current.querySelectorAll('.md-p').forEach((node) => { if (node.parentElement?.lastElementChild === node) node.style.marginBottom = '0'; });
  }, [type, text]);
  async function copyText() {
    const value = String(text ?? '');
    let ok = false;
    try {
      if (typeof window.OmbMarkdown?.copyText === 'function') {
        ok = Boolean(await window.OmbMarkdown.copyText(value));
      } else if (typeof window.shell?.copyText === 'function') {
        await window.shell.copyText(value);
        ok = true;
      } else if (typeof navigator.clipboard?.writeText === 'function') {
        await navigator.clipboard.writeText(value);
        ok = true;
      }
    } catch {
      ok = false;
    }
    setCopyState(ok ? 'ok' : 'error');
    if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
    copyTimerRef.current = window.setTimeout(() => setCopyState(''), 1400);
  }
  const copyMeta = {
    ok: {label: '已复制', icon: CheckIcon, color: 'success'},
    error: {label: '复制失败', icon: ExclamationCircleIcon, color: 'error'},
  }[copyState] || {label: '复制消息', icon: ClipboardDocumentIcon, color: 'secondary'};
  const copyLabel = copyMeta.label;
  const copyIcon = copyMeta.icon;
  const copyColor = copyMeta.color;
  const variant = joined ? (type === 'bubble-user' ? 'bubble-user-joined' : 'bubble-agent-joined') : (type === 'bubble-user' ? 'bubble-user' : 'bubble-agent');
  return (
    <Card variant="bubble-wrap">
      <Card ref={ref} variant={variant} />
      <Card
        variant={type === 'bubble-user' ? 'bubble-copy-user' : 'bubble-copy'}
        data-copied={copyState === 'ok' ? '1' : '0'}
        data-copy-state={copyState || 'idle'}
        role="button"
        tabIndex={0}
        aria-label={copyLabel}
        title={copyLabel}
        onClick={() => void copyText()}
        onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); void copyText(); } }}
      >
        <Icon icon={copyIcon} size="xsm" color={copyColor} />
      </Card>
    </Card>
  );
}, (prev, next) => prev.type === next.type && prev.text === next.text && prev.joined === next.joined);

function Approval({token, onAnswer}) {
  return (
    <Card variant="approval-card">
      <Heading level={3} type="chat-approval">{token.title}</Heading>
      <Text as="p" type="approval-desc">{token.desc}</Text>
      {(token.options || []).map((option, index) => (
        <ClickableCard key={option} label={option} variant="approval-opt" onClick={() => onAnswer(option)}>
          <Card variant="approval-key"><Text type="inherit">{String.fromCharCode(65 + index)}</Text></Card>
          <Text type="inherit">{option}</Text>
        </ClickableCard>
      ))}
      <TextInput
        label="你自己的决定"
        isLabelHidden
        size="approval"
        placeholder="输入你自己的决定"
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.isComposing && !e.shiftKey) {
            const value = e.currentTarget.value.trim();
            if (value) onAnswer(value);
          }
        }}
      />
    </Card>
  );
}

/** 顶栏模型选择弹层：锚定胶囊，列出当前 provider 的已配置模型；沿用 OMB 的“列表 + 当前项 + 管理入口”结构。 */
function ModelPickerPill({model, onOpenSettings, onModelSaved}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [choices, setChoices] = useState([]);
  const [meta, setMeta] = useState(null);
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState('');
  const rootRef = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    const outside = (event) => {
      if (!(event.target instanceof Element) || !rootRef.current?.contains(event.target)) setOpen(false);
    };
    const escape = (event) => { if (event.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', outside);
    document.addEventListener('keydown', escape);
    return () => { document.removeEventListener('mousedown', outside); document.removeEventListener('keydown', escape); };
  }, [open]);

  async function loadModels(showBusy) {
    if (showBusy) setBusy(true);
    setError('');
    try {
      const data = await window.shell?.quorumModels?.();
      const current = data?.current || {};
      const providerId = current.providerId || current.provider;
      const configured = (Array.isArray(current.models) ? current.models : []).filter(Boolean).map((value) => ({value, label: value}));
      const options = (Array.isArray(data?.options) ? data.options : [])
        .filter((option) => option && providerId && (option.providerId || option.provider) === providerId && typeof option.value === 'string')
        .map((option) => ({value: option.value, label: option.label || option.value}));
      const merged = [];
      const seen = new Set();
      for (const choice of [{value: model, label: model}, ...configured, ...options]) {
        const value = String(choice?.value || '').trim();
        if (!value || seen.has(value)) continue;
        seen.add(value);
        merged.push({value, label: String(choice.label || value)});
      }
      setChoices(merged);
      setMeta(current);
      setLoaded(true);
    } catch (err) {
      setError('读取模型列表失败：' + String(err?.message || err));
    } finally { if (showBusy) setBusy(false); }
  }

  async function toggle() {
    const next = !open;
    setOpen(next);
    if (!next) return;
    setQuery('');
    if (!loaded) await loadModels(true);
    else void loadModels(false);
  }

  useEffect(() => { void loadModels(true); }, []);
  async function pick(value) {
    if (!value || value === model || busy) { setOpen(false); return; }
    const current = meta || {};
    setBusy(true); setError('');
    try {
      if (typeof window.shell?.saveQuorumModel !== 'function') throw new Error('当前环境不支持切换模型');
      const result = await window.shell.saveQuorumModel({
        providerId: current.providerId || current.provider || 'hub',
        baseUrl: current.baseUrl || '',
        apiKey: '',
        ...(current.apiKeyEnv ? {apiKeyEnv: current.apiKeyEnv} : {}),
        model: value,
        ...(current.api ? {api: current.api} : {}),
        ...(current.displayName ? {displayName: current.displayName} : {}),
        models: choices.map((choice) => choice.value),
        ...(Array.isArray(current.modelDetails) ? {modelDetails: current.modelDetails} : {}),
      });
      if (result?.ok !== true) throw new Error(result?.error || '保存失败');
      setOpen(false);
      await onModelSaved?.();
    } catch (err) {
      setError('切换失败：' + String(err?.message || err));
    } finally { setBusy(false); }
  }

  const filtered = choices.filter((choice) => !query.trim() || (choice.value + ' ' + choice.label).toLowerCase().includes(query.trim().toLowerCase()));
  return (
    <Card ref={rootRef} variant="model-picker-root" data-model-picker>
      <ClickableCard
        label={model || '模型未配置'}
        variant="ctl-pill"
        onClick={() => void toggle()}
        title={model ? '当前模型 ' + model + '，点击切换' : '模型未配置，点击选择'}>
        {model || '模型未配置'}
      </ClickableCard>
      {open ? (
        <Card variant="model-menu" data-model-picker padding={2}>
          <Card variant="model-menu-head" padding={0}>
            <Text type="settings-row-title" color="primary">切换模型</Text>
            <ClickableCard label="关闭模型列表" variant="model-menu-close" onClick={() => setOpen(false)}>✕</ClickableCard>
          </Card>
          <TextInput label="搜索模型" isLabelHidden size="sm" value={query} onChange={setQuery} placeholder="搜索模型" />
          {error ? <Text type="supporting" color="error">{error}</Text> : null}
          <Card variant="model-menu-list">
            {busy && !choices.length ? <Text type="supporting" color="secondary">加载中…</Text> : null}
            {!busy && !filtered.length ? <Text type="supporting" color="secondary">没有匹配的模型</Text> : null}
            {filtered.map((choice) => (
              <ClickableCard
                key={choice.value}
                label={choice.label}
                variant={choice.value === model ? 'model-row-current' : 'model-row'}
                padding={2}
                data-model-row
                aria-pressed={choice.value === model}
                onClick={() => void pick(choice.value)}>
                <Card variant="agent-menu-info">
                  <Text type="row-title" color={choice.value === model ? 'primary' : 'row-primary'} maxLines={1}>{choice.label}</Text>
                  {choice.value !== choice.label ? <Text type="row-sub" color="secondary" maxLines={1}>{choice.value}</Text> : null}
                </Card>
                {choice.value === model ? <Text type="row-state-done" color="success">✓</Text> : null}
              </ClickableCard>
            ))}
          </Card>
          <ClickableCard label="管理模型" variant="model-menu-manage" padding={1} onClick={() => { setOpen(false); onOpenSettings?.('model'); }}>管理模型 / 添加提供商</ClickableCard>
        </Card>
      ) : null}
    </Card>
  );
}

export default function ChatView({view, messages, quorum, members, threads, send, onRefresh, onGroup, onOpenThread, onOpenSettings, onModelSaved, loading, error, model, onToast, workspace, onViewAgent, onContinueInAgent, resumeByAgent = {}}) {
  const destinationKey = String(workspace?.workspace?.id || workspace?.key || (view.kind === 'thread' ? view.id : 'group'));
  const destinationRef = useRef(destinationKey);
  const previousDestinationRef = useRef(destinationKey);
  destinationRef.current = destinationKey;
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [awaitingReply, setAwaitingReply] = useState(false);
  const replyBaselineRef = useRef(0);
  const [thinkingSince, setThinkingSince] = useState(null);
  const [thinkingElapsed, setThinkingElapsed] = useState(0);
  const [thinkingStage, setThinkingStage] = useState('');
  const [plusOpen, setPlusOpen] = useState(false);
  const [mentionQuery, setMentionQuery] = useState(null);
  const [mentionIndex, setMentionIndex] = useState(0);
  const scrollRef = useRef(null);
  const inputRef = useRef(null);
  const thread = view.kind === 'thread' ? threads.find((t) => t.id === view.id) : null;
  const title = workspace ? (workspace.name || '工作区') : thread ? (thread.display_name || thread.id) : 'Quorum 联合会诊';
  const threadAgentIds = new Set([thread?.fromAgent, thread?.toAgent].filter(Boolean).map(String));
  const scopedMembers = workspace
    ? (workspace.agents || [])
    : thread
      ? (members || []).flatMap((agent) => [agent, ...(Array.isArray(agent.members) ? agent.members : [])]).filter((agent) => threadAgentIds.has(String(agent.id)))
      : (members || []);
  const busy = Boolean(thread?.state === 'busy') || scopedMembers.some((a) => a && (a.state === 'busy' || a.state === 'waiting'));

  const stickRef = useRef(true);
  const [atBottom, setAtBottom] = useState(true);

  useEffect(() => {
    if (previousDestinationRef.current === destinationKey) return;
    previousDestinationRef.current = destinationKey;
    setDraft('');
    setSending(false);
    setAwaitingReply(false);
    setThinkingSince(null);
    setThinkingElapsed(0);
    setThinkingStage('');
    setPlusOpen(false);
    setMentionQuery(null);
    setMentionIndex(0);
    replyBaselineRef.current = 0;
    stickRef.current = true;
    setAtBottom(true);
  }, [destinationKey]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    if (stickRef.current) el.scrollTop = el.scrollHeight;
  }, [messages]);

  function onScroll() {
    const el = scrollRef.current;
    if (!el) return;
    const gap = el.scrollHeight - el.scrollTop - el.clientHeight;
    stickRef.current = gap <= 96;
    setAtBottom(gap <= 96);
  }

  function scrollToBottom() {
    const el = scrollRef.current;
    if (!el) return;
    stickRef.current = true;
    setAtBottom(true);
    el.scrollTop = el.scrollHeight;
  }

  const mentionCandidates = useMemo(() => {
    if (mentionQuery === null) return [];
    const q = mentionQuery.toLowerCase();
    const quorumEntry = { id: 'quorum', display_name: 'Quorum', runtime: 'quorum', role: 'quorum' };
    const pool = [quorumEntry, ...(members || [])];
    return pool.filter((m) => {
      const name = String(m.display_name || m.id || '');
      return !q || name.toLowerCase().includes(q) || String(m.id || '').toLowerCase().includes(q);
    }).slice(0, 6);
  }, [mentionQuery, members]);

  function syncMention(value, caret) {
    const before = value.slice(0, caret);
    const match = before.match(/(?:^|\s)@([^\s@]*)$/);
    if (!match) { setMentionQuery(null); return; }
    setMentionQuery(match[1]);
    setMentionIndex(0);
  }

  function applyMention(member) {
    const el = inputRef.current;
    const caret = el ? el.selectionStart : draft.length;
    const before = draft.slice(0, caret);
    const after = draft.slice(caret);
    const replaced = before.replace(/@([^\s@]*)$/, '@' + (member.display_name || member.id) + ' ');
    const next = replaced + after;
    setDraft(next);
    setMentionQuery(null);
    requestAnimationFrame(() => {
      const input = inputRef.current;
      if (!input) return;
      input.focus();
      input.setSelectionRange(replaced.length, replaced.length);
    });
  }

  async function submit() {
    const text = draft.trim();
    if (!text || sending) return;
    const destination = destinationRef.current;
    const replyBaseline = (messages || []).filter((token) => token && token.type === 'bubble').length;
    setSending(true);
    const quorumEnabled = quorum?.snapshot?.hub?.quorum_enabled !== false;
    if (!workspace && !quorumEnabled) {
      onToast?.({body: '群主未启用：消息已记录，但不会自动生成回复。到 设置 → 模型 开启群主。', type: 'info', autoHideDuration: 6000, uniqueID: 'quorum-disabled'});
    }
    try {
      const ok = await send(text);
      if (destinationRef.current !== destination) return;
      if (ok) {
        setDraft('');
        if (!workspace && quorumEnabled) {
          replyBaselineRef.current = replyBaseline;
          setAwaitingReply(true);
        }
      }
    } finally {
      if (destinationRef.current === destination) {
        setSending(false);
        inputRef.current?.focus();
      }
    }
  }

  useEffect(() => {
    if (!awaitingReply) return undefined;
    const timer = setTimeout(() => setAwaitingReply(false), 120000);
    return () => clearTimeout(timer);
  }, [awaitingReply]);

  useEffect(() => {
    if (!awaitingReply) return;
    if ((messages || []).filter((token) => token && token.type === 'bubble').length > replyBaselineRef.current) setAwaitingReply(false);
  }, [messages, awaitingReply]);

  useEffect(() => {
    const active = busy || awaitingReply;
    if (active && thinkingSince === null) setThinkingSince(Date.now());
    if (!active && thinkingSince !== null) {
      setThinkingSince(null);
      setThinkingElapsed(0);
      setThinkingStage('');
    }
  }, [busy, awaitingReply, thinkingSince]);

  useEffect(() => {
    const off = window.shell?.onEvent?.((event) => {
      if (!event) return;
      if (event.kind === 'quorum.review_started') setThinkingStage(event.detail?.reason === 'mention' ? '响应 @Quorum 呼叫' : '读取群聊上下文');
      else if (event.kind === 'quorum.stage' && event.detail?.label) setThinkingStage(String(event.detail.label));
      else if (event.kind === 'quorum.review_finished' || event.kind === 'quorum.error') { setThinkingStage(''); setAwaitingReply(false); }
    });
    return () => off?.();
  }, []);

  useEffect(() => {
    if (thinkingSince === null) return undefined;
    setThinkingElapsed(Date.now() - thinkingSince);
    const clock = setInterval(() => setThinkingElapsed(Date.now() - thinkingSince), 1000);
    return () => clearInterval(clock);
  }, [thinkingSince]);

  function insertTemplate(kind) {
    const fence = String.fromCharCode(96).repeat(3);
    const map = {mention: '@', code: fence + '\n\n' + fence, checklist: '- [ ] '};
    const insert = map[kind] || '';
    setDraft((d) => d + insert);
    setPlusOpen(false);
    requestAnimationFrame(() => {
      const input = inputRef.current;
      if (!input) return;
      input.focus();
      const caret = input.value.length;
      input.setSelectionRange(caret, caret);
      if (kind === 'mention') syncMention(input.value, caret);
    });
  }

  const nodes = [];
  let speaker = null;
  let lastFrom = '';
  (messages || []).forEach((token, index) => {
    if (!token) return;
    if (token.type === 'day') {
      nodes.push(<Card variant="day-separator" key={'d' + index}>{token.text}</Card>);
      lastFrom = '';
      return;
    }
    if (token.type === 'speaker' || token.type === 'peer-label') {
      speaker = token;
      return;
    }
    if (token.type === 'peer') {
      nodes.push(<ClickableCard label={token.text} variant="peer-row" key={'p' + index}><Text type="inherit">›</Text><Text type="inherit">{token.text}</Text></ClickableCard>);
      return;
    }
    if (token.type === 'bubble-user') {
      const joined = lastFrom === 'user';
      lastFrom = 'user';
      nodes.push(
        <Card variant={joined ? 'msg-row-user-joined' : 'msg-row-user'} key={'m' + index}>
          <Card variant="msg-body-user"><Bubble type={token.type} text={token.text} joined={joined} /></Card>
        </Card>
      );
      return;
    }
    if (token.type === 'bubble') {
      const name = speaker?.name || 'Quorum';
      const joined = lastFrom === name;
      lastFrom = name;
      const brand = speaker?.vendor || speaker?.runtime || speaker?.color || 'generic';
      nodes.push(
        <Card variant={joined ? 'msg-row-joined' : 'msg-row'} key={'m' + index}>
          {joined ? <Card variant="msg-gutter" /> : (
            <Card variant="msg-avatar" aria-hidden="true"><BrandImage kind="message" src={brandSrc(brand)} alt="" /></Card>
          )}
          <Card variant="msg-body">
            <Text type="sr-only">{name || 'Agent'}：</Text>
            <Bubble type={token.type} text={token.text} />
            {token.threadId ? (
              <ClickableCard label="会诊详情" variant="bubble-source" onClick={() => void onOpenThread?.(token.threadId)} title="查看这条回复对应的会诊线程">› 会诊详情</ClickableCard>
            ) : null}
          </Card>
        </Card>
      );
      return;
    }
    if (token.type === 'approval') {
      nodes.push(<Approval key={'a' + index} token={token} onAnswer={(answer) => send(answer)} />);
    }
  });

  const headerContent = (
    <>
      <Card variant="quorum-mark"><BrandImage kind="mark" src={workspace ? './assets/quorum-logo-256.png' : './assets/quorum-logo-256.png'} alt="" /></Card>
      <Text type="head-title" color="row-primary">{title}</Text>
          {workspace ? <Text type="head-model" color="row-primary">· {workspace.defaultAgent === 'quorum' ? ((workspace.agents?.length || 0) + 1) + ' 个会话' : (workspace.agents?.length || 0) + ' 个 Agent'}</Text> : null}
      <Text type="head-chev">›</Text>
    </>
  );

  return (
    <Card variant="stage">
      <Card variant="glass-top">
        <Card variant="glass-top-mask" aria-hidden="true" />
        <Card variant="stage-head">
        {workspace ? (
          <Card variant="head-pill" title="工作区消息">{headerContent}</Card>
        ) : (
          <ClickableCard label={title} variant="head-pill" onClick={() => { onGroup?.(); onOpenSettings?.('model'); }} title={model ? '当前模型 ' + model + '，点击去设置' : '尚未选择模型，点击去设置'}>{headerContent}</ClickableCard>
        )}
        <Card variant="head-controls">
          {workspace ? (
            <Card variant="agent-btn-group">
            <ClickableCard label="查看 Agent" variant="agent-btn-logo" title="进入 Agent 视图" data-testid="view-agent-btn" onClick={() => { const agent = workspace.agents?.[0]; if (agent) onViewAgent?.(agent, workspace); }}>
              <Card variant="agent-btn-icon" aria-hidden="true"><BrandImage kind="member" src={brandSrc(workspace.agents?.[0]?.runtime || workspace.agents?.[0]?.id || 'generic')} alt="" /></Card>
            </ClickableCard>
            <Popover
              label="工作区 Agent"
              placement="below"
              alignment="end"
              width={300}
              padding={0}
              content={
                <Card variant="agent-menu" data-testid="agent-menu">
                  <Card variant="agent-menu-head">
                    <Text type="agent-menu-title">工作区 Agent</Text>
                    <Text type="agent-menu-sub">{workspace.agents?.length || 0} 个{workspace.defaultAgent === 'quorum' ? ' · Quorum 默认' : ''}</Text>
                  </Card>
                  {(workspace.agents || []).length ? workspace.agents.map((agent) => {
                    const resume = resumeByAgent[String(agent.id)] || null;
                    const disabled = !resume || resume.supported !== true;
                    const reason = !resume ? '正在检查原生会话…' : (resume.reason || '该 Agent 暂不支持原生会话接力');
                    return (
                      <Card key={agent.id} variant="agent-menu-item">
                        <ClickableCard
                          label={(agent.display_name || agent.id) + ' · 查看并吸附'}
                          variant="agent-menu-row"
                          data-testid="agent-menu-row"
                          onClick={() => onViewAgent?.(agent, workspace)}
                        >
                          <Card variant="agent-menu-avatar" aria-hidden="true"><BrandImage kind="member" src={brandSrc(agent.runtime || agent.id)} alt="" /></Card>
                          <Card variant="agent-menu-info">
                            <Text type="agent-menu-name" color="row-primary">{agent.display_name || agent.id}</Text>
                            <Text type="agent-menu-meta" color="secondary">{agent.runtime || agent.id}{agent.last_thread_title ? ' · ' + agent.last_thread_title : ''}</Text>
                          </Card>
                          {needsYouBadge(agent)
                            ? <Text type="agent-menu-state" color="warning">待你回复</Text>
                            : (() => { const [label, tone] = stateMeta(agent); return <Text type="agent-menu-state" color={tone === 'muted' ? 'disabled' : tone}>{label}</Text>; })()}
                        </ClickableCard>
                        <ClickableCard
                          label={(agent.display_name || agent.id) + ' · 在 Agent 中继续此会话'}
                          title={disabled ? reason : '在该 Agent 的原生会话里继续这条线程'}
                          variant="agent-menu-action"
                          data-testid="continue-in-agent-btn"
                          aria-disabled={disabled || undefined}
                          onClick={() => { if (disabled) { onToast?.({body: reason, type: 'info', uniqueID: 'resume-unsupported'}); return; } onContinueInAgent?.(agent, workspace); }}
                          onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); if (disabled) { onToast?.({body: reason, type: 'info', uniqueID: 'resume-unsupported'}); return; } onContinueInAgent?.(agent, workspace); } }}
                        >
                          <Text type="inherit">继续此会话</Text>
                        </ClickableCard>
                      </Card>
                    );
                  }) : <Card variant="agent-menu-empty"><Text type="agent-menu-sub" color="secondary">这个工作区没有已参与的 Agent</Text></Card>}
                </Card>
              }
            >
              <ClickableCard label="查看 Agent" variant="agent-btn-text" title="查看该工作区参与过的 Agent" data-testid="view-agent-menu-btn">
                <Text type="inherit">查看 Agent</Text>
                {(workspace.agents || []).length > 1 ? <Text type="inherit" aria-hidden="true">▾</Text> : null}
              </ClickableCard>
            </Popover>
            </Card>
          ) : null}
          {thread ? (
            <Card variant="thread-chip">
              <Card variant="thread-chip-dot" />
              <Text type="inherit">{thread.display_name || thread.id}</Text>
              <ClickableCard label="返回群聊频道" variant="thread-chip-close" onClick={onGroup} title="返回群聊频道">×</ClickableCard>
            </Card>
          ) : null}
          {thread && thread.state === 'busy' ? (
            <ClickableCard label="取消会诊" variant="ctl-danger" onClick={async () => {
              const id = thread.id;
              if (!id) return;
              try {
                await window.shell?.cancelThread?.(id);
                await onRefresh?.();
              } catch (err) {
                const notify = onToast || window.__quorumToast;
                notify?.({ body: '取消失败：' + String(err?.message || err), type: 'error', uniqueID: 'cancel-failed' });
              }
            }} title="中断这次会诊（杀掉运行中的实例）">■ 取消会诊</ClickableCard>
          ) : null}
          <ModelPickerPill model={model} onOpenSettings={onOpenSettings} onModelSaved={onModelSaved} />
          <Card variant="member-faces">
            {(members || []).slice(0, 3).map((m) => {
              const [label] = stateMeta(m);
              const tip = (m.display_name || m.id) + ' · ' + label;
              return <Card variant="member-face" key={m.id} title={tip} aria-label={tip}><BrandImage kind="member" src={brandSrc(m.runtime || m.id)} alt={m.display_name || m.id} /></Card>;
            })}
          </Card>
          {busy ? <ClickableCard label="急停" variant="ctl-danger" onClick={() => window.shell?.emergencyStop?.()}>■ 急停</ClickableCard> : null}
        </Card>
        </Card>
      </Card>

      {error ? (
        <Card variant="app-banner" role="alert">
          <Text type="inherit">{error}</Text>
          <ClickableCard label="重连" variant="app-banner-action" onClick={() => void window.shell?.refreshConnection?.()}>重连</ClickableCard>
        </Card>
      ) : null}

      <Card ref={scrollRef} variant="chat-scroll" id="chatScroll" onScroll={onScroll}>
        <Card variant="chat-column" role="log">
          {loading && nodes.length === 0 ? <Card variant="day-separator">正在加载…</Card> : null}
          {!loading && nodes.length === 0 ? <Card variant="day-separator">{workspace ? '这个工作区还没有专属消息。可以在这里发一条。' : '还没有消息。在下面输入内容，开始第一次会诊。'}</Card> : null}
          {nodes}
          {busy || awaitingReply ? (
            <Card variant="msg-row" key="thinking">
              <Card variant="msg-avatar" aria-hidden="true"><BrandImage kind="message" src={brandSrc(thread ? 'generic' : 'quorum')} alt="" /></Card>
              <Card variant="msg-body">
                <Card variant="thinking-line">
                  <Text type="supporting" color="secondary">{thread ? title : 'Quorum'} 正在思考</Text>
                  <Text type="supporting" color="secondary">·</Text>
                  <Text type="supporting" color="secondary" data-thinking-shimmer>{thinkingStage || (awaitingReply ? '等待群主接单' : '等待回复')}</Text>
                  <Text type="supporting" color="secondary">·</Text>
                  <Text type="supporting" color="secondary" data-thinking-timer>{formatElapsed(thinkingElapsed)}</Text>
                </Card>
              </Card>
            </Card>
          ) : null}
        </Card>
      </Card>
      {!atBottom ? (
        <ClickableCard label="回到最新" variant="scroll-bottom" id="scrollBottom" onClick={scrollToBottom}>↓ 回到最新</ClickableCard>
      ) : null}

          {workspace?.handedOffAgent ? (
            <Card variant="composer-handoff-hint" data-tone="info" role="status">
              <Text type="composer-hint" color="secondary">此会话已移交 {workspace.handedOffAgent} 的原生窗口；在这里继续会创建新的 Hub 线程。</Text>
            </Card>
          ) : null}
      <Card variant="composer-dock">
        <Card variant="composer-dock-bg" aria-hidden="true" />
        <Card variant="composer-shell">
          {plusOpen ? (
            <Card variant="plus-menu" role="menu" aria-label="附加到消息">
              <ClickableCard label="@ 提及 Agent" variant="plus-item" onClick={() => insertTemplate('mention')}>@ 提及 Agent</ClickableCard>
              <ClickableCard label="代码块模板" variant="plus-item" onClick={() => insertTemplate('code')}>代码块模板</ClickableCard>
              <ClickableCard label="任务清单模板" variant="plus-item" onClick={() => insertTemplate('checklist')}>任务清单模板</ClickableCard>
            </Card>
          ) : null}
          {mentionQuery !== null && mentionCandidates.length ? (
            <Card variant="mention-menu" role="listbox" aria-label="选择 Agent">
              {mentionCandidates.map((member, index) => (
                <ClickableCard
                  key={member.id}
                  label={(member.display_name || member.id) + ' · ' + member.id}
                  variant={index === mentionIndex ? 'mention-item-active' : 'mention-item'}
                  role="option"
                  aria-selected={index === mentionIndex}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => applyMention(member)}
                >
                  <Card variant="mention-avatar"><BrandImage kind="mention" src={brandSrc(member.runtime || member.id)} alt="" /></Card>
                  <Text type="mention-name">{member.display_name || member.id}</Text>
                  <Text type="mention-id">{member.id}</Text>
                </ClickableCard>
              ))}
            </Card>
          ) : null}
          <TextArea
            ref={inputRef}
            id="composerInput"
            label="发消息"
            isLabelHidden
            size="composer"
            rows={1}
            value={draft}
            onChange={(value, event) => { setDraft(value); syncMention(value, event?.target?.selectionStart ?? value.length); }}
            onClick={(event) => syncMention(event.currentTarget.value, event.currentTarget.selectionStart)}
            onBlur={() => setMentionQuery(null)}
            onKeyDown={(e) => {
              if (e.isComposing) return;
              if (mentionQuery !== null && mentionCandidates.length) {
                if (e.key === 'ArrowDown') { e.preventDefault(); setMentionIndex((i) => (i + 1) % mentionCandidates.length); return; }
                if (e.key === 'ArrowUp') { e.preventDefault(); setMentionIndex((i) => (i - 1 + mentionCandidates.length) % mentionCandidates.length); return; }
                if (e.key === 'Escape') { e.preventDefault(); setMentionQuery(null); return; }
                if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); applyMention(mentionCandidates[mentionIndex] || mentionCandidates[0]); return; }
              }
              if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void submit(); }
            }}
            placeholder="给 Quorum 发消息…（输入 @ 选择 Agent）"
          />
          <Card variant="composer-actions">
            <ClickableCard label="附加" variant={plusOpen ? 'composer-plus-active' : 'composer-plus'} onClick={() => setPlusOpen((v) => !v)} aria-expanded={plusOpen}>+</ClickableCard>
            <ClickableCard label="发送" variant="composer-send" hoverOpacity={0.9} isDisabled={sending} onClick={() => void submit()}>↑</ClickableCard>
          </Card>
        </Card>
      </Card>
    </Card>
  );
}
