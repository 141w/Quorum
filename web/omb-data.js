/* OMB 会诊页数据层：壳内走 window.shell 真实 Hub 数据，浏览器回落 mock。 */
(function () {
  'use strict';

  const MOCK_AGENTS = [
    { id:'quorum', display_name:'Quorum 会诊群', runtime:'quorum', role:'quorum', wake_mode:'consult', state:'busy', open_threads:3, last_thread_title:'claude-consult 已回复' },
    { id:'claude', display_name:'Claude Code', runtime:'claude', role:'member', wake_mode:'consult', state:'busy', open_threads:1, last_thread_title:'默认终端: Warp · 1 线程' },
    { id:'deepseek', display_name:'DeepSeek Harness', runtime:'dsh', role:'member', wake_mode:'consult', state:'waiting', open_threads:1, last_thread_title:'桌面应用 · 1 项待确认' },
    { id:'pi', display_name:'Pi Agent', runtime:'pi', role:'member', wake_mode:'consult', state:'done', open_threads:0, last_thread_title:'默认终端: Warp' },
    { id:'opencode', display_name:'OpenCode', runtime:'opencode', role:'member', wake_mode:'consult', state:'idle', open_threads:0, last_thread_title:'默认终端: Warp' },
    { id:'chatgpt', display_name:'ChatGPT', runtime:'human', role:'member', wake_mode:'manual', state:'idle', open_threads:0, last_thread_title:'网页版 AI' },
  ];

  const COLOR = { claude:'#d97757', deepseek:'#4d6bfe', dsh:'#4d6bfe', pi:'#38d591', opencode:'#a78bfa', chatgpt:'#10a37f', quorum:'#1084fe', generic:'#8e8e93' };
  const MARK = { claude:'C', deepseek:'D', dsh:'D', pi:'P', opencode:'O', chatgpt:'G', quorum:'✦', generic:'•' };
  // 唯一权威枚举 = StatusAgent.state 的五个值；旧的 working 别名已废弃。
  const STATE = { busy:'busy', waiting:'waiting', failed:'failed', done:'done', idle:'idle' };

  function shell() { return (typeof window !== 'undefined' && window.shell) ? window.shell : null; }

  const GROUPS = {
    claude: { name:'Claude Code', aliases:['claude'] },
    deepseek: { name:'DeepSeek', aliases:['dsh', 'deepseek'] },
    opencode: { name:'OpenCode', aliases:['opencode'] },
    pi: { name:'Pi Agent', aliases:['pi'] },
    codex: { name:'Codex', aliases:['codex'] },
    chatgpt: { name:'ChatGPT', aliases:['chatgpt'] },
    gemini: { name:'Gemini CLI', aliases:['gemini'] },
    qwen: { name:'Qwen Code', aliases:['qwen'] },
    crush: { name:'Crush', aliases:['crush'] },
  };
  const STATE_RANK = { idle:1, done:2, waiting:3, failed:4, busy:5 };
  const PLUGIN_ICONS = {};
  /** 插件元数据：壳内由 shell.plugins() 提供；浏览器回落空表。 */
  let PLUGIN_META = [];
  let pluginReady = null;
  // statusSnapshot 的 AgentStatus 没有 cwd；用 15s TTL 缓存 Hub snapshot 的 cwd 映射，避免每 5s 轮询重复拉 5 连快照。
  let cwdByIdCache = new Map();
  let cwdCacheAt = 0;
  const CWD_CACHE_TTL_MS = 15000;
  const PLUGIN_TERMINAL = new Set();

  function loadPluginMeta() {
    if (pluginReady) return pluginReady;
    const s = shell();
    if (!s || typeof s.plugins !== 'function') {
      pluginReady = Promise.resolve([]);
      return pluginReady;
    }
    pluginReady = s.plugins().then((list) => {
      PLUGIN_META = Array.isArray(list) ? list : [];
      // 分组、颜色、标记按插件声明补齐；内置默认仍优先，避免插件覆盖已知厂商。
      for (const plugin of PLUGIN_META) {
        const key = String(plugin.runtime || plugin.id || '').toLowerCase();
        if (!key) continue;
        if (!GROUPS[key]) {
          GROUPS[key] = { name: plugin.ui && plugin.ui.displayName ? plugin.ui.displayName : plugin.id, aliases: [] };
        }
        for (const alias of (plugin.ui && plugin.ui.aliases) || []) {
          const a = String(alias || '').toLowerCase();
          if (a && !GROUPS[key].aliases.includes(a)) GROUPS[key].aliases.push(a);
        }
        if (plugin.ui && plugin.ui.color && !COLOR[key]) COLOR[key] = plugin.ui.color;
        if (plugin.ui && plugin.ui.mark && !MARK[key]) MARK[key] = plugin.ui.mark;
        if (plugin.ui && (plugin.ui.iconDataUrl || plugin.ui.iconDarkDataUrl)) {
          PLUGIN_ICONS[key] = plugin.ui;
          window.__quorumPluginIcons = window.__quorumPluginIcons || {};
          window.__quorumPluginIcons[key] = plugin.ui;
        }
        if (plugin.terminal) PLUGIN_TERMINAL.add(key);
      }
      return PLUGIN_META;
    }).catch(() => {
      PLUGIN_META = [];
      pluginReady = null;
      return [];
    });
    return pluginReady;
  }

  // 第二个 IIFE 的原生路由也要读同一份插件元数据，显式桥接。
  window.__quorumPluginMeta = {
    load: loadPluginMeta,
    current: () => PLUGIN_META,
    terminal: () => PLUGIN_TERMINAL,
    reload: () => {
      pluginReady = null;
      PLUGIN_META = [];
      PLUGIN_TERMINAL.clear();
      return loadPluginMeta();
    },
  };

  function pluginIcon(runtime) {
    const key = String(runtime || '').toLowerCase();
    const ui = PLUGIN_ICONS[key];
    if (!ui) return null;
    const dark = typeof document !== 'undefined' && document.documentElement.dataset.skin === 'midnight';
    return (dark && ui.iconDarkDataUrl) || ui.iconDataUrl || null;
  }


  function groupKey(agent) {
    const id = String(agent.id || '').toLowerCase();
    const runtime = String(agent.runtime || '').toLowerCase();
    for (const [key, group] of Object.entries(GROUPS)) {
      if (group.aliases.some((alias) => runtime === alias || id === alias || id.startsWith(alias + '-'))) return key;
    }
    return runtime || id.split('-')[0];
  }

  function rosterMember(agent) {
    return {
      id: agent.id,
      display_name: agent.display_name || agent.id,
      runtime: agent.runtime,
      role: agent.role,
      wake_mode: agent.wake_mode,
      state: STATE[agent.state] || 'idle',
      state_since: agent.state_since || null,
      last_event_age_s: agent.last_event_age_s == null ? null : Number(agent.last_event_age_s),
      open_threads: Number(agent.open_threads) || 0,
      last_thread_title: agent.last_thread_title || agent.display_name || agent.id,
      waiting_on_you: !!agent.waiting_on_you,
      cwd: agent.cwd || '',
      snapshot: agent,
    };
  }

  function aggregateMembers(key, members) {
    const primary = members.find((a) => /(^|-)main$/.test(a.id)) || members[0];
    const state = members.reduce((best, a) => (STATE_RANK[a.state] || 1) > (STATE_RANK[best] || 1) ? a.state : best, 'idle');
    const openThreads = members.reduce((sum, a) => sum + (Number(a.open_threads) || 0), 0);
    const ranked = [...members].sort((a, b) => (STATE_RANK[b.state] || 1) - (STATE_RANK[a.state] || 1));
    const latest = ranked.find((a) => a.last_thread_title) || primary;
    let summary = String(latest.last_thread_title || latest.display_name || latest.id || key);
    if (openThreads > 0 && !/线程|thread/i.test(summary)) summary += ' · ' + openThreads + ' 线程';
    return {
      ...primary,
      display_name: (GROUPS[key] && GROUPS[key].name) || primary.display_name,
      runtime: key,
      state,
      open_threads: openThreads,
      last_thread_title: summary,
      waiting_on_you: members.some((a) => a.waiting_on_you),
      members: members.map((a) => a.snapshot),
    };
  }

  async function shellCall(s, name, options) {
    if (!s || typeof s[name] !== 'function') return null;
    try { return await s[name](); } catch (err) {
      // 可选探测（hosts/terminals）失败时静默降级：老版本 Hub 可能没有该路由，
      // 刷一屏错误对用户没有任何可行动信息。必需数据（statusSnapshot）仍报错。
      if (!options || !options.optional) console.error('[omb] ' + name + ' 失败:', err);
      return null;
    }
  }

  /** 归一化成 omb.js 期望的 AGENTS 形状（mock 形状即契约）。 */
  async function loadAgents() {
    await loadPluginMeta();
    const s = shell();
    // 有 shell 就说明是真实环境：断连时返回 null，让渲染层保留上次数据；
    // 合法空列表仍返回 []，回落假 Agent 会让用户以为本机真的装了 6 个。
    if (!s) return [];
    const needCwd = Date.now() - cwdCacheAt > CWD_CACHE_TTL_MS;
    const [snap, hosts, hubSnap] = await Promise.all([
      shellCall(s, 'statusSnapshot'),
      shellCall(s, 'getHosts', { optional: true }),
      // statusSnapshot 的 AgentStatus 没有 cwd；工作区视图需要它，从 Hub snapshot 合并（15s TTL）。
      needCwd ? shellCall(s, 'snapshot', { optional: true }) : Promise.resolve(null),
    ]);
    if (!snap) return null;
    if (needCwd) {
      if (hubSnap) {
        cwdCacheAt = Date.now();
        if (hubSnap.hub?.online !== false && Array.isArray(hubSnap.agents)) {
          const next = new Map();
          for (const a of hubSnap.agents) { if (a && a.id && a.cwd) next.set(String(a.id), String(a.cwd)); }
          cwdByIdCache = next; // 在线空列表也要清空旧缓存
        }
      }
      // hubSnap === null（IPC 失败）时不推进 TTL，下一轮立刻重试
    }
    const cwdById = cwdByIdCache;
    const rawAgents = (snap && Array.isArray(snap.agents) ? snap.agents : [])
      .map((a) => (a && a.id && cwdById.has(String(a.id)) ? {...a, cwd: cwdById.get(String(a.id))} : a));
    const probes = hosts && Array.isArray(hosts.agents) ? hosts.agents.filter((p) => p && p.installed === true && p.id) : [];
    if (rawAgents.length === 0 && probes.length === 0) return [];

    const openThreads = Number(snap && snap.hub && snap.hub.open_threads) || 0;
    const quorum = {
      id:'quorum', display_name:'Quorum 会诊群', runtime:'quorum', role:'quorum',
      wake_mode:'consult', state: snap && snap.hub && snap.hub.quorum_running ? 'busy' : 'idle',
      open_threads: openThreads,
      last_thread_title: '联合会诊 · ' + openThreads + ' 个进行中',
      snapshot: snap,
    };
    const grouped = new Map();
    for (const raw of rawAgents) {
      if (!raw || !raw.id || raw.id === 'human' || raw.role === 'human' || raw.id === 'quorum' || raw.role === 'quorum') continue;
      const key = groupKey(raw);
      if (!grouped.has(key)) grouped.set(key, []);
      grouped.get(key).push(rosterMember(raw));
    }

    const terminal = hosts && Array.isArray(hosts.terminals)
      ? hosts.terminals.find((t) => t && t.id === hosts.defaultTerminal)
      : null;
    const terminalName = (terminal && terminal.name) || (hosts && hosts.defaultTerminal) || '默认终端';
    for (const probe of probes) {
      const key = groupKey(probe);
      if (grouped.has(key)) continue;
      const agent = {
        id: probe.id,
        display_name: (GROUPS[key] && GROUPS[key].name) || probe.id,
        runtime: key,
        role: 'member',
        wake_mode: 'consult',
        state: 'idle',
        open_threads: 0,
        last_thread_title: '默认终端: ' + terminalName + ' · 未注册',
        waiting_on_you: false,
        command: probe.command,
        version: probe.version,
        installed: true,
        unregistered: true,
        host_spec: probe,
        members: [probe],
      };
      grouped.set(key, [agent]);
    }
    return [quorum, ...Array.from(grouped, ([key, members]) => aggregateMembers(key, members))];
  }

  /**
   * 按消息自己的 createdAt 生成日期分隔条。
   * 原来硬编码 'Today ' + 当前时间：跨天、跨时区、历史消息全都会显示成今天，
   * 而且英文标签与中文界面不一致。这里按本地日历日分组，时区交给浏览器。
   */
  function dayLabel(iso) {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    const now = new Date();
    const sameDay = (a, b) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
    if (sameDay(d, now)) return '今天';
    const yesterday = new Date(now);
    yesterday.setDate(now.getDate() - 1);
    if (sameDay(d, yesterday)) return '昨天';
    const opts = d.getFullYear() === now.getFullYear()
      ? { month: 'long', day: 'numeric' }
      : { year: 'numeric', month: 'long', day: 'numeric' };
    return d.toLocaleDateString('zh-CN', opts);
  }

  /** 把 Hub 线程+消息转成 omb.js 的消息流（day / speaker / bubble / bubble-user / peer / approval）。 */
  async function loadMessages() {
    const agents = await loadAgents();
    const nameOf = (id) => {
      const a = agents.find((x) => x.id === id);
      return (a && (a.display_name || a.name)) || id;
    };
    const s = shell();
    // 壳内：真实群聊频道在 snapshot().group_messages（Go 状态服务直出），
    // 不再用 threads()[0] —— 线程为空时会渲染假数据，真实发送的消息刷新即丢。
    // 注意：用 shell.snapshot()（HubClient，camelCase groupMessages），
    // 不是 statusSnapshot()（Go 状态服务，snake_case group_messages）——两者不同源。
    if (s && typeof s.snapshot === 'function') {
      try {
        const snap = await s.snapshot();
        const gm = (snap && snap.groupMessages) || [];
        const out = [];
        const seenMessageIds = new Set();
        let lastDay = '';
        for (const m of gm) {
          const text = String(m.text || '');
          if (m.id !== undefined && m.id !== null && m.id !== '') {
            const messageId = String(m.id);
            if (seenMessageIds.has(messageId)) continue;
            seenMessageIds.add(messageId);
          }
          const label = dayLabel(m.createdAt);
          if (label && label !== lastDay) { out.push({ type: 'day', text: label }); lastDay = label; }
          // 只有 human 是本机用户；claude-main / dsh-main 是 Agent，靠右显示会把对话看反。
          const isUser = m.from === 'human';
          if (isUser) {
            out.push({ type: 'speaker', name: '你', color: '', meta: '', mark: '●' });
            out.push({ type: 'bubble-user', text });
          } else {
            const runtime = (agents.find((x) => x.id === m.from) || {}).runtime || m.from;
            const color = COLOR[runtime] ? runtime : 'generic';
            out.push({ type: 'speaker', name: nameOf(m.from), color, meta: '', mark: MARK[runtime] || '•' });
            out.push({ type: 'bubble', text, ...(m.threadId ? { threadId: m.threadId } : {}) });
          }
        }
        return out;
      } catch (err) {
        console.error('[omb] loadMessages(statusSnapshot) 失败:', err);
        return null;
      }
    }
    // 纯浏览器预览（无 window.shell）：允许回落 MOCK
    if (!s || typeof s.threads !== 'function' || typeof s.getThread !== 'function') return null;
    try {
      const threads = await s.threads();
      if (!Array.isArray(threads) || threads.length === 0) return null;
      const t = threads[0];
      if (!t || !t.id) return null;
      const detail = await s.getThread(t.id);
      const msgs = (detail && detail.messages) || [];
      const out = [];
      let lastDay = '';
      for (const m of msgs) {
        const label = dayLabel(m.createdAt);
        if (label && label !== lastDay) { out.push({ type: 'day', text: label }); lastDay = label; }
        // 只有 human 是本机用户；claude-main / dsh-main 是 Agent，靠右显示会把对话看反。
        const isUser = m.from === 'human';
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

  window.__ombData = { loadAgents, loadMessages, send, subscribe, COLOR, MARK, dayLabel };
})();

/* ---- 侧栏联动：线程列表 + 原生视图路由（NEXT_PLAN Phase 3） ---- */
(function () {
  const d = window.__ombData;
  if (!d) return;

  /** 厂商元数据（webUrl 等）：vendor-data.js 在壳与浏览器都加载。 */
  function vendorMeta(id) {
    const defs = (window.__quorumDefaults && window.__quorumDefaults.VENDOR_AGENTS) || [];
    return defs.find((a) => a.id === id) || null;
  }

  function pluginMetaFor(agent) {
    const id = String((agent && agent.id) || '');
    const runtime = String((agent && agent.runtime) || '').toLowerCase();
    return (window.__quorumPluginMeta?.current?.() || []).find((p) => p && (p.id === id || String(p.runtime || '').toLowerCase() === runtime)) || null;
  }

  /** 最近会诊线程 → 侧栏行形状。 */
  /** 工作区（目录 + 参与 Agent）：Orca worktree 卡片层在 Quorum 的等价物。 */
  async function loadWorkspaces() {
    const s = window.shell;
    if (!s || typeof s.workspaces !== 'function') return [];
    try {
      const list = await s.workspaces();
      return Array.isArray(list) ? list : [];
    } catch (err) { console.error('[omb] loadWorkspaces 失败:', err); return []; }
  }

  async function loadThreads() {
    const s = window.shell;
    if (!s) return [];
    if (typeof s.threads !== 'function') return null;
    try {
      const list = await s.threads();
      if (!Array.isArray(list)) return null;
      const THREAD_STATE = { completed: 'done', failed: 'failed', canceled: 'failed' };
      return list.slice(0, 12).map((t) => ({
        id: t.id,
        kind: 'thread',
        display_name: t.title || t.id,
        title: t.title || t.id,
        fromAgent: t.fromAgent || '',
        toAgent: t.toAgent || '',
        last_thread_title: (t.fromAgent || '?') + ' → ' + (t.toAgent || '?'),
        state: THREAD_STATE[t.status] || 'busy',
        time: t.status,
        open_threads: 1,
      }));
    } catch (err) { console.error('[omb] loadThreads 失败:', err); return null; }
  }

  /** Hub 的 pendingQuestionJson → { question, options }；无/非法返回 null。 */
  function parsePendingQuestion(thread) {
    if (!thread) return null;
    const raw = thread.pendingQuestionJson || thread.pending_question_json;
    if (!raw || typeof raw !== 'string') return null;
    try {
      const parsed = JSON.parse(raw);
      const question = typeof parsed.question === 'string' ? parsed.question : '';
      const options = Array.isArray(parsed.options) ? parsed.options.filter((o) => typeof o === 'string' && o) : [];
      if (!question || options.length === 0) return null;
      return { question: question, options: options };
    } catch { return null; }
  }

  /** 读取指定线程的消息流（omb.js 的 renderMessages 形状）。 */
  async function loadThreadMessages(threadId) {
    const s = window.shell;
    if (!s || typeof s.getThread !== 'function') return null;
    try {
      const detail = await s.getThread(threadId);
      const msgs = (detail && detail.messages) || [];
      if (!msgs.length) return [];
      const agents = await d.loadAgents();
      const agentMap = new Map(agents.map((a) => [a.id, a]));
      const nameOf = (id) => { const a = agentMap.get(id); return (a && (a.display_name || a.name)) || id; };
      const runtimeOf = (id) => (agentMap.get(id) || {}).runtime || id;
      const out = [];
      let lastDay = '';
      // 线程上有未回答的反向提问时，渲染成可提交的审批卡（Hub 的 pendingQuestionJson）
      const thread = detail && detail.thread;
      const pending = parsePendingQuestion(thread);
      for (const m of msgs) {
        const label = d.dayLabel(m.createdAt);
        if (label && label !== lastDay) { out.push({ type: 'day', text: label }); lastDay = label; }
        const isUser = m.from === 'human';
        if (isUser) {
          out.push({ type: 'speaker', name: '你', color: '', meta: '', mark: '\u25cf' });
          out.push({ type: 'bubble-user', text: String(m.text || '') });
        } else {
          const runtime = runtimeOf(m.from);
          const color = d.COLOR[runtime] ? runtime : 'generic';
          out.push({ type: 'speaker', name: nameOf(m.from), color, meta: '\u00b7 ' + (m.type === 'question' ? '发起会诊' : '回复'), mark: d.MARK[runtime] || '\u2022' });
          out.push({ type: 'bubble', text: String(m.text || '') });
        }
      }
      if (pending) {
        out.push({ type: 'approval', threadId: threadId, title: pending.question, desc: '子任务反向提问 · 选一项或输入你自己的决定', options: pending.options });
      }
      return out;
    } catch (err) { console.error('[omb] loadThreadMessages 失败:', err); return null; }
  }

  /**
   * 原生视图路由（优先级从高到低）：
   * - 桌面应用（desktopApps 有登记）→ 桌面贴合面板
   * - CLI 类 runtime（claude / opencode / codex / gemini / qwen / crush / dsh / pi）→ 默认终端原生窗口
   * - 有 webUrl → 网页面板（WebContentsView）
   * - 其余（human 等无原生 UI）→ 页内详情卡（如实降级）
   */
  /** CLI 类 runtime：走本机默认终端（Warp 等）原生窗口，不用内置 xterm。 */
  const CLI_RUNTIMES = ['claude', 'opencode', 'codex', 'gemini', 'qwen', 'crush', 'dsh', 'pi'];

  /**
   * 默认终端 id：优先 shell.defaultTerminal（hosts.defaultTerminal），
   * 其次本机第一个已安装终端，都拿不到返回 null（由调用方降级到详情卡）。
   */
  async function defaultTerminalId() {
    // 注意：本 IIFE 里 shell 是 window.shell 对象，不是第一个 IIFE 的 shell() 取值函数
    const s = window.shell;
    if (s && typeof s.getHosts === 'function') {
      try {
        const hosts = await s.getHosts();
        const id = hosts && hosts.defaultTerminal;
        if (typeof id === 'string' && id) return id;
      } catch { /* 探测不可用：落到已安装终端 */ }
    }
    if (s && typeof s.listTerminals === 'function') {
      try {
        const list = await s.listTerminals();
        const hit = (list || []).find((t) => t && t.installed);
        if (hit) return hit.id;
      } catch { /* 探测不可用：返回 null 让调用方降级 */ }
    }
    return null;
  }

  async function openAgentNative(agent) {
    const s = window.shell;
    await window.__quorumPluginMeta?.load?.();
    const plugin = pluginMetaFor(agent);
    const meta = vendorMeta(agent.id) || {};
    const webUrl = (plugin && plugin.web && plugin.web.url) || meta.webUrl || agent.webUrl || '';
    const runtimeKey = String(agent.runtime || '').toLowerCase();
    if (!s) return { mode: 'detail', reason: 'browser' };
    const isCli = CLI_RUNTIMES.indexOf(runtimeKey) !== -1 || Boolean(window.__quorumPluginMeta?.terminal?.().has(runtimeKey));
    // 桌面应用优先：同一个 Agent 两者都配了时，桌面贴合比终端更贴合语义
    // （shell 的 desktoppane:apps 返回的是 Record<agentId, spec>，不是数组）
    if (typeof s.desktopApps === 'function') {
      try {
        const apps = await s.desktopApps();
        const hit = apps && (
          (!Array.isArray(apps) && (Object.prototype.hasOwnProperty.call(apps, agent.id)
            || Object.prototype.hasOwnProperty.call(apps, agent.runtime)
            || Object.prototype.hasOwnProperty.call(apps, runtimeKey)))
          || (Array.isArray(apps) && apps.some((a) => (a && (a.id === agent.id || a.agentId === agent.id || a.id === agent.runtime))))
        );
        if (hit) {
          const key = (!Array.isArray(apps) && Object.prototype.hasOwnProperty.call(apps, agent.id))
            ? agent.id
            : (Object.prototype.hasOwnProperty.call(apps, agent.runtime) ? agent.runtime : runtimeKey);
          return { mode: 'desktop', desktopKey: key };
        }
      } catch { /* 桌面清单不可用：落到终端 */ }
    }
    if (isCli) {
      const terminalId = await defaultTerminalId();
      if (!terminalId) return { mode: 'detail', reason: 'no-terminal' };
      if (typeof s.openTerminalPane === 'function') {
        // rect 先传 null：0x0 会被 screenBounds 钳成 200x120 小窗。
        // 壳随后用 terminalPaneSlot 的真实舞台矩形回填定位。
        try {
          const st = await s.openTerminalPane(terminalId, null);
          return { mode: 'terminal', terminalId: terminalId, state: st || null };
        } catch (err) { return { mode: 'detail', reason: String((err && err.message) || err) }; }
      }
      return { mode: 'detail', reason: 'terminal-unsupported' };
    }
    if (webUrl) {
      try { const st = await s.openWebPane(agent.id, webUrl); return { mode: 'web', url: webUrl, state: st || null }; }
      catch (err) { return { mode: 'detail', reason: String((err && err.message) || err) }; }
    }
    return { mode: 'detail', reason: 'no-native-ui' };
  }

  /** 关闭当前原生视图（切回会诊页时调用）。 */
  async function closeNative() {
    const s = window.shell;
    if (!s) return;
    try { if (typeof s.closePty === 'function') await s.closePty(); } catch { /* ignore */ }
    try { if (typeof s.closeWebPane === 'function') await s.closeWebPane(); } catch { /* ignore */ }
    // 终端与桌面应用共用 desktopPane 的一个实例：关一次即放回目标窗口
    try { if (typeof s.closeDesktopPane === 'function') await s.closeDesktopPane(); } catch { /* ignore */ }
  }

  d.reloadPlugins = async () => window.__quorumPluginMeta?.reload?.() ?? [];
  d.loadWorkspaces = loadWorkspaces;
  d.loadThreads = loadThreads;
  d.loadThreadMessages = loadThreadMessages;
  d.attachAgentSession = async (input) => { try { return await (window.shell?.attachAgentSession?.(input)) ?? {mode: 'detail', reason: 'shell 不支持会话接力'}; } catch (err) { return {mode: 'detail', reason: '会话接力失败: ' + String(err?.message || err)}; } };
  d.syncThreadTurn = async (threadId) => { try { return await (window.shell?.syncThreadTurn?.(threadId)) ?? {ok: false, inserted: 0}; } catch { return {ok: false, inserted: 0}; } };
  d.threadResume = async (threadId) => { try { return await (window.shell?.threadResume?.(threadId)) ?? {supported: false, reason: 'shell 不支持原生会话接力'}; } catch (err) { return {supported: false, reason: '原生会话接力查询失败: ' + String(err?.message || err)}; } };
  d.openAgentSession = async (input) => { try { return await (window.shell?.openAgentSession?.(input)) ?? {ok: false, reason: 'shell 不支持原生会话接力'}; } catch (err) { return {ok: false, reason: '原生会话接力失败: ' + String(err?.message || err)}; } };
  d.openAgentNative = openAgentNative;
  d.closeNative = closeNative;
  d.vendorMeta = vendorMeta;
})();
