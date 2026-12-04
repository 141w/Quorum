import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {loadAgents, loadGroup, loadThread, loadThreads, sendGroup, replyThread, subscribe, shell} from './bridge';

export function useOmb() {
  const [agents, setAgents] = useState([]);
  const [threads, setThreads] = useState([]);
  const [messages, setMessages] = useState([]);
  const [view, setView] = useState({kind: 'group'});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const selectedRef = useRef(view);

  selectedRef.current = view;

  const refresh = useCallback(async () => {
    if (!window.__ombData) return;
    const [nextAgents, nextThreads] = await Promise.all([loadAgents(), loadThreads()]);
    setAgents(nextAgents);
    setThreads(nextThreads);
    if (selectedRef.current.kind === 'thread') {
      setMessages(await loadThread(selectedRef.current.id));
    } else {
      setMessages(await loadGroup());
    }
  }, []);

  useEffect(() => {
    let alive = true;
    refresh().finally(() => { if (alive) setLoading(false); });
    const off = subscribe(refresh);
    const timer = window.setInterval(refresh, 5000);
    return () => { alive = false; off(); window.clearInterval(timer); };
  }, [refresh]);

  const openGroup = useCallback(async () => {
    // 先同步选中态，避免 await 期间 send() 仍按旧线程路由。
    selectedRef.current = {kind: 'group'};
    setView({kind: 'group'});
    setMessages(await loadGroup());
  }, []);

  const openThread = useCallback(async (id) => {
    const next = {kind: 'thread', id};
    selectedRef.current = next;
    setView(next);
    setMessages(await loadThread(id));
  }, []);

  const send = useCallback(async (text) => {
    const value = String(text || '').trim();
    if (!value) return false;
    setError('');
    let ok = false;
    if (selectedRef.current.kind === 'thread') ok = await replyThread(selectedRef.current.id, value);
    else ok = await sendGroup(value);
    if (!ok) setError('发送失败，请检查 Hub 连接。');
    await refresh();
    return ok;
  }, [refresh]);

  const quorum = useMemo(() => agents.find((a) => a.id === 'quorum') || agents.find((a) => a.runtime === 'quorum'), [agents]);
  // 与旧 OMB 一致：本机探测但未注册的 Agent 只在设置页出现，不进主侧栏。
  const members = useMemo(
    () => agents.filter((a) => a.id !== 'quorum' && a.runtime !== 'quorum' && a.unregistered !== true && a.registered !== false),
    [agents],
  );

  return {agents, members, quorum, threads, messages, view, loading, error, setError, openGroup, openThread, send, refresh, shell};
}
