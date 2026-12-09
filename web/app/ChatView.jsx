import React, {useEffect, useMemo, useRef, useState} from 'react';
import {Heading} from '@astryxdesign/core/Heading';
import {VStack, HStack, StackItem} from '@astryxdesign/core/Layout';
import {Text} from '@astryxdesign/core/Text';
import {Button} from '@astryxdesign/core/Button';
import {IconButton} from '@astryxdesign/core/IconButton';
import {Card} from '@astryxdesign/core/Card';
import {TextInput} from '@astryxdesign/core/TextInput';
import {Avatar} from '@astryxdesign/core/Avatar';
import {brandSrc} from './bridge';

const Bubble = React.memo(function Bubble({type, text}) {
  const ref = useRef(null);
  useEffect(() => {
    if (!ref.current) return;
    const host = document.createElement('div');
    if (type === 'bubble' && window.OmbMarkdown) {
      window.OmbMarkdown.render(host, text);
    } else {
      host.textContent = String(text ?? '');
    }
    ref.current.replaceChildren(...Array.from(host.childNodes));
  }, [type, text]);
  return <Card padding={2} variant="default" elevation="low"><VStack ref={ref} gap={0} /></Card>;
}, (prev, next) => prev.type === next.type && prev.text === next.text);

function Approval({token, onAnswer}) {
  const [custom, setCustom] = useState('');
  return (
    <Card padding={2}>
      <VStack gap={2}>
        <Heading level={3}>{token.title}</Heading>
        <Text as="p">{token.desc}</Text>
        {(token.options || []).map((option, index) => (
          <Button key={option} label={String.fromCharCode(65 + index) + '. ' + option} variant="secondary" onClick={() => onAnswer(option)} />
        ))}
        <TextInput
          label="你自己的决定"
          value={custom}
          onChange={(v) => setCustom(v)}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.isComposing && !e.shiftKey) { const v = custom.trim(); if (v) onAnswer(v); } }}
        />
      </VStack>
    </Card>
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

  const nodes = [];
  let speaker = null;
  let lastFrom = '';
  (messages || []).forEach((token, index) => {
    if (!token) return;
    if (token.type === 'day') {
      nodes.push(<HStack key={'d' + index} hAlign="center"><Text type="supporting">{token.text}</Text></HStack>);
      lastFrom = '';
      return;
    }
    if (token.type === 'speaker' || token.type === 'peer-label') { speaker = token; return; }
    if (token.type === 'peer') {
      nodes.push(<Button key={'p' + index} label={'› ' + token.text} variant="ghost" size="sm" />);
      return;
    }
    if (token.type === 'bubble-user') {
      const joined = lastFrom === 'user';
      lastFrom = 'user';
      nodes.push(
        <HStack key={'m' + index} hAlign="end" width="100%">
          <VStack gap={0} maxWidth={640}><Bubble type={token.type} text={token.text} /></VStack>
        </HStack>
      );
      return;
    }
    if (token.type === 'bubble') {
      const name = speaker?.name || 'Quorum';
      const joined = lastFrom === name;
      lastFrom = name;
      const brand = speaker?.vendor || speaker?.runtime || speaker?.color || 'generic';
      nodes.push(
        <HStack key={'m' + index} gap={2} vAlign="start">
          {joined ? <StackItem size="fill" /> : <Avatar src={brandSrc(brand)} name={name} size={32} tooltip={name} />}
          <VStack gap={1} maxWidth={640}>
            <Text type="supporting">{name}</Text>
            <Bubble type={token.type} text={token.text} />
            {token.threadId ? (
              <Button label="› 会诊详情" variant="ghost" size="sm" onClick={() => void onOpenThread?.(token.threadId)} />
            ) : null}
          </VStack>
        </HStack>
      );
      return;
    }
    if (token.type === 'approval') {
      nodes.push(<Approval key={'a' + index} token={token} onAnswer={(answer) => send(answer)} />);
    }
  });

  return (
    <VStack gap={0} height="100%">
      <HStack gap={2} vAlign="center" paddingBlock={2} paddingInline={3}>
        <Button label={title} variant="ghost" onClick={() => { onGroup?.(); onOpenSettings?.('model'); }} tooltip={model ? '当前模型 ' + model : '尚未选择模型'} />
        {model ? <Text type="supporting">{model}</Text> : null}
        <StackItem size="fill" />
        {thread ? (
          <>
            <Text type="supporting">{thread.display_name || thread.id}</Text>
            <Button label="返回群聊" variant="ghost" size="sm" onClick={onGroup} />
          </>
        ) : null}
        {thread && thread.state === 'busy' ? (
          <Button label="取消会诊" variant="destructive" size="sm" onClick={async () => {
            const id = thread.id;
            if (!id) return;
            try {
              await window.shell?.cancelThread?.(id);
              await onRefresh?.();
            } catch (err) {
              const notify = onToast || window.__quorumToast;
              notify?.({ body: '取消失败：' + String(err?.message || err), type: 'error', uniqueID: 'cancel-failed' });
            }
          }} />
        ) : null}
        <Text type="supporting">{model || '模型未配置'}</Text>
        <HStack gap={1}>
          {(members || []).slice(0, 3).map((m) => (
            <Avatar key={m.id} src={brandSrc(m.runtime || m.id)} name={m.display_name || m.id} size={24} tooltip={m.display_name || m.id} />
          ))}
        </HStack>
        {busy ? <Button label="急停" variant="destructive" size="sm" onClick={() => window.shell?.emergencyStop?.()} /> : null}
      </HStack>

      {error ? (
        <HStack gap={2} vAlign="center" role="alert">
          <Text>{error}</Text>
          <Button label="重连" variant="secondary" size="sm" onClick={() => void window.shell?.refreshConnection?.()} />
        </HStack>
      ) : null}

      <VStack ref={scrollRef} id="chatScroll" data-testid="chat-scroll" gap={2} padding={3} height="100%" isScrollable onScroll={onScroll} role="log" width="100%">
        {loading && nodes.length === 0 ? <Text type="supporting">正在加载…</Text> : null}
        {!loading && nodes.length === 0 ? <Text type="supporting">还没有消息。在下面输入内容，开始第一次会诊。</Text> : null}
        {nodes}
      </VStack>
      {!atBottom ? (
        <Button label="↓ 回到最新" variant="secondary" size="sm" onClick={scrollToBottom} />
      ) : null}

      <VStack gap={2} padding={2}>
        {plusOpen ? (
          <HStack gap={2} role="menu" aria-label="附加到消息">
            <Button label="@ 提及 Agent" variant="ghost" size="sm" onClick={() => insertTemplate('mention')} />
            <Button label="代码块模板" variant="ghost" size="sm" onClick={() => insertTemplate('code')} />
            <Button label="任务清单模板" variant="ghost" size="sm" onClick={() => insertTemplate('checklist')} />
          </HStack>
        ) : null}
        {mentionQuery !== null && mentionCandidates.length ? (
          <VStack gap={1} role="listbox" aria-label="选择 Agent">
            {mentionCandidates.map((member, index) => (
              <Button
                key={member.id}
                label={(member.display_name || member.id) + ' · ' + member.id}
                variant={index === mentionIndex ? 'secondary' : 'ghost'}
                size="sm"
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => applyMention(member)}
              />
            ))}
          </VStack>
        ) : null}
        <HStack gap={2} vAlign="end">
          <StackItem size="fill"><TextInput
            id="composerInput"
            label="发消息"
            isLabelHidden
            value={draft}
            placeholder="Message Quorum…（输入 @ 选择 Agent）"
            onChange={(value, e) => { setDraft(value); syncMention(value, e?.target?.selectionStart ?? value.length); }}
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
          /></StackItem>
          <IconButton label="附加" variant="ghost" onClick={() => setPlusOpen((v) => !v)} icon={<Text>+</Text>} />
          <Button label="发送" variant="primary" isLoading={sending} onClick={() => void submit()} />
        </HStack>
      </VStack>
    </VStack>
  );
}
