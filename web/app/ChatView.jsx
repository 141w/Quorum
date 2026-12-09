import React, {useEffect, useMemo, useRef, useState} from 'react';
import {Heading} from '@astryxdesign/core/Heading';
import {VStack, HStack, StackItem} from '@astryxdesign/core/Layout';
import {Text} from '@astryxdesign/core/Text';
import {brandSrc} from './bridge';

const Bubble = React.memo(function Bubble({type, text, joined}) {
  const ref = useRef(null);
  useEffect(() => {
    if (!ref.current) return;
    // 渲染到游离节点，再整体搬入 React 容器：保留链接/复制按钮的事件监听器，
    // 同时避免 Markdown 渲染器直接清空 React 管理的 DOM。
    const host = document.createElement('div');
    if (type === 'bubble' && window.OmbMarkdown) {
      window.OmbMarkdown.render(host, text);
    } else {
      host.textContent = String(text ?? '');
    }
    ref.current.replaceChildren(...Array.from(host.childNodes));
    // 只在内容真的变了才重建：原来依赖整个 token 对象，5 秒轮询换新引用
    // 就会把全部气泡 DOM 清空重建，选中文本被清掉、滚动位置被拉回底部。
  }, [type, text]);
  return <div ref={ref} className={'bubble ' + (type === 'bubble-user' ? 'user' : 'agent') + (joined ? ' joined' : '')} />;
}, (prev, next) => prev.type === next.type && prev.text === next.text && prev.joined === next.joined);

function Approval({token, onAnswer}) {
  return (
    <div className="approval-card">
      <Heading level={3}>{token.title}</Heading>
      <Text as="p">{token.desc}</Text>
      {(token.options || []).map((option, index) => (
        <button key={option} type="button" className="approval-opt" onClick={() => onAnswer(option)}>
          <Text className="approval-key">{String.fromCharCode(65 + index)}</Text>
          <Text>{option}</Text>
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

export default function ChatView({view, messages, quorum, members, threads, send, onRefresh, onGroup, onOpenThread, onOpenSettings, loading, error, model, onToast}) {
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [plusOpen, setPlusOpen] = useState(false);
  const [mentionQuery, setMentionQuery] = useState(null);
  const [mentionIndex, setMentionIndex] = useState(0);
  const scrollRef = useRef(null);
  const inputRef = useRef(null);
  const thread = view.kind === 'thread' ? threads.find((t) => t.id === view.id) : null;
  const title = thread ? (thread.display_name || thread.id) : 'Quorum 联合会诊';
  const subtitle = thread ? (thread.last_thread_title || '线程') : '联合会诊 · 0 个进行中';
  const busy = (members || []).some((a) => a.state === 'busy' || a.state === 'waiting');

  // 智能跟随：只有原本就贴着底部（≤96px）时才自动滚到底。
  // 原来无条件拉底，用户上滚看历史每 5 秒被拽回来一次。
  const stickRef = useRef(true);
  const [atBottom, setAtBottom] = useState(true);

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

  // @ 提及：在光标前找到未闭合的 @token，弹出 Agent 列表；选中后把 @名字 写回输入框。
  const mentionCandidates = useMemo(() => {
    if (mentionQuery === null) return [];
    const q = mentionQuery.toLowerCase();
    // 群主置顶：@Quorum 是最常用的一条，但 members 里不包含它（它在侧栏单独展示）。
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
    setSending(true);
    const ok = await send(text);
    if (ok) setDraft('');
    setSending(false);
    inputRef.current?.focus();
  }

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
      nodes.push(<button type="button" className="peer-row" key={'p' + index}><Text>›</Text><Text>{token.text}</Text></button>);
      return;
    }
    if (token.type === 'bubble-user') {
      const joined = lastFrom === 'user';
      lastFrom = 'user';
      nodes.push(
        <div className={'msg-row from-user' + (joined ? ' joined' : '')} key={'m' + index}>
          <div className="msg-body">
            <Bubble type={token.type} text={token.text} joined={joined} />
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
          {joined ? <Text className="msg-gutter" /> : (
            <Text className="msg-avatar" aria-hidden="true">
              <img src={brandSrc(brand)} alt="" />
            </Text>
          )}
          <div className="msg-body">
            {/* 头像对读屏是隐藏的，用 sr-only 补出发言者，否则分不清谁在说话。 */}
            <Text className="sr-only">{name || 'Agent'}：</Text>
            <Bubble type={token.type} text={token.text} joined={joined} />
            {token.threadId ? (
              <button
                type="button"
                className="bubble-source"
                onClick={() => void onOpenThread?.(token.threadId)}
                title="查看这条回复对应的会诊线程"
              >
                › 会诊详情
              </button>
            ) : null}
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
          {/* 顶部胶囊是活按钮：点了回群聊顶部并打开设置「模型」页，
              原来是个无动作的死按钮，用户点了没反应。 */}
          <button
            className="head-pill"
            type="button"
            onClick={() => { onGroup?.(); onOpenSettings?.('model'); }}
            title={model ? '当前模型 ' + model + '，点击去设置' : '尚未选择模型，点击去设置'}
          >
            <Text className="quorum-mark"><img src="./assets/quorum-logo-256.png" alt="" /></Text>
            <Text className="head-title">{title}</Text>
            {model ? <Text className="head-model">{model}</Text> : null}
            <Text className="head-chev">›</Text>
          </button>
          <div className="head-controls">
            {thread ? (
              <Text className="thread-chip">
                <Text className="thread-chip-dot" />
                <Text>{thread.display_name || thread.id}</Text>
                <button type="button" onClick={onGroup} title="返回群聊频道" aria-label="返回群聊频道">×</button>
              </Text>
            ) : null}
            {thread && thread.state === 'busy' ? (
              <button
                className="ctl-pill ctl-danger"
                type="button"
                onClick={async () => {
                  const id = thread.id;
                  if (!id) return;
                  try {
                    await window.shell?.cancelThread?.(id);
                    // 取消后必须重新拉线程列表，否则按钮会停在「可取消」状态。
                    await onRefresh?.();
                  } catch (err) {
                    console.error('[omb] 取消失败:', err);
                    // 只打 console 用户会以为按钮没反应；失败必须可见。
                    // uniqueID 去重：连点取消不会堆出一排一样的 toast。
                    const notify = onToast || window.__quorumToast;
                    notify?.({ body: '取消失败：' + String(err?.message || err), type: 'error', uniqueID: 'cancel-failed' });
                  }
                }}
                title="中断这次会诊（杀掉运行中的实例）"
              >
                ■ 取消会诊
              </button>
            ) : null}
            <Text className="ctl-pill">{model || '模型未配置'}</Text>
            <HStack className="member-faces" gap={0}>
              {(members || []).slice(0, 3).map((m) => (
                <Text className="member-face" key={m.id}><img src={brandSrc(m.runtime || m.id)} alt={m.display_name || m.id} /></Text>
              ))}
            </HStack>
            {busy ? <button className="ctl-pill ctl-danger" type="button" onClick={() => window.shell?.emergencyStop?.()}>■ 急停</button> : null}
          </div>
        </div>
      </div>

      {error ? (
        <div className="app-banner" data-tone="danger" role="alert">
          <Text className="app-banner-text">{error}</Text>
          <button className="app-banner-action" type="button" onClick={() => void window.shell?.refreshConnection?.()}>重连</button>
        </div>
      ) : null}

      <div className="chat-scroll" ref={scrollRef} id="chatScroll" onScroll={onScroll}>
        <div className="chat-column" role="log">
          {loading && nodes.length === 0 ? <div className="day-separator">正在加载…</div> : null}
          {!loading && nodes.length === 0 ? <div className="day-separator">还没有消息。在下面输入内容，开始第一次会诊。</div> : null}
          {nodes}
        </div>
      </div>
      {!atBottom ? (
        <button type="button" className="scroll-bottom" id="scrollBottom" onClick={scrollToBottom}>
          ↓ 回到最新
        </button>
      ) : null}

      <div className="composer-dock">
        <div className="composer-shell">
          {plusOpen ? (
            <div className="plus-menu" role="menu" aria-label="附加到消息">
              <button className="plus-item" type="button" onClick={() => insertTemplate('mention')}>@ 提及 Agent</button>
              <button className="plus-item" type="button" onClick={() => insertTemplate('code')}>代码块模板</button>
              <button className="plus-item" type="button" onClick={() => insertTemplate('checklist')}>任务清单模板</button>
            </div>
          ) : null}
          {mentionQuery !== null && mentionCandidates.length ? (
            <div className="mention-menu" role="listbox" aria-label="选择 Agent">
              {mentionCandidates.map((member, index) => (
                <button
                  key={member.id}
                  type="button"
                  role="option"
                  aria-selected={index === mentionIndex}
                  className={'mention-item' + (index === mentionIndex ? ' is-active' : '')}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => applyMention(member)}
                >
                  <Text className="mention-avatar"><img src={brandSrc(member.runtime || member.id)} alt="" /></Text>
                  <Text className="mention-name">{member.display_name || member.id}</Text>
                  <Text className="mention-id">{member.id}</Text>
                </button>
              ))}
            </div>
          ) : null}
          <textarea
            ref={inputRef}
            id="composerInput"
            className="composer-input"
            rows={1}
            value={draft}
            onChange={(e) => {
              setDraft(e.target.value);
              syncMention(e.target.value, e.target.selectionStart);
            }}
            onClick={(e) => syncMention(e.currentTarget.value, e.currentTarget.selectionStart)}
            onBlur={() => setMentionQuery(null)}
            onKeyDown={(e) => {
              if (e.isComposing) return;
              if (mentionQuery !== null && mentionCandidates.length) {
                if (e.key === 'ArrowDown') { e.preventDefault(); setMentionIndex((i) => (i + 1) % mentionCandidates.length); return; }
                if (e.key === 'ArrowUp') { e.preventDefault(); setMentionIndex((i) => (i - 1 + mentionCandidates.length) % mentionCandidates.length); return; }
                if (e.key === 'Escape') { e.preventDefault(); setMentionQuery(null); return; }
                if (e.key === 'Enter' || e.key === 'Tab') {
                  e.preventDefault();
                  applyMention(mentionCandidates[mentionIndex] || mentionCandidates[0]);
                  return;
                }
              }
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void submit();
              }
            }}
            placeholder="Message Quorum…（输入 @ 选择 Agent）"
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
