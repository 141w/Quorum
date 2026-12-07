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

export default function ChatView({view, messages, quorum, members, threads, send, onRefresh, onGroup, onOpenSettings, loading, error, model}) {
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [plusOpen, setPlusOpen] = useState(false);
  const scrollRef = useRef(null);
  const inputRef = useRef(null);
  const thread = view.kind === 'thread' ? threads.find((t) => t.id === view.id) : null;
  const title = thread ? (thread.display_name || thread.id) : 'Quorum 联合会诊';
  const subtitle = thread ? (thread.last_thread_title || '线程') : '联合会诊 · 0 个进行中';
  const busy = (members || []).some((a) => a.state === 'busy' || a.state === 'waiting');

  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages]);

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

  // 消息按「谁说的」成组：同一位发言人连续多条只显示一次头像与名字，
  // 自己的消息靠右且不带头像，避免每条都出现一行「你」。
  const nodes = [];
  let speaker = null;
  let lastFrom = '';
  (messages || []).forEach((token, index) => {
    if (!token) return;
    if (token.type === 'day') {
      nodes.push(<div className="day-separator" key={'d' + index}>{token.text}</div>);
      lastFrom = '';
      return;
    }
    if (token.type === 'speaker' || token.type === 'peer-label') {
      speaker = token;
      return;
    }
    if (token.type === 'peer') {
      nodes.push(<button type="button" className="peer-row" key={'p' + index}><span>›</span><span>{token.text}</span></button>);
      return;
    }
    if (token.type === 'bubble-user') {
      const joined = lastFrom === 'user';
      lastFrom = 'user';
      nodes.push(
        <div className={'msg-row from-user' + (joined ? ' joined' : '')} key={'m' + index}>
          <div className="msg-body">
            <Bubble token={{...token, joined}} />
          </div>
        </div>
      );
      return;
    }
    if (token.type === 'bubble') {
      const name = speaker?.name || 'Quorum';
      const joined = lastFrom === name;
      lastFrom = name;
      const brand = speaker?.vendor || speaker?.runtime || speaker?.color || 'generic';
      nodes.push(
        <div className={'msg-row from-agent' + (joined ? ' joined' : '')} key={'m' + index}>
          {joined ? <span className="msg-gutter" /> : (
            <span className="msg-avatar" aria-hidden="true">
              <img src={brandSrc(brand)} alt="" />
            </span>
          )}
          <div className="msg-body">
            {joined ? null : (
              <div className="msg-meta">
                <span className={'speaker-name ' + (speaker?.color || '')}>{name}</span>
                {speaker?.meta ? <span className="speaker-meta">{speaker.meta}</span> : null}
              </div>
            )}
            <Bubble token={{...token, joined}} />
          </div>
        </div>
      );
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
