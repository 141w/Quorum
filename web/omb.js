/* Quorum · OpenMausBot-style consultation UI prototype (standalone, no app.js dependency). */
(function () {
  'use strict';
  const $ = (s) => document.querySelector(s);
  const must = (s) => { const n = $(s); if (!n) throw new Error('缺少必要的 DOM 节点: ' + s); return n; };
  let selectedId = 'quorum';
  let selectedKind = 'quorum';
  let rosterCache = [];
  let rosterRenderToken = null;
  /** 当前主视图跟随的线程 id；null = 群聊频道 */
  let currentThreadId = null;
  /** 线程消息加载令牌：连续切换时只认最后一次，避免过期响应覆盖 */
  let threadLoadToken = null;
  /** 群聊频道兜底快照（切回群聊时复用；事件到达时失效） */
  let groupFallback = null;
  /** 群聊加载令牌：快速来回切换时防止过期响应覆盖 */
  let groupLoadToken = null;
  const el = (tag, cls, txt) => { const n = document.createElement(tag); if (cls) n.className = cls; if (txt !== undefined) n.textContent = txt; return n; };

  const STATE_LABEL = { working:'会诊中', waiting:'等你', done:'刚完成' };
  const AGENTS = [
    { id: 'quorum', name: 'Quorum 会诊群', sub: 'claude-consult 已回复', time: '14:20', color: '#1084fe', mark: '✦', status: 'working', threads: 3, primary: true },
    { id: 'claude', name: 'Claude Code', sub: '默认终端: Warp · 1 线程', time: '会诊中', color: '#d97757', mark: 'C', status: 'working' },
    { id: 'deepseek', name: 'DeepSeek Harness', sub: '桌面应用 · 1 项待确认', time: '等你', color: '#4d6bfe', mark: 'D', status: 'waiting' },
    { id: 'pi', name: 'Pi Agent', sub: '默认终端: Warp', time: '刚完成', color: '#38d591', mark: 'P', status: 'done' },
    { id: 'opencode', name: 'OpenCode', sub: '默认终端: Warp', time: '空闲', color: '#a78bfa', mark: 'O', status: 'idle' },
    { id: 'chatgpt', name: 'ChatGPT', sub: '网页版 AI', time: '空闲', color: '#10a37f', mark: 'G', status: 'idle' },
  ];

  const MOCK_MESSAGES = [
    { type: 'day', text: 'Today 3:02 PM' },
    { type: 'peer-label', name: 'Claude Code', color: 'claude', meta: '· 发起了会诊', mark: 'C' },
    { type: 'peer', text: '▸ Claude Code 向 DeepSeek 发起会诊：关于异步轮询断联防御…', exchange: [
      { from: 'peer', name: 'Claude Code', text: '向 DeepSeek 请求会诊：检查 canvas 偏移补偿在 3x Retina 下的表现，附完整上下文包与复现步骤。' },
      { from: 'self', name: 'DeepSeek', text: '已经核对过 paintMark 的偏移逻辑，加一层 29px 的居中宿主 span 即可对齐环心，无需修改 vectors。' },
      { from: 'peer', name: 'Claude Code', text: '收到，我按这个方案改一版再跑像素对比。' },
    ]},
    { type: 'speaker', name: 'DeepSeek', color: 'deepseek', meta: '· 已完成会诊', mark: 'D' },
    { type: 'bubble', text: '已经核对过 paintMark 的偏移逻辑，加一层 29px 的居中宿主 span 即可对齐环心，无需修改 vectors。\n建议同时把 ringWidth 固定在 4px，边距用 round(size×0.45) 计算。', joined: false },
    { type: 'bubble', text: '附上对齐后的实测比例：size 66 / ringWidth 4 / gap 29。', joined: true },
    { type: 'approval', title: '是否采纳 DeepSeek 的方案？', desc: 'A / B / C 或输入你自己的决定', options: ['采纳并实施', '先做像素对比再定', '驳回，重新会诊'] },
    { type: 'bubble-user', text: '好的，采纳这个方案' },
  ];

  const STATUS_COLOR = { busy: '#3ddc84', waiting: '#ffd23f', failed: '#ff453a', done: '#38d591', idle: '#ffffff1f' };
  let hoverTimer = null;
  let railHover = null;

  function hudMetrics() {
    const rail = document.querySelector('#sidebar')?.dataset.state === 'rail';
    return rail ? { size: 52, ring: 3.5, logo: 28 } : { size: 40, ring: 3, logo: 22 };
  }

  function hideRailHover() {
    if (hoverTimer) { clearTimeout(hoverTimer); hoverTimer = null; }
    if (railHover) railHover.hidden = true;
  }

  function showRailHover(row) {
    if (!railHover || !row) return;
    railHover.replaceChildren(
      el('strong', '', row.querySelector('.row-title')?.textContent || row.dataset.id),
      el('span', '', row.querySelector('.row-sub')?.textContent || ''),
      el('span', '', row.querySelector('.row-time')?.textContent || ''),
    );
    const r = row.getBoundingClientRect();
    railHover.style.left = Math.min(window.innerWidth - 202, r.right + 10) + 'px';
    railHover.style.top = Math.max(8, Math.min(window.innerHeight - railHover.offsetHeight - 8, r.top)) + 'px';
    railHover.hidden = false;
  }

  /* ---- Agent HUD: five-state segmented arc ring, drawn with Canvas ---- */
  function drawHud(canvas, status, threads, size, ring) {
    const dpr = window.devicePixelRatio || 1;
    const pad = 2;
    canvas.width = size * dpr; canvas.height = size * dpr;
    const ctx = canvas.getContext('2d'); ctx.scale(dpr, dpr);
    const cx = size / 2, cy = size / 2, r = (size - ring) / 2 - pad;
    ctx.lineWidth = ring; ctx.lineCap = 'round';
    const light = document.documentElement.dataset.skin === 'daylight';
    ctx.strokeStyle = light ? 'rgba(28,28,28,0.12)' : 'rgba(255,255,255,0.12)';
    ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.stroke();
    if (status !== 'idle') {
      ctx.strokeStyle = STATUS_COLOR[status] || STATUS_COLOR.busy;
      const spans = status === 'busy' ? 1 : Math.min(4, Math.max(1, threads || 1));
      const gap = 0.16;
      for (let i = 0; i < spans; i++) {
        const start = -Math.PI / 2 + (i * Math.PI * 2 / spans) + gap / 2;
        const end = -Math.PI / 2 + ((i + 1) * Math.PI * 2 / spans) - gap / 2;
        ctx.beginPath(); ctx.arc(cx, cy, r, start, end); ctx.stroke();
      }
    }
  }

  function disposeHudBots(root) {
    if (window.OMBBrand) window.OMBBrand.releaseBot(root);
  }

  function disposeAllHudBots() {
    hideRailHover();
    if (window.OMBBrand) window.OMBBrand.disposeAllBots();
  }

  function makeHud(agent) {
    const m = hudMetrics();
    const hud = el('div', 'hud');
    hud.style.setProperty('--hud-size', m.size + 'px');
    hud.style.setProperty('--hud-ring', m.ring + 'px');
    const cv = el('canvas', 'hud-ring');
    cv.setAttribute('aria-hidden', 'true');
    drawHud(cv, agent.status, agent.threads || 0, m.size, m.ring);
    hud.appendChild(cv);
    const logo = el('span', 'hud-logo');
    logo.style.width = m.logo + 'px';
    logo.style.height = m.logo + 'px';
    logo.setAttribute('aria-label', agent.name + '，' + (STATE_LABEL[agent.status] || '空闲'));
    logo.textContent = agent.mark || '•';
    hud.appendChild(logo);
    if (window.OMBBrand) void window.OMBBrand.mountBot(logo, agent.runtime || agent.id, agent.status, m.logo, agent.name);
    if (agent.status === 'waiting') {
      const dot = el('span', 'waiting-dot');
      dot.setAttribute('aria-hidden', 'true');
      hud.appendChild(dot);
    }
    return hud;
  }

  async function renderRoster(filter) {
    const q = (filter || '').toLowerCase();
    let all = AGENTS;
    if (window.__ombData && window.__ombData.loadAgents) {
      const loaded = await window.__ombData.loadAgents();
      if (Array.isArray(loaded) && loaded.length) all = loaded;
    }
    const list = all.filter(a => {
      const name = a.display_name || a.name || '';
      const sub = a.last_thread_title || a.sub || '';
      return !q || name.toLowerCase().includes(q) || sub.toLowerCase().includes(q);
    });
    const isPrimary = (a) => !!(a.primary || a.role === 'quorum');
    const quorum = list.filter(isPrimary), others = list.filter(a => !isPrimary(a));
    const qc = must('#quorumRow'), ac = must('#agentRows');
    disposeAllHudBots();
    qc.innerHTML = ''; ac.innerHTML = '';
    railHover = $('#railHover');
    function row(a) {
      const item = {
        id: a.id,
        name: a.display_name || a.name,
        sub: a.last_thread_title || a.sub,
        time: STATE_LABEL[a.state] || '空闲',
        color: ((window.__ombData && window.__ombData.COLOR) ? window.__ombData.COLOR[a.runtime || a.id] : '') || a.color || '#8e8e93',
        mark: ((window.__ombData && window.__ombData.MARK) ? window.__ombData.MARK[a.runtime || a.id] : '') || a.mark || '•',
        status: a.state || a.status,
        threads: a.open_threads || a.threads || 0,
        primary: a.primary || a.role === 'quorum',
        kind: a.kind,
      };
      const n = el('div', 'roster-row' + (item.kind === 'thread' ? ' thread-row' : '') + (item.id === selectedId ? ' selected' : ''));
      n.dataset.id = a.id;
      n.tabIndex = 0;
      n.setAttribute('role', 'button');
      n.setAttribute('aria-pressed', String(item.id === selectedId));
      n.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          selectAgent(item.id, item.kind || (item.primary ? 'quorum' : 'agent'));
        }
      });
      n.appendChild(makeHud(item));
      const txt = el('div', 'row-text');
      txt.appendChild(el('div', 'row-title', item.name));
      txt.appendChild(el('div', 'row-sub', item.sub));
      n.appendChild(txt);
      n.appendChild(el('span', 'row-time', item.time));
      n.addEventListener('click', () => selectAgent(item.id, item.kind || (item.primary ? 'quorum' : 'agent')));
      n.addEventListener('mouseenter', () => {
        if (document.querySelector('#sidebar')?.dataset.state !== 'rail') return;
        if (hoverTimer) clearTimeout(hoverTimer);
        hoverTimer = setTimeout(() => showRailHover(n), 400);
      });
      n.addEventListener('mouseleave', hideRailHover);
      n.addEventListener('focus', () => {
        if (document.querySelector('#sidebar')?.dataset.state === 'rail') showRailHover(n);
      });
      n.addEventListener('blur', hideRailHover);
      return n;
    }
    rosterCache = list;
    quorum.forEach(a => qc.appendChild(row(a)));
    others.forEach(a => ac.appendChild(row(a)));
    if (window.__ombData && window.__ombData.loadThreads && !q) {
      const renderToken = Symbol();
      rosterRenderToken = renderToken;
      window.__ombData.loadThreads().then((threads) => {
        if (!threads.length || rosterRenderToken !== renderToken) return;
        const wrap = document.createElement('div');
        wrap.className = 'roster-group-label';
        wrap.textContent = '会诊线程';
        ac.appendChild(wrap);
        threads.forEach((t) => ac.appendChild(row({ ...t, kind: 'thread', primary: false })));
      }).catch((err) => console.error('[omb] 线程列表加载失败:', err));
    }
  }

  async function showThread(threadId) {
    if (!threadId) { await showGroup(); return; }
    if (!(window.__ombData && window.__ombData.loadThreadMessages)) { await showGroup(); return; }
    await showConsultation();
    const token = Symbol();
    threadLoadToken = token;
    currentThreadId = threadId;
    updateThreadChip();
    try {
      const live = await window.__ombData.loadThreadMessages(threadId);
      if (threadLoadToken !== token || currentThreadId !== threadId) return;
      if (live) { renderMessages(live); } else { renderMessages(MOCK_MESSAGES); }
    } catch (err) {
      console.error('[omb] 线程消息加载失败:', err);
    }
  }

  async function showGroup() {
    await showConsultation();
    const token = Symbol();
    groupLoadToken = token;
    threadLoadToken = null;
    currentThreadId = null;
    updateThreadChip();
    if (groupFallback) { renderMessages(groupFallback); return; }
    if (window.__ombData && window.__ombData.loadMessages) {
      try {
        const live = await window.__ombData.loadMessages();
        if (groupLoadToken !== token || currentThreadId !== null) return;
        if (live) { groupFallback = live; renderMessages(live); }
      } catch (err) { console.error('[omb] 群聊消息加载失败:', err); }
    }
  }

  async function selectAgent(id, kind) {
    selectedId = id;
    selectedKind = kind || (id === 'quorum' ? 'quorum' : 'agent');
    document.querySelectorAll('.roster-row').forEach(r => r.classList.toggle('selected', r.dataset.id === id));
    try {
      if (selectedKind === 'thread') { await showThread(id); return; }
      if (selectedKind === 'agent') {
        const agent = rosterCache.find(a => a.id === id) || { id, display_name: id };
        await showAgentNative(agent);
        threadLoadToken = null;
        groupLoadToken = null;
        currentThreadId = null;
        updateThreadChip();
        return;
      }
      await showGroup();
    } catch (err) {
      console.error('[omb] 切换视图失败:', err);
    }
  }

  function updateThreadChip() {
    const chip = $('#threadChip');
    if (!chip) return;
    if (!currentThreadId) { chip.hidden = true; return; }
    const row = rosterCache.find((a) => a.id === currentThreadId && a.kind === 'thread');
    const text = (row && (row.display_name || row.name)) || currentThreadId;
    const label = $('#threadChipText');
    if (label) label.textContent = '会诊线程 · ' + text;
    chip.hidden = false;
  }

  function renderFaces() {
    const box = $('#memberFaces');
    disposeAllHudBots();
    box.innerHTML = '';
    const members = rosterCache.filter((a) => !a.primary && a.role !== 'quorum').slice(0, 4);
    members.forEach((a, i) => {
      const f = el('span', 'member-face' + (a.state === 'working' && i === 0 ? ' breathing' : ''));
      f.setAttribute('aria-label', a.display_name || a.name || a.id);
      f.textContent = a.mark || '•';
      if (window.OMBBrand) void window.OMBBrand.renderBrand(f, a.runtime || a.id, a.display_name || a.name);
      box.appendChild(f);
    });
    const total = rosterCache.filter((a) => !a.primary).length;
    if (total > members.length) box.appendChild(el('span', 'member-face', '+' + (total - members.length)));
    const mark = $('#quorumMark');
    if (mark && window.OMBBrand) void window.OMBBrand.renderBrand(mark, 'quorum', 'Quorum');
  }

  function renderMessages(list) {
    const col = must('#chatColumn'); col.innerHTML = '';
    for (const m of list) {
      if (m.type === 'day') { col.appendChild(el('div', 'day-separator', m.text)); continue; }
      if (m.type === 'speaker' || m.type === 'peer-label') {
        const s = el('div', 'speaker');
        const av = el('span', 'speaker-avatar', m.mark || '•');
        av.setAttribute('aria-hidden', 'true');
        const source = m.vendor || m.runtime || m.color || 'generic';
        if (window.OMBBrand && source !== 'generic' && m.name !== '你') void window.OMBBrand.renderBrand(av, source, m.name);
        s.appendChild(av);
        const nm = el('span', 'speaker-name ' + (m.color || ''), m.name); s.appendChild(nm);
        s.appendChild(el('span', 'speaker-meta', m.meta || ''));
        col.appendChild(s); continue;
      }
      if (m.type === 'peer') {
        const r = el('button', 'peer-row');
        r.appendChild(el('span', '', '›')); r.appendChild(el('span', '', m.text));
        r.addEventListener('click', () => openDrawer(m));
        col.appendChild(r); continue;
      }
      if (m.type === 'bubble' || m.type === 'bubble-user') {
        const b = el('div', 'bubble ' + (m.type === 'bubble-user' ? 'user' : 'agent') + (m.joined ? ' joined' : ''), m.text);
        col.appendChild(b); continue;
      }
      if (m.type === 'approval') {
        const c = el('div', 'approval-card');
        c.appendChild(el('h3', '', m.title)); c.appendChild(el('p', '', m.desc));
        m.options.forEach((o, i) => {
          const row = el('button', 'approval-opt');
          row.appendChild(el('span', 'approval-key', String.fromCharCode(65 + i)));
          row.appendChild(el('span', '', o));
          row.addEventListener('click', () => { row.style.background = 'var(--raised-hover)'; });
          c.appendChild(row);
        });
        const inp = el('input', 'approval-input'); inp.placeholder = 'Type your own answer'; c.appendChild(inp);
        col.appendChild(c); continue;
      }
    }
  }

  function openDrawer(m) {
    const drawer = $('#peerDrawer'), scrim = $('#drawerScrim');
    $('#drawerTitle').textContent = '会诊往来 · ' + ((m.text || '').slice(0, 24));
    const list = $('#drawerList'); list.innerHTML = '';
    (m.exchange || []).forEach(line => {
      const li = el('li'); li.dataset.from = line.from === 'peer' ? 'peer' : 'self';
      li.appendChild(el('div', 'drawer-meta', line.name + ' · ' + (line.from === 'peer' ? '请求' : '回复')));
      li.appendChild(el('div', 'drawer-msg', line.text));
      list.appendChild(li);
    });
    drawer.hidden = false; scrim.hidden = false;
  }
  function closeDrawer() { $('#peerDrawer').hidden = true; $('#drawerScrim').hidden = true; }

  /* ---- 视图切换：会诊页 <-> Agent 原生视图 ---- */
  function showConsultation() {
    const native = $('#agentNativeView');
    if (native && !native.hidden) {
      native.hidden = true;
      if (window.__ombData && window.__ombData.closeNative) void window.__ombData.closeNative();
      disposePty();
    }
    const scroll = $('#chatScroll');
    if (scroll) scroll.style.display = '';
    const dock = $('#composerDock');
    if (dock) dock.style.display = '';
  }

  let ptyTerm = null;
  let ptyFit = null;
  let ptyOffData = null;
  let ptyOffState = null;

  function ensurePty() {
    if (ptyTerm) return ptyTerm;
    if (typeof Terminal === 'undefined') return null;
    // xterm 的 canvas 渲染不解析 CSS 变量：取计算后的具体字体族
    const mono = (getComputedStyle(document.documentElement).getPropertyValue('--font-mono') || '').trim() || 'Menlo, Consolas, monospace';
    ptyTerm = new Terminal({ cursorBlink: true, fontSize: 13, fontFamily: mono, convertEol: true });
    const FitImpl = (typeof FitAddon !== 'undefined' && FitAddon.FitAddon) ? FitAddon.FitAddon : (typeof FitAddon !== 'undefined' && typeof FitAddon === 'function' ? FitAddon : null);
    if (FitImpl) {
      try {
        ptyFit = new FitImpl();
        ptyTerm.loadAddon(ptyFit);
      } catch { ptyFit = null; }
    }
    const host = $('#cliTermHost');
    if (host) {
      host.innerHTML = '';
      ptyTerm.open(host);
      if (ptyFit) ptyFit.fit();
    }
    ptyTerm.onData((data) => {
      if (window.shell && window.shell.writePty) Promise.resolve(window.shell.writePty(data)).catch(() => {});
    });
    return ptyTerm;
  }

  function disposePty() {
    if (typeof ptyOffData === 'function') { try { ptyOffData(); } catch { /* ignore */ } }
    if (typeof ptyOffState === 'function') { try { ptyOffState(); } catch { /* ignore */ } }
    ptyOffData = null; ptyOffState = null;
    if (ptyTerm) { try { ptyTerm.dispose(); } catch { /* ignore */ } }
    ptyTerm = null; ptyFit = null;
  }

  function bindPtyStreams() {
    if (ptyOffData || !window.shell || !window.shell.onPtyData) return;
    ptyOffData = window.shell.onPtyData((payload) => {
      const term = ptyTerm;
      const text = payload && typeof payload === 'object' ? (payload.data || payload.text || '') : String(payload || '');
      if (term && text) { try { term.write(text); } catch { /* 终端已销毁 */ } }
    });
    if (window.shell.onPtyState) {
      ptyOffState = window.shell.onPtyState((st) => {
        const meta = $('#nativeMeta');
        if (meta && st && st.status) meta.textContent = 'pty ' + st.status;
        if (st && (st.status === 'exited' || st.status === 'closed')) disposePty();
      });
    }
  }

  function renderDetail(agent, reason) {
    const box = $('#nativeDetail');
    if (!box) return;
    const meta = (window.__ombData && window.__ombData.vendorMeta) ? window.__ombData.vendorMeta(agent.id) : null;
    const rows = [
      ['id', agent.id],
      ['runtime', agent.runtime || '—'],
      ['角色', agent.role || 'member'],
      ['唤醒模式', agent.wake_mode || agent.wakeMode || '—'],
      ['状态', STATE_LABEL[agent.state || agent.status] || '空闲'],
      ['工作目录', agent.cwd || '—'],
      ['网址', (meta && meta.webUrl) || '—'],
    ];
    box.innerHTML = '';
    const card = el('div', 'detail-card');
    card.appendChild(el('h3', '', agent.display_name || agent.id));
    for (const [k, v] of rows) {
      const r = el('div', 'detail-row');
      r.appendChild(el('span', 'k', k));
      r.appendChild(el('span', 'v', String(v)));
      card.appendChild(r);
    }
    const note = el('div', 'detail-note');
    note.textContent = reason === 'no-native-ui'
      ? '该 Agent 无原生 UI（无头会诊进程 / 人类观察员），这里展示其注册信息。'
      : '浏览器模式下无法唤起原生视图，请在 Electron 壳内使用。';
    card.appendChild(note);
    box.appendChild(card);
  }

  async function showAgentNative(agent) {
    const native = $('#agentNativeView');
    const scroll = $('#chatScroll'), dock = $('#composerDock');
    if (!native) return;
    // 必须 await：否则上一个视图的关闭 IPC 会和新视图的打开 IPC 竞争，
    // 把刚打开的 pane 状态擦掉（实测出现过 agentId=null / active=true 的竞态）
    if (window.__ombData && window.__ombData.closeNative) {
      try { await window.__ombData.closeNative(); } catch (err) { console.error('[omb] 关闭旧原生视图失败:', err); }
    }
    disposePty();
    if (window.shell && window.shell.setWebPaneVisible) window.shell.setWebPaneVisible(false).catch(() => {});
    native.hidden = false;
    if (scroll) scroll.style.display = 'none';
    if (dock) dock.style.display = 'none';
    $('#nativeTitle').textContent = agent.display_name || agent.id;
    const meta = $('#nativeMeta');
    if (meta) meta.textContent = agent.runtime || '';
    for (const id of ['webPaneSlot', 'desktopPaneSlot', 'cliPaneSlot', 'nativeDetail']) {
      const n = $('#' + id);
      if (n) n.hidden = true;
    }
    if (!(window.__ombData && window.__ombData.openAgentNative)) { renderDetail(agent, 'browser'); return; }
    const route = await window.__ombData.openAgentNative(agent);
    $('#nativeBadge').textContent = route.mode === 'cli' ? 'CLI' : route.mode === 'web' ? '网页' : route.mode === 'desktop' ? '桌面' : '详情';
    if (route.mode === 'cli') {
      if (!window.shell || typeof window.shell.openPty !== 'function') {
        $('#nativeDetail').hidden = false;
        renderDetail(agent, 'browser');
        return;
      }
      // 先露出槽位再建终端：xterm 需要在有布局的宿主里测量行列
      $('#cliPaneSlot').hidden = false;
      bindPtyStreams();
      const term = ensurePty();
      if (ptyFit) { try { ptyFit.fit(); } catch { /* ignore */ } }
      try {
        const cols = term && term.cols ? term.cols : 80;
        const rows = term && term.rows ? term.rows : 24;
        await window.shell.openPty(agent.id, cols, rows);
      } catch (err) {
        $('#cliPaneSlot').hidden = true;
        disposePty();
        if (meta) meta.textContent = 'pty 启动失败: ' + String((err && err.message) || err);
        $('#nativeDetail').hidden = false;
        renderDetail(agent, 'pty-error');
      }
      return;
    }
    if (route.mode === 'web') {
      $('#webPaneSlot').hidden = false;
      if (window.shell && window.shell.setWebPaneBounds) {
        const r = $('#webPaneSlot').getBoundingClientRect();
        window.shell.setWebPaneBounds({ x: r.x, y: r.y, width: r.width, height: r.height }).catch(() => {});
      }
      if (window.shell && window.shell.setWebPaneVisible) window.shell.setWebPaneVisible(true).catch(() => {});
      return;
    }
    if (route.mode === 'desktop') {
      $('#desktopPaneSlot').hidden = false;
      if (window.shell && window.shell.openDesktopPane) {
        const r = $('#desktopPaneSlot').getBoundingClientRect();
        window.shell.openDesktopPane(agent.id, { x: r.x, y: r.y, width: r.width, height: r.height }).catch(() => {});
      }
      return;
    }
    $('#nativeDetail').hidden = false;
    renderDetail(agent, route.reason);
  }

  async function send() {
    const input = must('#composerInput');
    const text = input.value.trim(); if (!text) return;
    const col = must('#chatColumn');
    const optimistic = el('div', 'bubble user', text);
    col.appendChild(optimistic);
    input.value = ''; autoGrow(input);
    const scroller = $('#chatScroll');
    if (scroller) scroller.scrollTop = scroller.scrollHeight;
    try {
      if (window.__ombData && window.__ombData.send) {
        const ok = await window.__ombData.send(text);
        if (ok && window.__ombData.loadMessages) {
          const live = await window.__ombData.loadMessages();
          if (live) renderMessages(live);
        }
      }
    } catch (err) {
      console.error('[omb] 发送失败:', err);
      optimistic.textContent = text + '（发送失败）';
    }
  }
  function autoGrow(t) { t.style.height = 'auto'; t.style.height = Math.min(120, t.scrollHeight) + 'px'; }

  function bind() {
    $('#btnToggleSidebar').addEventListener('click', () => {
      const sb = $('#sidebar');
      const next = sb.dataset.state === 'rail' ? 'expanded' : 'rail';
      sb.dataset.state = next;
      $('#btnToggleSidebar').setAttribute('aria-expanded', String(next === 'expanded'));
      hideRailHover();
      void renderRoster(($('#sidebarSearch') || {}).value || '');
      renderFaces();
    });
    document.addEventListener('keydown', (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'b') {
        e.preventDefault(); $('#btnToggleSidebar').click();
      }
      if (e.key === 'Escape' && !$('#peerDrawer').hidden) closeDrawer();
    });
    let rosterTimer = null;
    $('#sidebarSearch').addEventListener('input', (e) => {
      if (rosterTimer) clearTimeout(rosterTimer);
      rosterTimer = setTimeout(() => { rosterTimer = null; void renderRoster(e.target.value); }, 150);
    });
    $('#drawerClose').addEventListener('click', closeDrawer);
    $('#drawerScrim').addEventListener('click', closeDrawer);
    const chipClose = $('#threadChipClose');
    if (chipClose) chipClose.addEventListener('click', () => { void selectAgent('quorum', 'quorum'); });
    const back = $('#nativeBack'), close = $('#nativeClose');
    if (back) back.addEventListener('click', () => { void selectAgent('quorum', 'quorum'); });
    if (close) close.addEventListener('click', () => { void selectAgent('quorum', 'quorum'); });
    if (!window.__ombResizeBound) {
    window.__ombResizeBound = true;
    window.addEventListener('resize', () => {
      if ($('#agentNativeView') && $('#agentNativeView').hidden) return;
      if (ptyTerm && ptyFit) { try { ptyFit.fit(); if (window.shell && window.shell.resizePty) window.shell.resizePty(ptyTerm.cols, ptyTerm.rows).catch(() => {}); } catch { /* ignore */ } }
      if (window.shell && window.shell.setWebPaneBounds) {
        const slot = $('#webPaneSlot');
        if (slot && !slot.hidden) {
          const r = slot.getBoundingClientRect();
          window.shell.setWebPaneBounds({ x: r.x, y: r.y, width: r.width, height: r.height }).catch(() => {});
        }
      }
    });
    }
    $('#composerInput').addEventListener('input', (e) => autoGrow(e.target));
    $('#composerInput').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } });
    $('#btnSend').addEventListener('click', send);
    $('#btnModel').addEventListener('click', () => {
      const root = document.documentElement;
      root.dataset.skin = root.dataset.skin === 'daylight' ? 'midnight' : 'daylight';
      void renderRoster(($('#sidebarSearch') || {}).value || '');
      renderFaces();
      if (groupFallback) renderMessages(groupFallback);
      if (currentThreadId) void showThread(currentThreadId);
    });
    // Sidebar resize by dragging the handle.
    const handle = $('#resizeHandle'), sb = $('#sidebar');
    let dragging = false;
    handle.addEventListener('mousedown', (e) => { dragging = true; e.preventDefault(); });
    window.addEventListener('mouseup', () => { dragging = false; });
    window.addEventListener('mousemove', (e) => {
      if (!dragging) return;
      const w = Math.max(88, Math.min(420, e.clientX));
      sb.dataset.state = 'expanded';
      document.documentElement.style.setProperty('--sidebar-w', w + 'px');
    });
  }

  async function boot() {
    try {
    await renderRoster('');
    renderFaces();
    if (window.__ombData && window.__ombData.loadMessages) {
      const live = await window.__ombData.loadMessages();
      if (live) { renderMessages(live); } else { renderMessages(MOCK_MESSAGES); }
    } else {
      renderMessages(MOCK_MESSAGES);
    }
    bind();
    if (window.__ombData && window.__ombData.subscribe) {
      window.__ombData.subscribe(() => {
        void renderRoster('');
        if (currentThreadId === null) groupFallback = null;
        // 主视图正在跟随某个线程：事件到达时刷新该线程消息（新回复/新提问）
        const followed = currentThreadId;
        if (followed && window.__ombData.loadThreadMessages) {
          const token = Symbol();
          threadLoadToken = token;
          window.__ombData.loadThreadMessages(followed)
            .then((live) => { if (threadLoadToken === token && live) renderMessages(live); })
            .catch((err) => console.error('[omb] 跟随线程刷新失败:', err));
        }
      });
    }
    window.__ombReady = true;
    } catch (err) { console.error('[omb] 启动失败:', err); }
  }
  window.addEventListener('pagehide', () => {
    disposeAllHudBots();
    if (window.OMBBrand) window.OMBBrand.shutdownBots();
  });
  void boot();
})();
