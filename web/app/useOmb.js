import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {loadAgents, loadGroup, loadThread, loadThreads, sendGroup, replyThread, subscribe, shell} from './bridge';

export function useOmb() {
  const [agents, setAgents] = useState([]);
  const [threads, setThreads] = useState([]);
  const [messages, setMessages] = useState([]);
  const [view, setView] = useState({kind: 'group'});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [online, setOnline] = useState(true);
  const selectedRef = useRef(view);
  // 单调递增的请求序号：慢响应回来时若已不是最新一次，直接丢弃，
  // 否则切到群聊后一个迟到的 loadThread 会把消息列表覆盖回去。
  const seqRef = useRef(0);
  const hostsLoadedRef = useRef(false);

  selectedRef.current = view;

  /** 5 秒轮询走这条：只读快照，不碰 getHosts（那会引发主进程 AbortError 刷屏）。 */
  const poll = useCallback(async () => {
    if (!window.__ombData) return;
    const seq = ++seqRef.current;
    try {
      const [nextAgents, nextThreads] = await Promise.all([loadAgents(), loadThreads()]);
      if (seq !== seqRef.current) return;
      let unavailable = false;
      if (Array.isArray(nextAgents)) setAgents(nextAgents);
      else unavailable = true;
      if (Array.isArray(nextThreads)) setThreads(nextThreads);
      else unavailable = true;
      const next = selectedRef.current.kind === 'thread'
        ? await loadThread(selectedRef.current.id)
        : await loadGroup();
      if (seq !== seqRef.current) return;
      if (Array.isArray(next)) setMessages(next);
      else unavailable = true;
      setError(unavailable ? '刷新失败：部分数据暂不可用，正在显示上次结果' : '');
    } catch (err) {
      if (seq !== seqRef.current) return;
      setError('刷新失败：' + String((err && err.message) || err));
    }
  }, []);

  /** 完整刷新：切换视图、发送后、手动重连时调用。 */
  const refresh = useCallback(async () => {
    if (!window.__ombData) return;
    const seq = ++seqRef.current;
    try {
      const [nextAgents, nextThreads] = await Promise.all([loadAgents(), loadThreads()]);
      if (seq !== seqRef.current) return;
      let unavailable = false;
      if (Array.isArray(nextAgents)) setAgents(nextAgents);
      else unavailable = true;
      if (Array.isArray(nextThreads)) setThreads(nextThreads);
      else unavailable = true;
      const next = selectedRef.current.kind === 'thread'
        ? await loadThread(selectedRef.current.id)
        : await loadGroup();
      if (seq !== seqRef.current) return;
      if (Array.isArray(next)) setMessages(next);
      else unavailable = true;
      setError(unavailable ? '加载失败：部分数据暂不可用，正在显示上次结果' : '');
    } catch (err) {
      if (seq !== seqRef.current) return;
      setError('加载失败：' + String((err && err.message) || err));
    }
  }, []);

  useEffect(() => {
    let alive = true;
    refresh().finally(() => { if (alive) setLoading(false); });
    const off = subscribe(() => { void refresh(); });
    const timer = window.setInterval(() => { void poll(); }, 5000);
    // 订阅壳状态：断连时立刻出 Banner，而不是等下一次请求失败。
    // shell 是 getter（() => window.shell），必须先调用；直接 shell.onStatus 恒为 undefined。
    const sh = typeof shell === 'function' ? shell() : shell;
    const offStatus = sh && typeof sh.onStatus === 'function'
      ? sh.onStatus((st) => {
          // HubStatus 的字段是 online（不是 connected）：读错字段会让
          // 界面对真实连接状态永远显示「已断开」。
          const ok = Boolean(st && st.online);
          setOnline(ok);
          if (!ok) setError(st && st.error ? '与 Hub 的连接已断开：' + st.error : '与 Hub 的连接已断开，正在重试…');
        })
      : null;
    return () => {
      alive = false;
      off();
      window.clearInterval(timer);
      if (typeof offStatus === 'function') offStatus();
    };
  }, [refresh, poll]);

  const openGroup = useCallback(async () => {
    // 先同步选中态，避免 await 期间 send() 仍按旧线程路由。
    selectedRef.current = {kind: 'group'};
    setView({kind: 'group'});
    const seq = ++seqRef.current;
    try {
      const next = await loadGroup();
      if (seq === seqRef.current && Array.isArray(next)) setMessages(next);
      else if (seq === seqRef.current) setError('加载失败：群聊数据暂不可用，正在显示上次结果');
    } catch (err) {
      if (seq === seqRef.current) setError('加载失败：' + String((err && err.message) || err));
    }
  }, []);

  const openThread = useCallback(async (id) => {
    const next = {kind: 'thread', id};
    selectedRef.current = next;
    setView(next);
    const seq = ++seqRef.current;
    try {
      const msgs = await loadThread(id);
      if (seq === seqRef.current && Array.isArray(msgs)) setMessages(msgs);
      else if (seq === seqRef.current) setError('加载失败：线程数据暂不可用，正在显示上次结果');
    } catch (err) {
      if (seq === seqRef.current) setError('加载失败：' + String((err && err.message) || err));
    }
  }, []);

  const send = useCallback(async (text) => {
    const value = String(text || '').trim();
    if (!value) return false;
    setError('');
    let ok = false;
    try {
      if (selectedRef.current.kind === 'thread') ok = await replyThread(selectedRef.current.id, value);
      else ok = await sendGroup(value);
    } catch (err) {
      setError('发送失败：' + String((err && err.message) || err));
      return false;
    }
    if (!ok) setError('发送失败，请检查 Hub 连接。');
    await refresh();
    return ok;
  }, [refresh]);

  /** 「重连」按钮：重建连接后清掉错误并强制刷新。 */
  const reconnect = useCallback(async () => {
    setError('');
    try {
      const sh2 = typeof shell === 'function' ? shell() : shell;
      await sh2?.refreshConnection?.();
    } catch { /* 重连失败交给下一次轮询暴露 */ }
    await refresh();
  }, [refresh]);

  const clearError = useCallback(() => setError(''), []);

  const quorum = useMemo(() => agents.find((a) => a.id === 'quorum') || agents.find((a) => a.runtime === 'quorum'), [agents]);
  // 与旧 OMB 一致：本机探测但未注册的 Agent 只在设置页出现，不进主侧栏。
  const members = useMemo(
    () => agents.filter((a) => a.id !== 'quorum' && a.runtime !== 'quorum' && a.unregistered !== true && a.registered !== false),
    [agents],
  );

  return {
    agents, members, quorum, threads, messages, view, loading, error, online,
    refresh, poll, openGroup, openThread, send, reconnect, clearError,
    setError, setView, selectedRef, hostsLoadedRef, shell,
  };
}
