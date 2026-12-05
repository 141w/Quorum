import React, {useEffect, useRef, useState} from 'react';
import {VStack, HStack, StackItem} from '@astryxdesign/core/Layout';
import {Text} from '@astryxdesign/core/Text';
import {brandSrc} from './bridge';

function Bubble({token}) {
  const ref = useRef(null);
  useEffect(() => {
    if (!ref.current) return;
    // 渲染到游离节点，再整体搬入 React 容器：保留链接/复制按钮的事件监听器，
    // 同时避免 Markdown 渲染器直接清空 React 管理的 DOM。
    const host = document.createElement('div');
    if (token.type === 'bubble' && window.OmbMarkdown) {
      window.OmbMarkdown.render(host, token.text);
    } else {
      host.textContent = String(token.text ?? '');
    }
    ref.current.replaceChildren(...Array.from(host.childNodes));
  }, [token]);
  return <div ref={ref} className={'bubble ' + (token.type === 'bubble-user' ? 'user' : 'agent') + (token.joined ? ' joined' : '')} />;
}

function Approval({token, onAnswer}) {
  return (
    <div className="approval-card">
      <h3>{token.title}</h3>
      <p>{token.desc}</p>
      {(token.options || []).map((option, index) => (
        <button key={option} type="button" className="approval-opt" onClick={() => onAnswer(option)}>
          <span className="approval-key">{String.fromCharCode(65 + index)}</span>
          <span>{option}</span>
        </button>
      ))}
      <input
        className="approval-input"
        placeholder="输入你自己的决定"
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.isComposing && !e.shiftKey) {
            const value = e.currentTarget.value.trim();
            if (value) onAnswer(value);
          }
        }}
      />
    </div>
  );
}

export default function ChatView({view, messages, quorum, members, threads, send, onRefresh, onGroup, onOpenThread, onOpenSettings, loading, error, model}) {
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [inspecting, setInspecting] = useState(false);
  const [plusOpen, setPlusOpen] = useState(false);
  const [threadMenuOpen, setThreadMenuOpen] = useState(false);
  const scrollRef = useRef(null);
  const inputRef = useRef(null);
  const threadMenuRef = useRef(null);
  const thread = view.kind === 'thread' ? threads.find((t) => t.id === view.id) : null;
  const title = thread ? (thread.display_name || thread.id) : 'Quorum 联合会诊';
  const subtitle = thread ? (thread.last_thread_title || '线程') : '联合会诊 · 0 个进行中';
  const busy = (members || []).some((a) => a.state === 'busy' || a.state === 'waiting');

  async function inspect() {
    if (inspecting) return;
    setInspecting(true);
    try { await window.shell?.quorumReview?.(); } catch { /* 巡检失败保持原状态 */ }
    finally { setInspecting(false); }
  }

  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages]);

  useEffect(() => {
    if (!threadMenuOpen) return undefined;
    const onPointerDown = (event) => {
      if (!threadMenuRef.current?.contains(event.target)) setThreadMenuOpen(false);
    };
    const onKeyDown = (event) => { if (event.key === 'Escape') setThreadMenuOpen(false); };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [threadMenuOpen]);

  async function submit() {
    const text = draft.trim();
    if (!text || sending) return;
    setSending(true);
    const ok = await send(text);
    if (ok) setDraft('');
    setSending(false);
    inputRef.current?.focus();
  }

  function insertTemplate(kind) {
    const fence = String.fromCharCode(96).repeat(3);
    const map = {mention: '@', code: fence + '\n\n' + fence, checklist: '- [ ] '};
    setDraft((d) => d + (map[kind] || ''));
    setPlusOpen(false);
    inputRef.current?.focus();
  }

  const nodes = [];
  (messages || []).forEach((token, index) => {
    if (!token) return;
    if (token.type === 'day') { nodes.push(<div className="day-separator" key={'d' + index}>{token.text}</div>); return; }
    if (token.type === 'speaker' || token.type === 'peer-label') {
      nodes.push(
        <div className="speaker" key={'s' + index}>
          <span className="speaker-avatar" aria-hidden="true">
            <img src={brandSrc(token.vendor || token.runtime || token.color || 'generic')} alt="" />
          </span>
          <span className={'speaker-name ' + (token.color || '')}>{token.name}</span>
          <span className="speaker-meta">{token.meta || ''}</span>
        </div>
      );
      return;
    }
    if (token.type === 'peer') {
      nodes.push(<button type="button" className="peer-row" key={'p' + index}><span>›</span><span>{token.text}</span></button>);
      return;
    }
    if (token.type === 'bubble' || token.type === 'bubble-user') {
      nodes.push(<Bubble key={'b' + index} token={token} />);
      return;
    }
    if (token.type === 'approval') {
      nodes.push(<Approval key={'a' + index} token={token} onAnswer={(answer) => send(answer)} />);
    }
  });

  return (
    <VStack className="stage" gap={0}>
      <div className="glass-top" data-glass-bar="top">
        <div className="stage-head">
          <button className="head-pill" type="button">
            <span className="quorum-mark"><img src="./assets/quorum-logo-256.png" alt="" /></span>
            <span className="head-title">{title}</span>
            <span className="head-chev">›</span>
          </button>
          <div className="head-controls">
            {thread ? (
              <span className="thread-chip">
                <span className="thread-chip-dot" />
                <span>{thread.display_name || thread.id}</span>
                <button type="button" onClick={onGroup} title="返回群聊频道" aria-label="返回群聊频道">×</button>
              </span>
            ) : null}
            <span className="ctl-pill">{model || '模型未配置'}</span>
            <HStack className="member-faces" gap={0}>
              {(members || []).slice(0, 3).map((m) => (
                <span className="member-face" key={m.id}><img src={brandSrc(m.runtime || m.id)} alt={m.display_name || m.id} /></span>
              ))}
            </HStack>
            <div className="thread-menu-wrap" ref={threadMenuRef}>
              <button
                className="ctl-pill"
                type="button"
                aria-haspopup="menu"
                aria-expanded={threadMenuOpen}
                onClick={() => setThreadMenuOpen((value) => !value)}>
                线程 <span className="chev">⌄</span>
              </button>
              {threadMenuOpen ? (
                <div className="thread-menu" role="menu" aria-label="线程">
                  <button type="button" role="menuitem" onClick={() => { setThreadMenuOpen(false); onGroup?.(); }}>Quorum 会诊群</button>
                  {(threads || []).map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      role="menuitem"
                      onClick={() => { setThreadMenuOpen(false); onOpenThread?.(t.id); }}>
                      {t.display_name || t.id}
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
            <button className="ctl-pill" type="button" disabled={inspecting} onClick={() => void inspect()}>{inspecting ? '巡检中…' : '巡检'}</button>
            {busy ? <button className="ctl-pill ctl-danger" type="button" onClick={() => window.shell?.emergencyStop?.()}>■ 急停</button> : null}
          </div>
        </div>
      </div>

      {error ? <div className="settings-status" style={{padding: '8px 24px'}}>{error}</div> : null}

      <div className="chat-scroll" ref={scrollRef} id="chatScroll">
        <div className="chat-column" role="log">
          {loading && nodes.length === 0 ? <div className="day-separator">正在加载…</div> : null}
          {!loading && nodes.length === 0 ? <div className="day-separator">还没有消息。在下面输入内容，开始第一次会诊。</div> : null}
          {nodes}
        </div>
      </div>

      <div className="composer-dock">
        <div className="composer-shell">
          {plusOpen ? (
            <div className="plus-menu" role="menu" aria-label="附加到消息">
              <button className="plus-item" type="button" onClick={() => insertTemplate('mention')}>@ 提及 Agent</button>
              <button className="plus-item" type="button" onClick={() => insertTemplate('code')}>代码块模板</button>
              <button className="plus-item" type="button" onClick={() => insertTemplate('checklist')}>任务清单模板</button>
            </div>
          ) : null}
          <textarea
            ref={inputRef}
            id="composerInput"
            className="composer-input"
            rows={1}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.isComposing && !e.shiftKey) {
                e.preventDefault();
                void submit();
              }
            }}
            placeholder="Message Quorum…（支持 @Agent）"
            aria-label="发消息"
          />
          <div className="composer-actions">
            <button className="composer-plus" type="button" title="附加" aria-label="附加" aria-expanded={plusOpen} onClick={() => setPlusOpen((v) => !v)}>+</button>
            <button className="composer-send" type="button" title="发送" aria-label="发送" onClick={() => void submit()} disabled={sending}>↑</button>
          </div>
        </div>
      </div>
    </VStack>
  );
}
