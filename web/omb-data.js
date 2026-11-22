/* OMB 会诊页数据层：壳内走 window.shell 真实 Hub 数据，浏览器回落 mock。 */
(function () {
  'use strict';

  const MOCK_AGENTS = [
    { id:'quorum', display_name:'Quorum 会诊群', runtime:'quorum', role:'quorum', wake_mode:'consult', state:'working', open_threads:3, last_thread_title:'claude-consult 已回复' },
    { id:'claude', display_name:'Claude Code', runtime:'claude', role:'member', wake_mode:'consult', state:'working', open_threads:1, last_thread_title:'默认终端: Warp · 1 线程' },
    { id:'deepseek', display_name:'DeepSeek Harness', runtime:'dsh', role:'member', wake_mode:'consult', state:'waiting', open_threads:1, last_thread_title:'桌面应用 · 1 项待确认' },
    { id:'pi', display_name:'Pi Agent', runtime:'pi', role:'member', wake_mode:'consult', state:'done', open_threads:0, last_thread_title:'默认终端: Warp' },
    { id:'opencode', display_name:'OpenCode', runtime:'opencode', role:'member', wake_mode:'consult', state:'idle', open_threads:0, last_thread_title:'默认终端: Warp' },
    { id:'chatgpt', display_name:'ChatGPT', runtime:'human', role:'member', wake_mode:'manual', state:'idle', open_threads:0, last_thread_title:'网页版 AI' },
  ];

  const COLOR = { claude:'#d97757', deepseek:'#4d6bfe', dsh:'#4d6bfe', pi:'#38d591', opencode:'#a78bfa', chatgpt:'#10a37f', quorum:'#1084fe', generic:'#8e8e93' };
  const MARK = { claude:'C', deepseek:'D', dsh:'D', pi:'P', opencode:'O', chatgpt:'G', quorum:'✦', generic:'•' };
  const STATE = { busy:'working', working:'working', waiting:'waiting', failed:'failed', done:'done', idle:'idle' };

  function shell() { return (typeof window !== 'undefined' && window.shell) ? window.shell : null; }

  /** 归一化成 omb.js 期望的 AGENTS 形状（mock 形状即契约）。 */
  async function loadAgents() {
    const s = shell();
    if (!s || typeof s.statusSnapshot !== 'function') return [...MOCK_AGENTS];
    try {
      const snap = await s.statusSnapshot();
      if (!snap || !Array.isArray(snap.agents) || snap.agents.length === 0) return [...MOCK_AGENTS];
      const quorum = {
        id:'quorum', display_name:'Quorum 会诊群', runtime:'quorum', role:'quorum',
        wake_mode:'consult', state: snap.hub && snap.hub.quorum_running ? 'working' : 'idle',
        open_threads: (snap.hub && snap.hub.open_threads) || 0,
        last_thread_title: '联合会诊 · ' + ((snap.hub && snap.hub.open_threads) || 0) + ' 个进行中',
        snapshot: snap,
      };
      const agents = snap.agents.map((a) => ({
        id: a.id,
        display_name: a.display_name || a.id,
        runtime: a.runtime,
        role: a.role,
        wake_mode: a.wake_mode,
        state: STATE[a.state] || 'idle',
        open_threads: a.open_threads || 0,
        last_thread_title: a.last_thread_title || a.display_name || a.id,
        waiting_on_you: !!a.waiting_on_you,
        snapshot: a,
      }));
      const filtered = agents.filter((a) => a.id !== 'quorum' && a.role !== 'quorum');
      return [quorum, ...filtered];
    } catch (err) { console.error('[omb] loadAgents 失败:', err); return [...MOCK_AGENTS]; }
  }

  /** 把 Hub 线程+消息转成 omb.js 的消息流（day / speaker / bubble / bubble-user / peer / approval）。 */
  async function loadMessages() {
    const agents = await loadAgents();
    const nameOf = (id) => {
      const a = agents.find((x) => x.id === id);
      return (a && (a.display_name || a.name)) || id;
    };
    const s = shell();
    if (!s || typeof s.threads !== 'function' || typeof s.getThread !== 'function') return null;
    try {
      const threads = await s.threads();
      if (!Array.isArray(threads) || threads.length === 0) return null;
      const t = threads[0];
      if (!t || !t.id) return null;
      const detail = await s.getThread(t.id);
      const msgs = (detail && detail.messages) || [];
      const out = [{ type: 'day', text: 'Today ' + new Date().toLocaleTimeString([], { hour:'numeric', minute:'2-digit' }) }];
      for (const m of msgs) {
        const isUser = m.from === 'human' || m.from === 'claude-main' || m.from === 'dsh-main';
        if (isUser) {
          out.push({ type:'speaker', name:'你', color:'', meta:'', mark:'●' });
          out.push({ type:'bubble-user', text:String(m.text || '') });
        } else {
          const runtime = (agents.find((x) => x.id === m.from) || {}).runtime || m.from;
          const color = COLOR[runtime] ? runtime : 'generic';
          out.push({ type:'speaker', name:nameOf(m.from), color, meta:'· ' + (m.type === 'question' ? '发起会诊' : '回复'), mark: MARK[runtime] || '•' });
          out.push({ type:'bubble', text:String(m.text || '') });
        }
      }
      return out;
    } catch (err) { console.error('[omb] loadMessages 失败:', err); return null; }
  }

  async function send(text) {
    const s = shell();
    if (!s || typeof s.sendGroupMessage !== 'function') return false;
    try { await s.sendGroupMessage(text); return true; } catch (err) { console.error('[omb] 发送失败:', err); return false; }
  }

  function subscribe(cb) {
    const s = shell();
    if (!s || typeof s.onEvent !== 'function') return () => {};
    const off = s.onEvent(() => {
      try {
        const r = cb();
        if (r && typeof r.catch === 'function') r.catch((e) => console.error('[omb] 事件回调失败:', e));
      } catch (e) {
        console.error('[omb] 事件回调失败:', e);
      }
    });
    return typeof off === 'function' ? off : () => {};
  }

  window.__ombData = { loadAgents, loadMessages, send, subscribe, COLOR, MARK };
})();
