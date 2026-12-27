/* Quorum · OpenMausBot-style consultation UI prototype (standalone, no app.js dependency). */
(function () {
  'use strict';
  const $ = (s) => document.querySelector(s);
  const must = (s) => { const n = $(s); if (!n) throw new Error('缺少必要的 DOM 节点: ' + s); return n; };
  let selectedId = 'quorum';
  let selectedKind = 'quorum';
  let rosterCache = [];
  let rosterDataCache = null;
  let dataErrorEl = null;
  let dataErrorSource = '';
  const threadMessageCache = new Map();
  let rosterRenderToken = null;
  /** 当前主视图跟随的线程 id；null = 群聊频道 */
  let currentThreadId = null;
  /** 线程消息加载令牌：连续切换时只认最后一次，避免过期响应覆盖 */
  let threadLoadToken = null;
  /** 群聊频道兜底快照（切回群聊时复用；事件到达时失效） */
  let groupFallback = null;
  /** 群聊加载令牌：快速来回切换时防止过期响应覆盖 */
  let groupLoadToken = null;
  /** 群主模型凭据快照（quorumModels().current）：只含掩码，绝不含明文 Key */
  let quorumSetup = null;
  const el = (tag, cls, txt) => { const n = document.createElement(tag); if (cls) n.className = cls; if (txt !== undefined) n.textContent = txt; return n; };

  // 五档状态与 StatusAgent.state 一一对应；cls 决定文字颜色（走 CSS 变量，不硬编码色值）。
  const STATE_META = {
    busy:    { label:'进行中', cls:'st-busy' },
    waiting: { label:'等你',   cls:'st-waiting' },
    failed:  { label:'失败',   cls:'st-failed' },
    done:    { label:'完成',   cls:'st-done' },
    idle:    { label:'空闲',   cls:'st-idle' },
  };
  const stateLabel = (s) => (STATE_META[s] || STATE_META.idle).label;

  /** 秒级年龄 → 紧凑相对时间。null/负数/非数一律返回空串，让调用方省略该元素。 */
  function relTime(ageSeconds) {
    // Number(null) 是 0：不先挡掉空值，「没有时间戳」会显示成「刚刚」（谎报新鲜度）。
    if (ageSeconds == null || ageSeconds === '') return '';
    const s = Number(ageSeconds);
    if (!Number.isFinite(s) || s < 0) return '';
    if (s < 60) return '刚刚';
    const m = Math.floor(s / 60);
    if (m < 60) return m + 'm';
    const h = Math.floor(m / 60);
    if (h < 24) return h + 'h';
    return Math.floor(h / 24) + 'd';
  }

  /** 把 ISO8601 时间戳换算成秒级年龄；无法解析时返回 null。 */
  function ageFromIso(iso) {
    if (!iso) return null;
    const t = Date.parse(iso);
    if (!Number.isFinite(t)) return null;
    return Math.max(0, Math.round((Date.now() - t) / 1000));
  }
  const AGENTS = [
    { id: 'quorum', name: 'Quorum 会诊群', sub: 'claude-consult 已回复', time: '14:20', color: '#1084fe', mark: '✦', status: 'busy', threads: 3, primary: true },
    { id: 'claude', name: 'Claude Code', sub: '默认终端: Warp · 1 线程', time: '会诊中', color: '#d97757', mark: 'C', status: 'busy' },
    { id: 'deepseek', name: 'DeepSeek Harness', sub: '桌面应用 · 1 项待确认', time: '等你', color: '#4d6bfe', mark: 'D', status: 'waiting' },
    { id: 'pi', name: 'Pi Agent', sub: '默认终端: Warp', time: '刚完成', color: '#38d591', mark: 'P', status: 'done' },
    { id: 'opencode', name: 'OpenCode', sub: '默认终端: Warp', time: '空闲', color: '#a78bfa', mark: 'O', status: 'idle' },
    { id: 'chatgpt', name: 'ChatGPT', sub: '网页版 AI', time: '空闲', color: '#10a37f', mark: 'G', status: 'idle' },
  ];

  const MOCK_MESSAGES = [
    { type: 'day', text: '今天' },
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

  /* ---- T4：外观偏好持久化（隐私模式下 localStorage 会抛错，一律吞掉） ---- */
  const PREF_KEYS = {
    addedAgents: 'quorum.omb.addedAgents',
    setupSkipped: 'quorum.omb.setupSkipped',
    skin: 'quorum.omb.skin',
    sidebarState: 'quorum.omb.sidebarState',
    sidebarWidth: 'quorum.omb.sidebarWidth',
  };
  const SIDEBAR_W_MIN = 200, SIDEBAR_W_MAX = 420, SIDEBAR_W_DEFAULT = 280;
  /** 宽度钳制：非数字 / 越界一律落回合法区间，避免把 --sidebar-w 写成 NaNpx。 */
  function clampSidebarWidth(px) {
    const n = Number(px);
    if (!Number.isFinite(n)) return SIDEBAR_W_DEFAULT;
    return Math.max(SIDEBAR_W_MIN, Math.min(SIDEBAR_W_MAX, Math.round(n)));
  }
  function readPref(key) { try { return window.localStorage.getItem(key); } catch { return null; } }
  function writePref(key, value) { try { window.localStorage.setItem(key, value); } catch { /* 隐私模式忽略 */ } }
  /** F19: 用户显式添加的 Agent id 集合；null 表示从未设置（兼容旧行为）。 */
  function readAddedAgents() {
    try { const raw = window.localStorage.getItem(PREF_KEYS.addedAgents); if (!raw) return null; const v = JSON.parse(raw); return Array.isArray(v) ? v : null; } catch { return null; }
  }
  function writeAddedAgents(ids) { try { window.localStorage.setItem(PREF_KEYS.addedAgents, JSON.stringify(Array.from(new Set(ids)))); } catch {} }
  function markAgentAdded(id) { if (!id) return; const cur = readAddedAgents() || []; if (!cur.includes(id)) { cur.push(id); writeAddedAgents(cur); } }
  /** 侧栏折叠态 / 宽度落到 DOM：boot() 与拖拽、⌘B 共用同一条路径。 */
  function applySidebarState(state) {
    const sb = document.querySelector('#sidebar');
    if (!sb) return;
    const next = state === 'rail' ? 'rail' : 'expanded';
    sb.dataset.state = next;
    const toggle = document.querySelector('#btnToggleSidebar');
    if (toggle) toggle.setAttribute('aria-expanded', String(next === 'expanded'));
  }
  function applySidebarWidth(px) {
    const w = clampSidebarWidth(px);
    document.documentElement.style.setProperty('--sidebar-w', w + 'px');
    return w;
  }
  function applySkin(skin) {
    // F18: auto=跟随系统；pref 存 dataset.skinPref，解析结果存 dataset.skin。
    const pref = skin === 'auto' || skin === 'daylight' || skin === 'midnight' ? skin : 'auto';
    const sysDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
    const next = pref === 'auto' ? (sysDark ? 'midnight' : 'daylight') : pref;
    document.documentElement.dataset.skinPref = pref;
    document.documentElement.dataset.skin = next;
    const sel = document.querySelector('#skinChoice');
    if (sel) sel.value = pref;
    return next;
  }
  // F18: 系统主题变化时 auto 用户实时跟随。
  const __sysSkinMq = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
  if (__sysSkinMq && typeof __sysSkinMq.addEventListener === 'function') {
    __sysSkinMq.addEventListener('change', () => {
      if (document.documentElement.dataset.skinPref === 'auto') applySkin('auto');
    });
  }
  /** 首次渲染前恢复：先落 DOM 再画 roster/faces，避免闪一下默认皮肤与宽度。 */
  function restorePrefs() {
    applySkin(readPref(PREF_KEYS.skin));
    const sb = document.querySelector('#sidebar');
    const state = readPref(PREF_KEYS.sidebarState) || (sb && sb.dataset.state) || 'expanded';
    applySidebarState(state);
    const savedW = readPref(PREF_KEYS.sidebarWidth);
    if (savedW != null && savedW !== '') applySidebarWidth(savedW);
  }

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
    // 状态徽标与相对时间仍留在 tooltip 里（折叠态行内看不到它们），徽标是追加而非替换：
    // 只替换 .row-meta 会把这个唯一的折叠态信息源删掉。
    const parts = [
      el('strong', '', row.querySelector('.row-title')?.textContent || row.dataset.id),
      el('span', '', row.querySelector('.row-sub')?.textContent || ''),
      el('span', '', row.querySelector('.row-meta')?.textContent || ''),
    ];
    const badge = row.querySelector('.row-badge');
    // 没有徽标就不追加空 span：rail-hover 是 flex column + gap，空节点会留一段空隙。
    if (badge) parts.push(el('span', 'rail-badge', badge.textContent));
    railHover.replaceChildren(...parts);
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
    logo.setAttribute('aria-label', agent.name + '，' + stateLabel(agent.status));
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

  /** 用户手动展开的聚合行 id：跨 renderRoster 重建保留（否则状态事件会把展开态顺手收掉）。 */
  const expandedIds = new Set();

  async function renderRoster(filter) {
    const q = (filter || '').toLowerCase();
    let all = window.shell ? [] : AGENTS;
    if (window.__ombData && window.__ombData.loadAgents) {
      try {
        const loaded = await window.__ombData.loadAgents();
        if (Array.isArray(loaded)) {
          if (window.shell || loaded.length) all = loaded;
          if (window.shell) rosterDataCache = loaded;
          clearDataError('roster');
        } else if (window.shell) {
          throw new Error('Agent 数据不可用');
        }
      } catch (err) {
        console.error('[omb] Agent 列表加载失败:', err);
        if (window.shell) {
          all = rosterDataCache || rosterCache;
          showDataError('Agent 数据加载失败，正在显示上次结果', 'roster');
        }
      }
    } else if (window.shell) {
      showDataError('Agent 数据桥不可用，正在显示上次结果', 'roster');
    }
    const list = all.filter(a => {
      const name = a.display_name || a.name || '';
      const sub = a.last_thread_title || a.sub || '';
      // F7：主页面只列已注册 / 正在工作 / 待你处理的 Agent，
      // 本机探测到但未添加的候选只在设置页出现（F2/F3）。
      // F7: main roster shows registered/active agents only; locally-detected but
      // unregistered ones stay as settings-page candidates (F2/F3).
      if (a.unregistered === true || a.registered === false) return false;
      // F19: 侧栏只列用户显式添加的 Agent；Hub 预置但从未添加的保持隐藏。
      const added = readAddedAgents();
      if (added && !(a.primary || a.role === 'quorum')) {
        const members = Array.isArray(a.members) ? a.members : [];
        if (!added.includes(a.id) && !members.some((m) => m && added.includes(m.id))) return false;
      }
      if (!q || name.toLowerCase().includes(q) || sub.toLowerCase().includes(q)) return true;
      return false;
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
        ageSec: a.last_event_age_s != null ? a.last_event_age_s : ageFromIso(a.state_since),
        stateMeta: STATE_META[a.state] || STATE_META.idle,
        color: ((window.__ombData && window.__ombData.COLOR) ? window.__ombData.COLOR[a.runtime || a.id] : '') || a.color || '#8e8e93',
        mark: ((window.__ombData && window.__ombData.MARK) ? window.__ombData.MARK[a.runtime || a.id] : '') || a.mark || '•',
        status: a.state || a.status,
        threads: a.open_threads || a.threads || 0,
        primary: a.primary || a.role === 'quorum',
        kind: a.kind,
      };
      const n = el('div', 'roster-row' + (item.kind === 'thread' ? ' thread-row' : '') + (item.id === selectedId ? ' selected' : ''));
      // members 是聚合路径下的原始 StatusAgent 数组；probe 兜底路径恒为单元素，
      // 所以 length > 1 才是「同厂商多实例」的准确判据。
      const subMembers = Array.isArray(a.members) ? a.members : [];
      const expandable = subMembers.length > 1;
      const expanded = expandable && expandedIds.has(a.id);
      if (expandable) {
        n.dataset.expandable = '1';
        n.classList.toggle('expanded', expanded);
        n.setAttribute('aria-expanded', String(expanded));
      }
      n.dataset.id = a.id;
      n.tabIndex = 0;
      n.setAttribute('role', 'button');
      n.setAttribute('aria-pressed', String(item.id === selectedId));
      n.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          // 键盘与鼠标走同一条路径（点行 = 进会话）。展开只由箭头负责，
          selectAgent(item.id, item.kind || (item.primary ? 'quorum' : 'agent'));
        }
      });
      n.appendChild(makeHud(item));
      const txt = el('div', 'row-text');
      txt.appendChild(el('div', 'row-title', item.name));
      txt.appendChild(el('div', 'row-sub', item.sub));
      // Agent 明确在等回复（后端 waiting_on_you）时才出徽标；未提供的行（线程行 / mock）
      // 该字段为 undefined，走 falsy 分支，不会误报。
      if (a.waiting_on_you) {
        const bd = el('span', 'row-badge', '待你回复');
        bd.setAttribute('data-kind', 'wait');
        bd.setAttribute('role', 'status');
        txt.appendChild(bd);
      }
      n.appendChild(txt);
      const meta = el('span', 'row-meta');
      // waiting 的文字徽标与「待你回复」语义重叠，合并成一个：等回复由 badge 承担，
      // 这里不再重复渲染「等你」。二者在 status 服务里严格等价（derive.go:114-115
      // 同一分支既 bump(StateWaiting) 又置 WaitingOnYou），所以不丢信息。
      // 但 mock / 探针行可能只有 state 没有 waiting_on_you，此时 badge 不出现，
      // 仍需文字兜底，否则整行会没有任何状态指示。
      const waitingByBadge = item.stateMeta.cls === 'st-waiting' && a.waiting_on_you === true;
      if (!waitingByBadge) meta.appendChild(el('span', 'row-state ' + item.stateMeta.cls, item.stateMeta.label));
      const rt = relTime(item.ageSec);
      if (rt) meta.appendChild(el('span', 'row-age', rt));
      n.appendChild(meta);
      // 箭头不能放进 .row-meta：showRailHover() 用 .row-meta 的 textContent 拼折叠态
      // tooltip，放进去会让气泡尾部多出一个「›」。改作独立兄弟节点，由 rail 规则隐藏。
      // 箭头是「展开成员」的唯一入口，必须自己可点（role=button + 键盘可达），
      // 且吞掉事件，否则会冒泡成父行的「进会话」。
      let chevron = null;
      if (expandable) {
        chevron = el('span', 'row-chevron');
        chevron.appendChild(icon('chevronRight', 12));
        chevron.setAttribute('role', 'button');
        chevron.setAttribute('aria-label', '展开成员');
        chevron.tabIndex = 0;
        n.appendChild(chevron);
      }
      // 成员清单：懒建（收起时不产生 DOM），且按当前 expanded 状态挂在行后。
      const mountSubmembers = () => {
        const stale = n.nextElementSibling;
        if (stale && stale.classList.contains('roster-submember')) stale.remove();
        if (!n.classList.contains('expanded')) return;
        const box = el('div', 'roster-submember');
        box.dataset.subOf = item.id;
        subMembers.forEach((m) => {
          // members 可能含空洞（探针路径回落的单成员会带 undefined），跳过而不是渲染空行。
          if (!m || !m.id) return;
          const line = el('div', 'roster-sub-line');
          line.dataset.subId = m.id;
          line.tabIndex = 0;
          line.setAttribute('role', 'button');
          line.appendChild(el('span', 'sub-name', m.display_name || m.id));
          // m 是聚合路径下的原始 StatusAgent，state 未经 omb-data 的 STATE 映射，
          // 但后端本身就只吐五值；stateLabel 内部对未知值回落到「空闲」，无需再映射一层。
          line.appendChild(el('span', 'sub-state', stateLabel(m.state || 'idle')));
          // 子行必须能进会话：父行的点击已被「展开/收起」占用，这里若不给出口，
          // 「点开看状态」就是死路——dsh-main 的桌面 pane 曾因此完全不可达。
          const enter = (ev) => {
            ev.stopPropagation(); // 否则冒泡到父行触发「进会话」
            selectAgent(m.id, 'agent');
          };
          line.addEventListener('click', enter);
          line.addEventListener('keydown', (ev) => {
            if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); enter(ev); }
          });
          box.appendChild(line);
        });
        n.after(box);
      };
      // 行的主身份是 Agent 本身，点击行 = 进会话（高频、与任何单实例行一致）；
      // 展开成员是低频的「看看有哪些实例」，交给专门的箭头。早先让整行点击变成展开，
      // 结果是 dsh-main 的桌面 pane 从一次点击退化成两次，属于可用性回退。
      const enterSession = () => selectAgent(item.id, item.kind || (item.primary ? 'quorum' : 'agent'));
      const toggleExpanded = () => {
        const open = n.classList.toggle('expanded');
        n.setAttribute('aria-expanded', String(open));
        if (open) expandedIds.add(item.id); else expandedIds.delete(item.id);
        if (open) mountSubmembers(); else {
          const stale = n.nextElementSibling;
          if (stale && stale.classList.contains('roster-submember')) stale.remove();
        }
      };
      n.addEventListener('click', enterSession);
      if (expandable && chevron) {
        const onToggle = (ev) => { ev.stopPropagation(); toggleExpanded(); };
        chevron.addEventListener('click', onToggle);
        chevron.addEventListener('keydown', (ev) => {
          if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); onToggle(ev); }
        });
        // 行上按 Enter/Space 仍是「进会话」，与点击一致；展开只走箭头。
        if (expanded) requestAnimationFrame(() => { if (n.isConnected) mountSubmembers(); });
      }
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
    updateStopButton();
    // 展开态是按行 id 记的，不是渲染出来的：状态事件每几秒就会整块重建 roster，
    // 只存在 DOM 上的展开态会被下一次刷新无声收起（用户眼里就是「点了没反应」）。
    expandedIds.forEach((id) => {
      if (!list.some((a) => a.id === id)) expandedIds.delete(id);
    });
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
      if (Array.isArray(live)) {
        threadMessageCache.set(threadId, live);
        clearDataError('thread');
        renderMessages(live);
      } else if (window.shell) {
        showThreadLoadError(threadId);
      } else {
        renderMessages(MOCK_MESSAGES);
      }
    } catch (err) {
      showThreadLoadError(threadId, err);
    }
  }

  function showThreadLoadError(threadId, err) {
    console.error('[omb] 线程消息加载失败:', err);
    const cached = threadMessageCache.get(threadId);
    if (cached) renderMessages(cached);
    showDataError('线程消息加载失败，正在显示上次结果', 'thread');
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
        if (Array.isArray(live)) { groupFallback = live; clearDataError('group'); renderMessages(live); }
        else if (window.shell) showDataError('群聊消息加载失败，正在显示上次结果', 'group');
      } catch (err) {
        console.error('[omb] 群聊消息加载失败:', err);
        showDataError('群聊消息加载失败，正在显示上次结果', 'group');
      }
    }
    else if (window.shell) showDataError('群聊消息桥不可用，正在显示上次结果', 'group');
  }

  async function selectAgent(id, kind) {
    selectedId = id;
    selectedKind = kind || (id === 'quorum' ? 'quorum' : 'agent');
    document.querySelectorAll('.roster-row').forEach(r => r.classList.toggle('selected', r.dataset.id === id));
    try {
      if (selectedKind === 'thread') { await showThread(id); return; }
      if (selectedKind === 'agent') {
        // 聚合父行的成员藏在 a.members 里、顶层只有父 id；点子成员时要在成员中查，
        // 否则回落成 {id, display_name:id} 会丢 runtime（CLI 路由失效）与 state。
        const agent = rosterCache.find(a => a.id === id)
          || rosterCache.flatMap(a => Array.isArray(a.members) ? a.members : []).find(m => m && m.id === id)
          || { id, display_name: id };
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

  /**
   * 取 Hub 里真正注册过的 Agent id 集合（含分组下的成员）。
   * 用 statusSnapshot 而不是 rosterCache：后者被侧栏的 F7/F19 过滤过，
   * 不能代表「已注册」。失败时回退到空集合，候选仍可点击。
   */
  async function fetchRegisteredIds(s) {
    const ids = new Set();
    try {
      // 注意用 shell.snapshot（Hub REST 快照），不是 statusSnapshot（那是状态服务专用，未注册 handler）
      const snap = typeof s.snapshot === 'function' ? await s.snapshot() : null;
      const list = snap && Array.isArray(snap.agents) ? snap.agents : [];
      list.forEach((a) => {
        if (!a) return;
        // 候选是运行时名（claude / opencode / pi），注册的是实例 id（claude-main / pi-consult）。
        // 两个都收进集合，才能判断「这个运行时是否已经有 Agent 接入」。
        if (a.id) ids.add(a.id);
        if (a.runtime) ids.add(a.runtime);
        if (Array.isArray(a.members)) {
          a.members.forEach((m) => { if (m && m.id) ids.add(m.id); if (m && m.runtime) ids.add(m.runtime); });
        }
      });
    } catch { /* 快照不可用时按「都未注册」处理，点击会走 addAgent 的真实校验 */ }
    return ids;
  }

  /** 把设置页候选注册成 Hub Agent；成功后就地刷新 roster 与候选列表。 */
  async function addCandidateAgent(candidate, btn) {
    const s = window.shell;
    const id = candidate && candidate.id;
    if (!id) return;
    if (!s || typeof s.addAgent !== 'function') {
      btn.disabled = true;
      btn.textContent = '需在壳内使用';
      return;
    }
    const prev = btn.textContent;
    btn.disabled = true;
    btn.textContent = '添加中…';
    try {
      const spec = {
        id: id,
        runtime: candidate.runtime || id,
        display_name: candidate.name || candidate.display_name || id,
        wake_mode: 'consult',
      };
      const r = await s.addAgent(spec);
      markAgentAdded(id);
      // F26: 展示 MCP 自动安装/刷新/复用/失败结果。
      const m = r && r.mcp;
      if (m && m.refreshed) {
        btn.textContent = '已添加 · MCP 已刷新';
        btn.title = m.file ? 'MCP 已更新凭证并写入 ' + m.file : 'MCP 接入已更新';
      } else if (m && m.installed) {
        btn.textContent = '已添加 · MCP 已装';
        btn.title = m.file ? 'MCP 已写入 ' + m.file : 'MCP 接入已写入运行时配置';
      } else if (m && m.reused) {
        btn.textContent = '已添加 · MCP 复用';
        btn.title = m.reason || '沿用已有 MCP 接入';
      } else if (m && m.error) {
        btn.textContent = '已添加 · MCP 失败';
        btn.title = 'MCP 写入失败：' + m.error;
        console.error('[omb] MCP 自动安装失败:', m.error);
      } else {
        btn.textContent = '已添加';
        btn.title = (m && m.reason) || '该运行时无需 MCP 接入';
      }
      await renderRoster(($('#sidebarSearch') || {}).value || '');
      renderFaces();
      const scan = $('#rescanHosts');
      if (scan) scan.click();
    } catch (err) {
      btn.disabled = false;
      btn.textContent = prev;
      console.error('[omb] 添加 Agent 失败:', err);
    }
  }

  /* ---- F5：操作型图标（取自 Astryx 语义图标集：wrench/search/copy/externalLink/viewColumns/menu/chevronRight） ---- */
  const ICON_PATHS = {
    wrench: 'M14.7 6.3a4 4 0 0 1-5.4 5.4L4 17v3h3l5.3-5.3a4 4 0 0 1 5.4-5.4l-2.1 2.1-1.4-1.4 2.1-2.1z',
    search: 'M10 4a6 6 0 1 0 3.5 10.9l4.3 4.3 1.4-1.4-4.3-4.3A6 6 0 0 0 10 4zm0 2a4 4 0 1 1 0 8 4 4 0 0 1 0-8z',
    copy: 'M8 3h9a1 1 0 0 1 1 1v9h-2V5H8V3zm-2 4h9a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1z',
    externalLink: 'M14 3h7v7h-2V6.4l-7.3 7.3-1.4-1.4L17.6 5H14V3zM5 5h5v2H7v10h10v-3h2v5H5V5z',
    viewColumns: 'M3 5h18v14H3V5zm2 2v10h4V7H5zm6 0v10h4V7h-4z',
    menu: 'M4 6h16v2H4V6zm0 5h16v2H4v-2zm0 5h16v2H4v-2z',
    chevronRight: 'M9 6l6 6-6 6-1.4-1.4L12.2 12 7.6 7.4 9 6z',
    // Astryx 语义名：close（关闭）、arrowUp（发送）、chevronDown（下拉）。
    close: 'M18 6L6 18M6 6l12 12',
    arrowUp: 'M12 19V5M5 12l7-7 7 7',
    chevronDown: 'M6 9l6 6 6-6',
  };

  /** 描边型图标（开放路径）：只给 fill 会闭合成零面积形状，必须 stroke。 */
  const STROKE_ICONS = new Set(['close', 'arrowUp', 'chevronDown']);

  /** 生成内联 SVG 图标；currentColor 跟随文字色，双皮肤自动适配。 */
  function icon(name, size) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('width', String(size || 16));
    svg.setAttribute('height', String(size || 16));
    const stroke = STROKE_ICONS.has(name);
    svg.setAttribute('fill', stroke ? 'none' : 'currentColor');
    if (stroke) {
      svg.setAttribute('stroke', 'currentColor');
      svg.setAttribute('stroke-width', '2');
      svg.setAttribute('stroke-linecap', 'round');
      svg.setAttribute('stroke-linejoin', 'round');
    }
    svg.setAttribute('aria-hidden', 'true');
    const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    p.setAttribute('d', ICON_PATHS[name] || ICON_PATHS.menu);
    svg.appendChild(p);
    return svg;
  }
  function renderFaces() {
    const box = $('#memberFaces');
    // 不要在此 disposeAllHudBots()：boot()/折叠/切肤都会在 renderRoster() 之后
    // 紧跟调用 renderFaces()，会把左侧栏刚挂好的活体 Bot 瞬间销毁。
    // Bot 生命周期统一由 renderRoster() 与 pagehide 管理。
    box.innerHTML = '';
    const members = rosterCache.filter((a) => !a.primary && a.role !== 'quorum').slice(0, 4);
    members.forEach((a, i) => {
      const f = el('span', 'member-face' + (a.state === 'busy' && i === 0 ? ' breathing' : ''));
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

  /** 判定「贴近底部」的统一阈值：按钮显隐与自动跟随共用，避免两套数打架。 */
  const NEAR_BOTTOM_PX = 96;

  /** 上次朗读过的消息条数：只在确实新增时更新 announcer，避免整段历史重读。 */
  let announcedCount = -1;

  /** ChatLayout：离开底部一定距离时显示「回到最新」。 */
  function syncScrollButton() {
    const scroller = $('#chatScroll');
    const btn = $('#scrollBottom');
    if (!scroller || !btn) return;
    // 输入框可长高（最多 120px），按钮贴着 dock 的实际高度走，别写死 96px 压住输入。
    const dock = $('#composerDock');
    if (dock) btn.style.bottom = Math.round(dock.getBoundingClientRect().height + 12) + 'px';
    const far = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight > NEAR_BOTTOM_PX;
    btn.hidden = !far;
  }

  /** ChatLayout：空会话给引导，而不是留一片空白。 */
  function buildChatEmpty() {
    const box = el('div', 'chat-empty');
    box.appendChild(el('p', 'chat-empty-title', '还没有消息'));
    box.appendChild(el('p', 'chat-empty-note', '这里是多 Agent 联合会诊频道：@ 某个 Agent 单独问，或直接描述任务让群主分诊派发。'));
    const hint = el('div', 'chat-empty-hint');
    const a = el('code', '', '@Agent');
    const b = el('code', '', '描述任务');
    hint.appendChild(a); hint.appendChild(b);
    box.appendChild(hint);
    return box;
  }

  function clearDataError(source) {
    if (source && dataErrorSource !== source) return;
    if (dataErrorEl) dataErrorEl.remove();
    dataErrorEl = null;
    dataErrorSource = '';
  }

  function showDataError(message, source = 'data') {
    const col = $('#chatColumn');
    if (!col) return;
    dataErrorSource = source;
    if (!dataErrorEl || !dataErrorEl.isConnected) {
      dataErrorEl = el('div', 'chat-empty');
      dataErrorEl.setAttribute('role', 'alert');
      dataErrorEl.dataset.kind = 'error';
      col.prepend(dataErrorEl);
    }
    dataErrorEl.textContent = message;
  }

  function renderMessages(list) {
    const scroller = $('#chatScroll');
    // 重建 DOM 会把 scrollTop 归 0，所以先存下来；贴近底部才跟随，否则原样恢复。
    const savedTop = scroller ? scroller.scrollTop : 0;
    const wasNear = scroller ? scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < NEAR_BOTTOM_PX : true;
    const col = must('#chatColumn'); col.innerHTML = '';
    const real = (list || []).filter((m) => m && m.type !== 'day');
    if (!real.length) {
      col.appendChild(buildChatEmpty());
      if (scroller) scroller.scrollTop = 0;
      announcedCount = 0;
      syncScrollButton();
      return;
    }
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
        const b = el('div', 'bubble ' + (m.type === 'bubble-user' ? 'user' : 'agent') + (m.joined ? ' joined' : ''));
        // Agent 气泡走安全 Markdown（代码块/列表/表格）；用户自己发的内容保持纯文本，
        // 避免「我输入的星号被当成语法」这种反直觉行为。
        if (m.type === 'bubble' && window.OmbMarkdown) window.OmbMarkdown.render(b, m.text);
        else b.textContent = String(m.text === undefined || m.text === null ? '' : m.text);
        col.appendChild(b); continue;
      }
      if (m.type === 'approval') {
        const c = el('div', 'approval-card');
        c.appendChild(el('h3', '', m.title)); c.appendChild(el('p', '', m.desc));
        // 真实闭环：选项/自定义答案都经 replyThread 回写 Hub；无 threadId 时回落群聊发送
        const submit = (answer) => {
          const s = window.shell;
          const threadId = m.threadId || currentThreadId;
          c.querySelectorAll('.approval-opt').forEach((b) => { b.disabled = true; });
          if (inp) inp.disabled = true;
          const done = (ok) => {
            const note = el('div', 'approval-done', ok ? '已提交：' + answer : '提交失败，请重试');
            c.appendChild(note);
            if (!ok) {
              // 失败不锁死：允许用户重试同一个决定
              c.querySelectorAll('.approval-opt').forEach((b) => { b.disabled = false; });
              if (inp) inp.disabled = false;
            }
          };
          if (s && threadId && typeof s.replyThread === 'function') {
            void Promise.resolve(s.replyThread(threadId, answer))
              .then(() => done(true))
              .catch((err) => { console.error('[omb] 审批提交失败:', err); done(false); });
          } else if (s && typeof s.sendGroupMessage === 'function') {
            void Promise.resolve(s.sendGroupMessage(answer))
              .then(() => done(true))
              .catch((err) => { console.error('[omb] 审批提交失败:', err); done(false); });
          } else {
            done(false);
          }
        };
        m.options.forEach((o, i) => {
          const row = el('button', 'approval-opt');
          row.type = 'button';
          row.appendChild(el('span', 'approval-key', String.fromCharCode(65 + i)));
          row.appendChild(el('span', '', o));
          row.addEventListener('click', () => submit(o));
          c.appendChild(row);
        });
        const inp = el('input', 'approval-input');
        inp.placeholder = '输入你自己的决定';
        inp.addEventListener('keydown', (e) => {
          // IME 组合期内不提交（中文输入法选字会误触回车）
          if (e.key === 'Enter' && !e.isComposing && !e.shiftKey) {
            e.preventDefault();
            const v = inp.value.trim();
            if (v) submit(v);
          }
        });
        c.appendChild(inp);
        col.appendChild(c); continue;
      }
    }
    // ChatLayout：贴近底部就跟随，否则恢复原位置——翻历史时不会被新消息拽走。
    if (scroller) scroller.scrollTop = wasNear ? scroller.scrollHeight : savedTop;
    syncScrollButton();
    if (real.length !== announcedCount) {
      announcedCount = real.length;
      const ann = $('#chatAnnouncer');
      const last = real[real.length - 1];
      const text = last ? String(last.text || '').trim() : '';
      if (ann && text) ann.textContent = text.slice(0, 240);
    }
  }

  async function openDrawer(m) {
    const drawer = $('#peerDrawer'), scrim = $('#drawerScrim');
    $('#drawerTitle').textContent = '会诊往来 · ' + ((m.text || '').slice(0, 24));
    const list = $('#drawerList'); list.innerHTML = '';
    let exchange = m.exchange || [];
    // 真实壳里 peer 行只带 threadId，没有 exchange；用 getThread 拉真实消息填抽屉。
    if (!exchange.length && m.threadId && window.shell && typeof window.shell.getThread === 'function') {
      try {
        const detail = await window.shell.getThread(m.threadId);
        const msgs = (detail && detail.messages) || [];
        exchange = msgs.map((msg) => ({
          from: msg.from === 'human' ? 'self' : 'peer',
          name: msg.from === 'human' ? '你' : (msg.from || 'Agent'),
          text: String(msg.text || ''),
        }));
      } catch (err) { console.error('[omb] 会诊抽屉加载线程失败:', err); }
    }
    exchange.forEach(line => {
      const li = el('li'); li.dataset.from = line.from === 'peer' ? 'peer' : 'self';
      li.appendChild(el('div', 'drawer-meta', line.name + ' · ' + (line.from === 'peer' ? '请求' : '回复')));
      const msg = el('div', 'drawer-msg');
      if (window.OmbMarkdown) window.OmbMarkdown.render(msg, line.text);
      else msg.textContent = String(line.text ?? '');
      li.appendChild(msg);
      list.appendChild(li);
    });
    drawer.hidden = false; scrim.hidden = false;
  }
  function closeDrawer() { $('#peerDrawer').hidden = true; $('#drawerScrim').hidden = true; }

  /* ---- 视图切换：会诊页 <-> Agent 原生视图 ---- */
  function showConsultation() {
    // 打开设置后点左侧 Quorum/Agent 必须真正切走，否则设置页仍盖在舞台上
    hideSettings();
    const native = $('#agentNativeView');
    if (native && !native.hidden) {
      native.hidden = true;
      if (window.__ombData && window.__ombData.closeNative) void window.__ombData.closeNative();
    }
    const scroll = $('#chatScroll');
    if (scroll) scroll.style.display = '';
    const dock = $('#composerDock');
    if (dock) dock.style.display = '';
  }

  /** 无原生 UI 时的页内详情卡（如实降级：说明为什么没有原生视图）。 */
  function renderDetail(agent, reason) {
    const box = $('#nativeDetail');
    if (!box) return;
    box.replaceChildren();
    const card = el('div', 'detail-card');
    card.appendChild(el('h3', '', agent.display_name || agent.id || 'Agent'));
    const rows = [
      ['类型', agent.runtime || agent.id || '—'],
      ['状态', stateLabel(agent.state)],
      ['进行中线程', String(agent.open_threads || agent.threads || 0)],
    ];
    for (const [k, v] of rows) {
      const r = el('div', 'detail-row');
      r.appendChild(el('span', 'k', k));
      r.appendChild(el('span', 'v', v));
      card.appendChild(r);
    }
    const notes = {
      'browser': '浏览器模式下无法唤起原生视图，请在 Electron 壳内使用。',
      'terminal-unsupported': '当前壳版本不支持默认终端唤起，请更新壳。',
      'no-terminal': '本机没有探测到可用的终端（Warp / iTerm2 / Ghostty / Wave / Terminal），请在设置页安装后重试。',
      'no-native-ui': '该 Agent 没有可唤起的原生界面（无头会诊 / 人类观察员）。',
    };
    card.appendChild(el('div', 'detail-note', notes[reason] || String(reason || '暂无可用原生视图。')));
    box.appendChild(card);
    box.hidden = false;
  }

  async function showAgentNative(agent) {
    // 同上：从设置页点 Agent 时先切走设置页
    hideSettings();
    const native = $('#agentNativeView');
    const scroll = $('#chatScroll'), dock = $('#composerDock');
    // 「回到最新」是并排的兄弟节点，不跟着聊天区隐藏就会浮在原生视图上。
    const jump = $('#scrollBottom');
    if (jump) jump.hidden = true;
    if (!native) return;
    // 必须 await：否则上一个视图的关闭 IPC 会和新视图的打开 IPC 竞争，
    // 把刚打开的 pane 状态擦掉（实测出现过 agentId=null / active=true 的竞态）
    if (window.__ombData && window.__ombData.closeNative) {
      try { await window.__ombData.closeNative(); } catch (err) { console.error('[omb] 关闭旧原生视图失败:', err); }
    }
    if (window.shell && window.shell.setWebPaneVisible) window.shell.setWebPaneVisible(false).catch(() => {});
    native.hidden = false;
    if (scroll) scroll.style.display = 'none';
    if (dock) dock.style.display = 'none';
    $('#nativeTitle').textContent = agent.display_name || agent.id;
    const meta = $('#nativeMeta');
    if (meta) meta.textContent = agent.runtime || '';
    for (const id of ['webPaneSlot', 'desktopPaneSlot', 'terminalPaneSlot', 'nativeDetail']) {
      const n = $('#' + id);
      if (n) n.hidden = true;
    }
    if (!(window.__ombData && window.__ombData.openAgentNative)) { renderDetail(agent, 'browser'); return; }
    const route = await window.__ombData.openAgentNative(agent);
    const badge = { cli: 'CLI', web: '网页', desktop: '桌面', terminal: '终端', detail: '详情' };
    $('#nativeBadge').textContent = badge[route.mode] || '详情';
    if (route.mode === 'terminal') {
      // 原生终端窗口由壳负责定位；本页只把槽位标为可见（供 setDesktopPaneBounds 取矩形）
      const slot = $('#terminalPaneSlot');
      if (slot) {
        slot.hidden = false;
        if (window.shell && window.shell.setDesktopPaneBounds) {
          const r = slot.getBoundingClientRect();
          window.shell.setDesktopPaneBounds({ x: r.x, y: r.y, width: r.width, height: r.height }).catch(() => {});
        }
      }
      if (meta) meta.textContent = '默认终端 · ' + (route.terminalId || 'warp');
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
        window.shell.openDesktopPane(route.desktopKey || agent.id, { x: r.x, y: r.y, width: r.width, height: r.height }).catch(() => {});
      }
      return;
    }
    $('#nativeDetail').hidden = false;
    renderDetail(agent, route.reason);
  }

  /* ---- T5b：顶栏真实联动（模型名 / 巡检 / 急停） ---- */
  function updateStopButton() {
    const btn = $('#btnStop');
    if (!btn) return;
    const busy = Array.isArray(rosterCache) && rosterCache.some((a) => a.state === 'busy' || a.state === 'waiting');
    btn.hidden = !busy;
  }

  async function refreshModelLabel() {
    const s = window.shell;
    const btn = $('#btnModel');
    if (!btn || !s || typeof s.getConfig !== 'function') return;
    try {
      const cfg = await s.getConfig();
      const model = cfg && cfg.quorum && cfg.quorum.model;
      if (model) btn.textContent = String(model);
    } catch { /* 保留占位文案 */ }
  }

  /* ---- T5a：OMB 设置视图（默认终端 / 群主模型 / 外观） ---- */
  function showSettings() {
    const view = $('#settingsView');
    if (!view) return;
    // 首次引导层是 z-index:40 的全屏覆盖层：不收起它会压在设置页上方吃掉所有点击
    // （表现为「点添加没反应」）。进设置页即视为跳过引导，并写标记不再打扰。
    const onboard = $('#onboardView');
    if (onboard && !onboard.hidden) {
      onboard.hidden = true;
      writePref('quorum.omb.onboarded', '1');
    }
    // 与切换 Agent 一致：先真正关掉原生视图，否则终端/桌面窗口会留在后台运行
    if (window.__ombData && window.__ombData.closeNative) {
      void window.__ombData.closeNative().catch((err) => console.error('[omb] 关闭原生视图失败:', err));
    }
    const native = $('#agentNativeView');
    if (native) native.hidden = true;
    const scroll = $('#chatScroll'), dock = $('#composerDock');
    if (scroll) scroll.style.display = 'none';
    if (dock) dock.style.display = 'none';
    const jump = $('#scrollBottom');
    if (jump) jump.hidden = true;
    view.hidden = false;
    void refreshSettings();
  }

  function hideSettings() {
    const view = $('#settingsView');
    if (view) view.hidden = true;
    const scroll = $('#chatScroll'), dock = $('#composerDock');
    if (scroll) scroll.style.display = '';
    if (dock) dock.style.display = '';
    // 聊天区回来了，按真实滚动位置恢复按钮显隐。
    syncScrollButton();
  }

  async function refreshSettings() {
    const s = window.shell;
    if (!s) return;
    // 终端清单（含 installed 探测）
    const list = $('#terminalList');
    if (list && typeof s.listTerminals === 'function') {
      try {
        const terminals = await s.listTerminals();
        let current = 'warp';
        if (typeof s.getHosts === 'function') {
          try { const h = await s.getHosts(); if (h && h.defaultTerminal) current = h.defaultTerminal; } catch { /* 探测不可用时保留默认 */ }
        }
        list.replaceChildren();
        // F21: 只列已安装终端，与下方提示一致。
        (terminals || []).filter((t) => t && t.installed !== false).forEach((t) => {
          const label = el('label', 'terminal-opt');
          const radio = el('input');
          radio.type = 'radio';
          radio.name = 'defaultTerminal';
          radio.value = t.id;
          radio.checked = t.id === current;
          // F21: 未安装项已过滤，无需禁用。
          radio.addEventListener('change', () => { void setDefaultTerminal(t.id); });
          label.appendChild(radio);
          label.appendChild(el('span', 't-name', t.name));
          label.appendChild(el('span', 't-state', ''));
          list.appendChild(label);
        });
      } catch (err) { console.error('[omb] 终端清单加载失败:', err); }
    }
    // 本机 Agent CLI 探测
    const probes = $('#probeList');
    if (probes && typeof s.getHosts === 'function') {
      try {
        const hosts = await s.getHosts();
        probes.replaceChildren();
        // 「已添加」必须查 Hub 的真实注册表：rosterCache 是侧栏过滤后的结果
        // （unregistered 已剔除、F19 未显式添加的也被剔除），拿它判断会把
        // 已注册的 Agent 误显示成「添加」，点了才报「Agent 已存在」。
        const registered = await fetchRegisteredIds(s);
        const candidates = Array.isArray(hosts.candidates) && hosts.candidates.length
          ? hosts.candidates
          : (hosts.agents || []).map((a) => ({ id: a.id, name: a.id, kind: 'cli', installed: a.installed, version: a.version }));
        // F17: 已安装优先展示；未安装折叠进「支持的 Agent」。
        const shown = [];
        const missing = [];
        candidates.forEach((c) => { (c.installed ? shown : missing).push(c); });
        shown.forEach((c) => {
          const li = el('li');
          const ico = el('span', 'p-icon');
          ico.setAttribute('aria-hidden', 'true');
          agentBrand(ico, c.id);
          li.appendChild(ico);
          li.appendChild(el('span', 'p-name', c.name || c.id));
          const kind = c.kind === 'desktop' ? '桌面应用' : '命令行';
          li.appendChild(el('span', 'p-version', c.version || kind));
          if (registered.has(c.id)) { li.appendChild(el('span', 'p-badge', '已添加')); probes.appendChild(li); return; }
          const btn = el('button', 'p-add', '添加');
          btn.type = 'button';
          btn.setAttribute('aria-label', '添加 ' + (c.name || c.id));
          btn.addEventListener('click', () => { void addCandidateAgent(c, btn); });
          li.appendChild(btn);
          probes.appendChild(li);
        });
        if (missing.length) probes.appendChild(buildAgentFold(missing));
      } catch { /* 探测清单不可用：老版本 Hub 无 /v1/hosts，静默留空 */}
    }
    // 群主开关与模型
    if (typeof s.getConfig === 'function') {
      try {
        const cfg = await s.getConfig();
        const box = $('#quorumEnabled');
        if (box) box.checked = !!(cfg && cfg.quorum && cfg.quorum.enabled);
        if (window.__ombFillLimits) window.__ombFillLimits(cfg && cfg.limits);
        const sel = $('#quorumModel');
        if (sel && typeof s.quorumModels === 'function') {
          // 后端 GET /v1/quorum/models 返回 { options: [{value,label}], current: {...} }。
          // options 来自 PI_PROVIDERS 默认模型；当前模型不在列表里时补一项，保留用户自定义值。
          const res = await s.quorumModels();
          const current = (res && res.current) || {};
          const cur = (cfg && cfg.quorum && cfg.quorum.model) || current.model || '';
          // F22: 跳过引导后不回填当前模型，显示空白起始态。
          const effectiveCur = readPref(PREF_KEYS.setupSkipped) === '1' ? '' : cur;
          // F16: 不预置静态大列表；只保留当前模型，其余靠 BaseURL 自动检测。
          sel.replaceChildren();
          const curOpt = el('option', '', effectiveCur || '填入 BaseURL 后自动检测');
          curOpt.value = effectiveCur || '';
          sel.appendChild(curOpt);
          if (effectiveCur) { sel.dataset.current = effectiveCur; }
          // 凭据行：BaseURL 回填真实值；API Key 只把掩码写进 placeholder，永不写 value。
          quorumSetup = current;
          const baseEl = $('#quorumBaseUrl');
          // 正在输入时不覆盖用户已敲的内容（后台刷新会由 SSE/配置变更触发）。
          if (baseEl && document.activeElement !== baseEl) baseEl.value = current.baseUrl || '';
          const keyEl = $('#quorumApiKey');
          if (keyEl) {
            keyEl.placeholder = current.apiKeyMask || '输入 API Key';
            if (document.activeElement !== keyEl) keyEl.value = '';
          }
          // F22: 跳过引导后不回填旧凭据，保持空白起始态。
          if (readPref(PREF_KEYS.setupSkipped) === '1') {
            if (baseEl) baseEl.value = '';
            if (keyEl) { keyEl.value = ''; keyEl.placeholder = '输入 API Key'; }
          }
          // F16: BaseURL/Key 输入后自动检测上游模型。
          if (!window.__ombQuorumDetectWired) {
            window.__ombQuorumDetectWired = true;
            let qTimer = 0;
            const qSched = () => {
              clearTimeout(qTimer);
              qTimer = setTimeout(() => {
                if (window.__ombDetectModels) void window.__ombDetectModels(($('#quorumBaseUrl') || {}).value, ($('#quorumApiKey') || {}).value, $('#quorumModel'), $('#quorumModelHint'));
              }, 600);
            };
            ['#quorumBaseUrl', '#quorumApiKey'].forEach((id2) => {
              const inp = $(id2);
              if (inp) inp.addEventListener('input', qSched);
            });
            if (baseEl && baseEl.value && window.__ombDetectModels) void window.__ombDetectModels(baseEl.value, ($('#quorumApiKey') || {}).value, $('#quorumModel'), $('#quorumModelHint'));
          }
        }
      } catch (err) { console.error('[omb] 配置读取失败:', err); }
    }
    const skin = $('#skinChoice');
    if (skin) skin.value = document.documentElement.dataset.skinPref || document.documentElement.dataset.skin || 'auto';
  }

  /**
   * 保存群主模型凭据。
   * API Key 留空 + 已有凭据时只更新其他字段：后端 writeQuorumModelSetup 把空 apiKey
   * 判为「API Key 不能为空」，整包提交必然失败；而明文 Key 前端从不持有（只有掩码），
   * 无法代填。所以沿用分支改走 POST /v1/quorum/config 只落模型——
   * 那是唯一能脱离 Key 单独写的字段；BaseURL 位于 models.json，必须与 Key 一起写，
   * 因此改了 BaseURL 却没重输 Key 时明确提示，而不是发一次注定失败的请求。
   */
  async function saveQuorumCredentials() {
    const s = window.shell;
    const status = $('#quorumModelStatus');
    const btn = $('#quorumSaveModel');
    const baseEl = $('#quorumBaseUrl'), keyEl = $('#quorumApiKey'), modelEl = $('#quorumModel');
    const say = (msg) => { if (status) status.textContent = msg; };
    if (!s || typeof s.saveQuorumModel !== 'function') { say('当前环境不支持保存凭据'); return; }
    const baseUrl = String((baseEl && baseEl.value) || '').trim();
    const typedKey = String((keyEl && keyEl.value) || '').trim();
    const model = String((modelEl && modelEl.value) || '').trim();
    say('');
    const stored = quorumSetup || {};
    const storedKey = Boolean(stored.apiKeyMask);
    if (!typedKey && storedKey) {
      if (baseUrl && baseUrl !== String(stored.baseUrl || '')) {
        say('改 BaseURL 需重新输入 API Key：已保存的 Key 只显示掩码，不回填明文');
        return;
      }
      if (!model) { say('请先选择模型'); return; }
      if (typeof s.setQuorumConfig !== 'function') { say('当前环境不支持只更新模型'); return; }
      if (btn) btn.disabled = true;
      try {
        await s.setQuorumConfig({ model });
        say('已保存模型 ' + model + '（沿用已保存的 API Key）');
        await refreshSettings();
        void refreshModelLabel();
      } catch (err) {
        say('保存失败：' + String((err && err.message) || err));
      } finally {
        if (btn) btn.disabled = false;
      }
      return;
    }
    if (!typedKey) { say('请输入 API Key'); return; }
    if (btn) btn.disabled = true;
    try {
      const res = await s.saveQuorumModel({ baseUrl, apiKey: typedKey, model });
      if (res && res.ok === false) throw new Error(res.error || '保存失败');
      // 成功后清空输入框：明文 Key 不再留在 DOM 里，掩码由 refreshSettings 重新拉取。
      if (keyEl) keyEl.value = '';
      say('已保存：' + ((res && res.model) || model || '（未命名模型）'));
      await refreshSettings();
      void refreshModelLabel();
    } catch (err) {
      say('保存失败：' + String((err && err.message) || err));
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  async function setDefaultTerminal(terminalId) {
    const s = window.shell;
    const status = $('#hostScanStatus');
    if (!s || typeof s.patchConfig !== 'function') {
      if (status) status.textContent = '当前环境不支持持久化';
      return;
    }
    try {
      await s.patchConfig({ shell: { defaultTerminal: terminalId } });
      if (status) status.textContent = '已切换默认终端：' + terminalId;
    } catch (err) {
      if (status) status.textContent = '切换失败：' + String((err && err.message) || err);
    }
  }

  async function send() {
    const input = must('#composerInput');
    const text = input.value.trim(); if (!text) return;
    const col = must('#chatColumn');
    const token = Symbol();
    const selectedKindAtSend = selectedKind;
    groupLoadToken = token;
    const optimistic = el('div', 'bubble user', text);
    col.appendChild(optimistic);
    input.value = ''; autoGrow(input);
    const scroller = $('#chatScroll');
    if (scroller) scroller.scrollTop = scroller.scrollHeight;
    try {
      const ok = await window.__ombData?.send?.(text);
      if (groupLoadToken !== token || currentThreadId !== null || selectedKind !== selectedKindAtSend) return;
      if (!ok) {
        input.value = text;
        autoGrow(input);
        optimistic.textContent = text + '（发送失败）';
        return;
      }
      if (window.__ombData && window.__ombData.loadMessages) {
        try {
          const live = await window.__ombData.loadMessages();
          if (groupLoadToken !== token || currentThreadId !== null || selectedKind !== selectedKindAtSend) return;
          if (Array.isArray(live)) { groupFallback = live; clearDataError('group'); renderMessages(live); }
          else if (window.shell) showDataError('群聊消息刷新失败，正在显示上次结果', 'group');
        } catch (err) {
          console.error('[omb] 群聊消息刷新失败:', err);
          showDataError('群聊消息刷新失败，正在显示上次结果', 'group');
        }
      }
    } catch (err) {
      console.error('[omb] 发送失败:', err);
      if (groupLoadToken === token && currentThreadId === null && selectedKind === selectedKindAtSend) {
        input.value = text;
        autoGrow(input);
        optimistic.textContent = text + '（发送失败）';
      }
    }
  }
  function autoGrow(t) { t.style.height = 'auto'; t.style.height = Math.min(120, t.scrollHeight) + 'px'; }

  /* ---- 输入框 @Agent 提及浮层 ---- */
  const mention = { open: false, items: [], index: 0, start: -1 };

  /** 取光标前是否处在「@ 开头/空格后」的提及上下文；返回 @ 的下标或 -1。 */
  function mentionStart(input) {
    const caret = input.selectionStart ?? 0;
    const before = input.value.slice(0, caret);
    // 只认最后一个 @，且它必须在行首或空白之后，避免把邮箱里的 @ 当成提及。
    const at = before.lastIndexOf('@');
    if (at < 0) return -1;
    const prev = at === 0 ? '' : before.charAt(at - 1);
    if (prev && !/\s/.test(prev)) return -1;
    if (/\s/.test(before.slice(at + 1))) return -1;
    return at;
  }

  function mentionCandidates(query) {
    const q = String(query || '').toLowerCase();
    const all = [{ id: 'quorum', name: 'Quorum', primary: true }];
    (rosterCache || []).forEach((a) => {
      if (!a || !a.id || a.kind === 'thread') return;
      if (a.id === 'quorum' || a.primary) return;
      if (a.role === 'quorum') return;
      all.push(a);
    });
    if (!q) return all;
    // 先按 id / 显示名前缀匹配；没命中再退回落成全量，避免用户敲错就什么都选不了。
    const hit = all.filter((a) => {
      const id = String(a.id || '').toLowerCase();
      const nm = String(a.display_name || a.name || '').toLowerCase();
      return id.startsWith(q) || nm.startsWith(q) || id.includes(q) || nm.includes(q);
    });
    return hit.length ? hit : all;
  }

  function closeMention() {
    mention.open = false;
    mention.items = [];
    mention.index = 0;
    mention.start = -1;
    const menu = $('#mentionMenu');
    if (menu) { menu.hidden = true; menu.replaceChildren(); }
  }

  function updateMention(input) {
    const at = mentionStart(input);
    if (at < 0) { closeMention(); return; }
    const caret = input.selectionStart ?? 0;
    const query = input.value.slice(at + 1, caret);
    const items = mentionCandidates(query);
    if (!items.length) { closeMention(); return; }
    mention.open = true;
    mention.items = items;
    mention.start = at;
    if (mention.index >= items.length) mention.index = 0;
    renderMentionMenu(items, mention.index);
  }

  function renderMentionMenu(items, active) {
    const menu = $('#mentionMenu');
    if (!menu) return;
    menu.replaceChildren();
    items.forEach((a, i) => {
      const row = el('button', 'mention-item' + (i === active ? ' active' : ''));
      row.type = 'button';
      row.setAttribute('role', 'option');
      row.setAttribute('aria-selected', String(i === active));
      const av = el('span', 'mention-avatar');
      const source = a.vendor || a.runtime || a.color || 'generic';
      if (window.OMBBrand && source !== 'generic') void window.OMBBrand.renderBrand(av, source, a.name || a.display_name || a.id);
      row.appendChild(av);
      row.appendChild(el('span', 'mention-name', a.display_name || a.name || a.id));
      row.appendChild(el('span', 'mention-id', '@' + a.id));
      // mousedown 而非 click：click 前 blur 会先关掉菜单。
      row.addEventListener('mousedown', (e) => { e.preventDefault(); insertMention(a.id); });
      menu.appendChild(row);
    });
    menu.hidden = false;
  }

  /** F12：textarea 的 :focus-visible 鼠标点击也会命中，按最近一次输入方式标记根节点，
      键盘才画高亮环，鼠标只留圆角收敛（键鼠混合使用时下次按键即可恢复环）。 */
  function bindFocusModality() {
    const root = document.documentElement;
    const paint = (modality) => { root.dataset.focusModality = modality; };
    // 只认 Tab：鼠标点进输入框后继续打字，不应把高亮环又带回来。
    document.addEventListener('mousedown', () => paint('pointer'), true);
    document.addEventListener('keydown', (e) => { if (e.key === 'Tab') paint('key'); }, true);
  }

  function closePlusMenu(restoreFocus) {
    const btn = $('#btnPlus'), menu = $('#plusMenu');
    if (!btn || !menu || menu.hidden) return;
    menu.hidden = true;
    btn.setAttribute('aria-expanded', 'false');
    if (restoreFocus) btn.focus();
  }

  function insertPlusTemplate(kind) {
    const input = $('#composerInput');
    if (!input) return;
    const templates = {
      mention: '@',
      code: String.fromCharCode(96,96,96,10) + '代码' + String.fromCharCode(10,96,96,96),
      checklist: '- [ ] 待办 1' + String.fromCharCode(10) + '- [ ] 待办 2',
    };
    const text = templates[kind];
    if (!text) return;
    const start = input.selectionStart ?? input.value.length;
    const end = input.selectionEnd ?? start;
    const before = input.value.slice(0, start);
    const after = input.value.slice(end);
    input.value = before + text + after;
    closePlusMenu(false);
    input.focus();
    const caret = start + (kind === 'code' ? 4 : kind === 'checklist' ? 6 : text.length);
    try { input.setSelectionRange(caret, caret); } catch { /* 不支持的宿主 */ }
    autoGrow(input);
    // 程序改 value 不会触发 input：补一发，@ 模板才会唤出提及菜单。
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }

  function bindPlusMenu() {
    const btn = $('#btnPlus'), menu = $('#plusMenu');
    if (!btn || !menu) return;
    btn.addEventListener('click', () => {
      const open = menu.hidden;
      menu.hidden = !open;
      btn.setAttribute('aria-expanded', String(open));
      if (open) {
        closeMention();
        const first = menu.querySelector('.plus-item');
        if (first) first.focus();
      }
    });
    menu.querySelectorAll('.plus-item').forEach((item) => {
      item.addEventListener('click', () => insertPlusTemplate(item.dataset.insert));
    });
    btn.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !menu.hidden) { e.preventDefault(); closePlusMenu(true); }
    });
    menu.addEventListener('keydown', (e) => {
      const items = Array.from(menu.querySelectorAll('.plus-item'));
      const i = items.indexOf(document.activeElement);
      if (e.key === 'Escape') { e.preventDefault(); closePlusMenu(true); }
      else if (e.key === 'ArrowDown') { e.preventDefault(); items[(i + 1) % items.length]?.focus(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); items[(i - 1 + items.length) % items.length]?.focus(); }
    });
    menu.addEventListener('focusout', (e) => {
      if (!menu.contains(e.relatedTarget) && e.relatedTarget !== btn) closePlusMenu(false);
    });
  }

  function insertMention(id) {
    const input = $('#composerInput');
    if (!input) return;
    const caret = input.selectionStart ?? input.value.length;
    const at = mention.start >= 0 ? mention.start : mentionStart(input);
    if (at < 0) { closeMention(); return; }
    const before = input.value.slice(0, at);
    const after = input.value.slice(caret);
    input.value = before + '@' + id + ' ' + after;
    const pos = before.length + id.length + 2;
    closeMention();
    input.focus();
    try { input.setSelectionRange(pos, pos); } catch { /* 不支持的宿主 */ }
    autoGrow(input);
  }

  /** 菜单打开时接管上下键/回车/Tab/Esc；返回 true 表示已处理。 */
  function handleMentionKey(e) {
    // 光标横移/跳转后 mention.start 会失真，继续插入会把文本插到错误位置（甚至重复）。
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === 'Home' || e.key === 'End') {
      closeMention();
      return false;
    }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const n = mention.items.length;
      if (!n) return true;
      mention.index = (mention.index + (e.key === 'ArrowDown' ? 1 : -1) + n) % n;
      renderMentionMenu(mention.items, mention.index);
      return true;
    }
    if (e.key === 'Enter' || e.key === 'Tab') {
      const pick = mention.items[mention.index];
      if (!pick) return false;
      e.preventDefault();
      insertMention(pick.id);
      return true;
    }
    if (e.key === 'Escape') { e.preventDefault(); closeMention(); return true; }
    return false;
  }

  /** F24: 在候选卡左侧渲染官方品牌 Logo（异步，失败保留文字兜底）。 */
  function agentBrand(host, id) {
    if (!host) return;
    const key = (window.OMBBrand && window.OMBBrand.sourceKey) ? window.OMBBrand.sourceKey(id) : id;
    if (window.OMBBrand && typeof window.OMBBrand.renderBrand === 'function') void window.OMBBrand.renderBrand(host, key, id);
  }

  /** F16: 拉上游模型清单填 select（走壳 IPC，renderer 不持 Key）。 */
  async function detectUpstreamModels(baseUrl, apiKey, sel, statusEl) {
    if (!sel) return;
    let base = String(baseUrl || '').trim();
    while (base.endsWith('/')) base = base.slice(0, -1);
    if (!base) {
      sel.replaceChildren();
      const opt0 = el('option', '', '填入 BaseURL 后自动检测');
      opt0.value = '';
      sel.appendChild(opt0);
      if (statusEl) statusEl.textContent = '';
      return;
    }
    if (!String(apiKey || '').trim()) {
      sel.replaceChildren();
      const optK = el('option', '', '填入 API Key 后自动检测');
      optK.value = '';
      sel.appendChild(optK);
      if (statusEl) statusEl.textContent = '填入 API Key 后自动检测模型';
      return;
    }
    if (statusEl) statusEl.textContent = '正在检测上游模型…';
    const sh = window.shell;
    try {
      let ids = [];
      if (sh && typeof sh.fetchUpstreamModels === 'function') {
        ids = await sh.fetchUpstreamModels(base, String(apiKey || '').trim());
      }
      sel.replaceChildren();
      if (!ids.length) {
        const opt1 = el('option', '', '未检测到模型');
        opt1.value = '';
        sel.appendChild(opt1);
        if (statusEl) statusEl.textContent = '未检测到模型';
        return;
      }
      ids.forEach((id) => {
        const opt2 = el('option', '', id);
        opt2.value = id;
        sel.appendChild(opt2);
      });
      if (statusEl) statusEl.textContent = '已检测到 ' + ids.length + ' 个模型';
    } catch (err) {
      sel.replaceChildren();
      const opt3 = el('option', '', '检测失败，可手动输入');
      opt3.value = '';
      sel.appendChild(opt3);
      if (statusEl) statusEl.textContent = '检测失败：' + String((err && err.message) || err);
    }
  }
  window.__ombDetectModels = detectUpstreamModels;

  /** F17: 未安装候选折叠成「支持的 Agent」。 */
  function buildAgentFold(items) {
    const wrap = el('li', 'probe-fold');
    const head = el('button', 'probe-fold-head');
    head.type = 'button';
    head.setAttribute('aria-expanded', 'false');
    head.appendChild(el('span', 'probe-fold-title', '支持的 Agent'));
    head.appendChild(el('span', 'probe-fold-count', String(items.length)));
    head.appendChild(icon('chevronRight', 14));
    const body = el('ul', 'probe-list probe-fold-body');
    body.hidden = true;
    items.forEach((c) => {
      const li = el('li');
      const ico3 = el('span', 'p-icon');
      ico3.setAttribute('aria-hidden', 'true');
      agentBrand(ico3, c.id);
      li.appendChild(ico3);
      li.appendChild(el('span', 'p-name', c.name || c.id));
      li.appendChild(el('span', 'p-version', c.kind === 'desktop' ? '桌面应用' : (c.version || '命令行')));
      li.appendChild(el('span', 'p-badge', '未安装'));
      body.appendChild(li);
    });
    head.addEventListener('click', () => {
      const willOpen = body.hidden;
      body.hidden = !willOpen;
      head.setAttribute('aria-expanded', String(willOpen));
      const svg2 = head.querySelector('svg');
      if (svg2) svg2.style.transform = willOpen ? 'rotate(90deg)' : '';
    });
    wrap.appendChild(head);
    wrap.appendChild(body);
    return wrap;
  }

  function bind() {
    $('#btnToggleSidebar').addEventListener('click', () => {
      const sb = $('#sidebar');
      const next = sb.dataset.state === 'rail' ? 'expanded' : 'rail';
      applySidebarState(next);
      writePref(PREF_KEYS.sidebarState, next);
      hideRailHover();
      void renderRoster(($('#sidebarSearch') || {}).value || '');
      renderFaces();
    });
    document.addEventListener('keydown', (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'b') {
        e.preventDefault(); $('#btnToggleSidebar').click();
      }
      if (e.key === 'Escape' && !$('#peerDrawer').hidden) closeDrawer();
      if (e.key === 'Escape' && !$('#settingsView').hidden) hideSettings();
    });
    let rosterTimer = null;
    $('#sidebarSearch').addEventListener('input', (e) => {
      if (rosterTimer) clearTimeout(rosterTimer);
      rosterTimer = setTimeout(() => { rosterTimer = null; void renderRoster(e.target.value); }, 150);
    });
    $('#drawerClose').addEventListener('click', closeDrawer);
    $('#drawerScrim').addEventListener('click', closeDrawer);
    const settingsBtn = $('#btnSettings'), terminalsBtn = $('#btnTerminals');
    if (settingsBtn) settingsBtn.addEventListener('click', () => showSettings());
    if (terminalsBtn) terminalsBtn.addEventListener('click', () => showSettings());

    // 原生槽位的矩形是 renderer 算的：窗口尺寸/全屏/侧栏折叠后必须重报，
    // 否则 WebContentsView 会停在旧坐标，被主页面盖住看起来像「点了没反应」。
    const resyncPaneBounds = () => {
      const sh = window.shell;
      if (!sh) return;
      const report = (sel, fn) => {
        const slot = $(sel);
        if (!slot || slot.hidden || typeof sh[fn] !== 'function') return;
        const r = slot.getBoundingClientRect();
        void sh[fn]({ x: r.x, y: r.y, width: r.width, height: r.height }).catch(() => {});
      };
      report('#webPaneSlot', 'setWebPaneBounds');
      report('#desktopPaneSlot', 'setDesktopPaneBounds');
      report('#terminalPaneSlot', 'setDesktopPaneBounds');
    };
    // 两个来源（窗口 resize 与槽位尺寸变化）合并到一帧，避免拖拽时每次事件都发 IPC。
    let resyncQueued = false;
    const scheduleResync = () => {
      if (resyncQueued) return;
      resyncQueued = true;
      requestAnimationFrame(() => { resyncQueued = false; resyncPaneBounds(); });
    };
    window.addEventListener('resize', scheduleResync);
    if (typeof ResizeObserver === 'function') {
      const ro = new ResizeObserver(scheduleResync);
      ['#webPaneSlot', '#desktopPaneSlot', '#terminalPaneSlot'].forEach((sel) => {
        const slot = $(sel);
        if (slot) ro.observe(slot);
      });
    }

    // ChatLayout：滚动位置驱动「回到最新」，点击平滑回到底部。
    const chatScrollEl = $('#chatScroll');
    const scrollBottomBtn = $('#scrollBottom');
    if (chatScrollEl) {
      chatScrollEl.addEventListener('scroll', syncScrollButton, { passive: true });
      window.addEventListener('resize', syncScrollButton);
    }
    if (scrollBottomBtn && chatScrollEl) {
      scrollBottomBtn.addEventListener('click', () => {
        chatScrollEl.scrollTo({ top: chatScrollEl.scrollHeight, behavior: 'smooth' });
      });
    }
    const rescan = $('#rescanHosts');
    if (rescan) rescan.addEventListener('click', () => {
      const st = $('#hostScanStatus');
      if (st) st.textContent = '正在扫描…';
      void refreshSettings()
        .then(() => { if (st) st.textContent = '扫描完成'; })
        .catch((err) => { if (st) st.textContent = '扫描失败'; console.error('[omb] 重新扫描失败:', err); });
    });
    const skinSel = $('#skinChoice');
    if (skinSel) skinSel.addEventListener('change', () => {
      applySkin(skinSel.value);
      // 存原始偏好（auto/daylight/midnight），不能存解析后的固定皮肤：
      // 否则选「跟随系统」会被固化成当前明暗，系统切换后不再跟随。
      writePref(PREF_KEYS.skin, skinSel.value);
      void renderRoster(($('#sidebarSearch') || {}).value || '');
      renderFaces();
    });
    const saveBtn = $('#quorumSaveModel');
    if (saveBtn) saveBtn.addEventListener('click', () => { void saveQuorumCredentials(); });
    // 掩码提示随输入切换：用户重输 Key 后，说明文字不该还挂着「沿用已保存的 Key」。
    const keyInput = $('#quorumApiKey');
    if (keyInput) keyInput.addEventListener('input', () => {
      const hint = $('#quorumApiKeyHint');
      if (!hint) return;
      hint.textContent = keyInput.value
        ? '将用这次输入的新 Key 覆盖已保存的凭据。'
        : '只显示掩码，不回填明文；留空表示沿用已保存的 Key，此时只能改模型。';
    });
    const qEnabled = $('#quorumEnabled');
    if (qEnabled) qEnabled.addEventListener('change', () => {
      // 后端 PATCH /v1/config 只处理 body.shell，body.quorum 会被忽略；
      // 群主开关必须走 POST /v1/quorum/config（壳桥 setQuorumConfig）。
      const s2 = window.shell;
      if (s2 && typeof s2.setQuorumConfig === 'function') {
        void Promise.resolve(s2.setQuorumConfig({ enabled: qEnabled.checked }))
          .then(() => refreshSettings())
          .catch((err) => console.error('[omb] 群主开关持久化失败:', err));
      }
    });
    const qModel = $('#quorumModel');
    if (qModel) qModel.addEventListener('change', () => {
      const s3 = window.shell;
      const model = String(qModel.value || '').trim();
      if (!model || !s3 || typeof s3.setQuorumConfig !== 'function') return;
      // 只改模型名走 setQuorumConfig（保存完整凭据是另一条路径）；
      // 成功后同步顶栏文案，避免显示旧模型。
      void Promise.resolve(s3.setQuorumConfig({ model: model }))
        .then(() => { void refreshModelLabel(); })
        .catch((err) => console.error('[omb] 模型持久化失败:', err));
    });
    const stopBtn = $('#btnStop');
    if (stopBtn) stopBtn.addEventListener('click', () => {
      const s = window.shell;
      if (s && typeof s.emergencyStop === 'function') {
        stopBtn.textContent = '停止中…';
        void Promise.resolve(s.emergencyStop()).then(() => {
          stopBtn.textContent = '■ 急停';
          updateStopButton();
          void renderRoster(($('#sidebarSearch') || {}).value || '');
        }).catch((err) => { stopBtn.textContent = '■ 急停'; console.error('[omb] 急停失败:', err); });
      }
    });
    const inspectBtn = $('#btnInspect');
    if (inspectBtn) inspectBtn.addEventListener('click', () => {
      const s = window.shell;
      if (s && typeof s.quorumReview === 'function') {
        inspectBtn.textContent = '巡检中…';
        void Promise.resolve(s.quorumReview()).then(() => { inspectBtn.textContent = '巡检'; })
          .catch((err) => { inspectBtn.textContent = '巡检'; console.error('[omb] 巡检失败:', err); });
      }
    });
    void refreshModelLabel();
    const chipClose = $('#threadChipClose');
    if (chipClose) chipClose.addEventListener('click', () => { void selectAgent('quorum', 'quorum'); });
    const back = $('#nativeBack'), close = $('#nativeClose');
    if (back) back.addEventListener('click', () => { void selectAgent('quorum', 'quorum'); });
    if (close) close.addEventListener('click', () => { void selectAgent('quorum', 'quorum'); });
    if (!window.__ombResizeBound) {
    window.__ombResizeBound = true;
    window.addEventListener('resize', () => {
      if ($('#agentNativeView') && $('#agentNativeView').hidden) return;
      if (window.shell && window.shell.setWebPaneBounds) {
        const slot = $('#webPaneSlot');
        if (slot && !slot.hidden) {
          const r = slot.getBoundingClientRect();
          window.shell.setWebPaneBounds({ x: r.x, y: r.y, width: r.width, height: r.height }).catch(() => {});
        }
      }
      // 终端与桌面贴合：舞台尺寸变化时同步把原生窗口挪到新矩形
      if (window.shell && window.shell.setDesktopPaneBounds) {
        for (const id of ['terminalPaneSlot', 'desktopPaneSlot']) {
          const slot = $('#' + id);
          if (slot && !slot.hidden) {
            const r = slot.getBoundingClientRect();
            window.shell.setDesktopPaneBounds({ x: r.x, y: r.y, width: r.width, height: r.height }).catch(() => {});
          }
        }
      }
    });
    }
    $('#composerInput').addEventListener('input', (e) => { autoGrow(e.target); updateMention(e.target); });
    $('#composerInput').addEventListener('keydown', (e) => {
      // 中文输入法选字时不能触发提及菜单或发送，否则回车会被抢走。
      if (e.isComposing) return;
      if (mention.open && handleMentionKey(e)) return;
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); }
    });
    $('#composerInput').addEventListener('blur', () => closeMention());
    bindFocusModality();
    bindPlusMenu();
    // F4：设置页候选列表 / 图标布局切换，偏好持久化。
    const layoutBtn = $('#probeLayout');
    const probeList = $('#probeList');
    const applyProbeLayout = (mode) => {
      const next = mode === 'grid' ? 'grid' : 'list';
      if (probeList) probeList.dataset.layout = next;
      if (layoutBtn) {
        layoutBtn.setAttribute('aria-pressed', String(next === 'grid'));
        layoutBtn.textContent = next === 'grid' ? '列表布局' : '图标布局';
      }
      writePref('quorum.omb.probeLayout', next);
    };
    if (layoutBtn) {
      applyProbeLayout(readPref('quorum.omb.probeLayout') || 'list');
      layoutBtn.addEventListener('click', () => {
        applyProbeLayout(probeList && probeList.dataset.layout === 'grid' ? 'list' : 'grid');
      });
    }

    // F11：运行限制（limits）读写。后端 PATCH /v1/config 只处理 shell，所以这里走 getConfig + 写 hub.json 的方式不可行；
    // 当前只做读取展示与前端校验，保存走 shell.setLimits（已在 preload 暴露）。
    const limitIds = ['limitHops','limitTimeout','limitRate','limitBudget'];
    const fillLimits = (limits) => {
      if (!limits) return;
      const map = { limitHops: limits.maxHops, limitTimeout: limits.consultTimeoutS, limitRate: limits.ratePerMin, limitBudget: limits.budgetTokens };
      limitIds.forEach((id) => {
        const node = $('#' + id);
        if (node && map[id] != null && !node.matches(':focus')) node.value = String(map[id]);
      });
    };
    const saveLimitsBtn = $('#saveLimits');
    if (saveLimitsBtn) {
      saveLimitsBtn.addEventListener('click', async () => {
        const status = $('#limitsStatus');
        const sh = window.shell;
        if (!sh || typeof sh.setLimits !== 'function') {
          if (status) status.textContent = '需在壳内使用';
          return;
        }
        const patch = {
          maxHops: Number(($('#limitHops') || {}).value),
          consultTimeoutS: Number(($('#limitTimeout') || {}).value),
          ratePerMin: Number(($('#limitRate') || {}).value),
          budgetTokens: Number(($('#limitBudget') || {}).value),
        };
        if (status) status.textContent = '保存中…';
        try {
          const r = await sh.setLimits(patch);
          fillLimits(r && r.limits);
          if (status) status.textContent = '已保存并生效';
        } catch (err) {
          if (status) status.textContent = '保存失败：' + String((err && err.message) || err);
        }
      });
    }
    window.__ombFillLimits = fillLimits;

    // F1：清理历史数据（范围显式，二次确认）。
    const purgeBtn = $('#purgeRun');
    if (purgeBtn) {
      purgeBtn.addEventListener('click', async () => {
        const status = $('#purgeStatus');
        const scope = {
          messages: !!($('#purgeMessages') || {}).checked,
          threads: !!($('#purgeThreads') || {}).checked,
          delegations: !!($('#purgeDelegations') || {}).checked,
          events: !!($('#purgeEvents') || {}).checked,
        };
        if (!scope.messages && !scope.threads && !scope.delegations && !scope.events) {
          if (status) status.textContent = '请先勾选要清理的数据';
          return;
        }
        const sh = window.shell;
        if (!sh || typeof sh.purgeHistory !== 'function') {
          if (status) status.textContent = '需在壳内使用';
          return;
        }
        if (status) status.textContent = '清理中…';
        try {
          const r = await sh.purgeHistory(scope);
          const d = (r && r.done) || {};
          if (status) status.textContent = '已清理：消息 ' + (d.messages || 0) + ' · 线程 ' + (d.threads || 0) + ' · 委派 ' + (d.delegations || 0) + ' · 事件 ' + (d.events || 0);
          await renderRoster(($('#sidebarSearch') || {}).value || '');
          renderFaces();
        } catch (err) {
          if (status) status.textContent = '清理失败：' + String((err && err.message) || err);
        }
      });
    }

    // 恢复出厂：破坏性操作，先二次确认；确认文案说明保留什么、清什么。
    const factoryBtn = $('#factoryResetRun');
    if (factoryBtn) {
      factoryBtn.addEventListener('click', async () => {
        const status = $('#factoryResetStatus');
        const keepAgents = !!($('#factoryKeepAgents') || {}).checked;
        const sh = window.shell;
        if (!sh || typeof sh.factoryReset !== 'function') {
          if (status) status.textContent = '需在壳内使用';
          return;
        }
        const ok = window.confirm(
          '确定恢复出厂设置？\n\n将清空：消息、线程、委派任务单、事件日志\n将重置：群主配置、运行限制、外观偏好\n' +
          (keepAgents ? '将保留：已接入的 Agent 与模型凭据' : '将清空：已接入的 Agent（需重新接入）') +
          '\n\n此操作不可撤销。'
        );
        if (!ok) {
          if (status) status.textContent = '已取消';
          return;
        }
        if (status) status.textContent = '恢复中…';
        try {
          const r = await sh.factoryReset({ keepAgents });
          const d = (r && r.done) || {};
          if (status) {
            status.textContent = '已恢复出厂：消息 ' + (d.messages || 0) + ' · 线程 ' + (d.threads || 0) +
              ' · 委派 ' + (d.delegations || 0) + ' · 事件 ' + (d.events || 0) +
              ' · 保留 Agent ' + (r && typeof r.keptAgents === 'number' ? r.keptAgents : 0) + ' 个';
          }
          // 配置段已被重置：重拉设置与名册，界面不能留着旧值。
          await refreshSettings();
          await renderRoster(($('#sidebarSearch') || {}).value || '');
          renderFaces();
        } catch (err) {
          if (status) status.textContent = '恢复失败：' + String((err && err.message) || err);
        }
      });
    }

    // F8：首次启动引导。完成或跳过写 localStorage 标记，后续不再打扰。
    const ONBOARD_KEY = 'quorum.omb.onboarded';
    const onboardView = $('#onboardView');
    const closeOnboard = () => {
      if (onboardView) onboardView.hidden = true;
      writePref(ONBOARD_KEY, '1');
    };
    if (onboardView && readPref(ONBOARD_KEY) !== '1') {
      onboardView.hidden = false;
      // 预填当前模型与终端候选
      void (async () => {
        const sh = window.shell;
        if (!sh) return;
        try {
          if (typeof sh.quorumModels === 'function') {
            const res = await sh.quorumModels();
            const sel = $('#obModel');
            const cur = (res && res.current && res.current.model) || '';
            if (sel) {
              sel.replaceChildren();
              const curOpt = el('option', '', cur || '填入 BaseURL 后自动检测');
              curOpt.value = cur || '';
              sel.appendChild(curOpt);
            }
            const bu = $('#obBaseUrl');
            if (bu && res && res.current && res.current.baseUrl && readPref(PREF_KEYS.setupSkipped) !== '1') bu.value = res.current.baseUrl;
            // F16: BaseURL 已有值 → 立即检测；输入时防抖重测。
            if (bu && bu.value && window.__ombDetectModels) void window.__ombDetectModels(bu.value, ($('#obApiKey') || {}).value, $('#obModel'), $('#obStatus'));
            const obKeyInp = $('#obApiKey');
            let obTimer = 0;
            const obSched = () => {
              clearTimeout(obTimer);
              obTimer = setTimeout(() => {
                if (window.__ombDetectModels) void window.__ombDetectModels((bu || {}).value, ($('#obApiKey') || {}).value, $('#obModel'), $('#obStatus'));
              }, 600);
            };
            if (bu) bu.addEventListener('input', obSched);
            if (obKeyInp) obKeyInp.addEventListener('input', obSched);
          }
          if (typeof sh.listTerminals === 'function') {
            const terms = await sh.listTerminals();
            const box = $('#obTerminals');
            if (box) {
              box.replaceChildren();
              (terms || []).filter((t) => t && t.installed !== false).forEach((t) => {
                const label = el('label', 'terminal-opt');
                const radio = el('input');
                radio.type = 'radio';
                radio.name = 'obTerminal';
                radio.value = t.id;
                label.appendChild(radio);
                label.appendChild(el('span', 't-name', t.name));
                box.appendChild(label);
              });
              const first = box.querySelector('input:not(:disabled)');
              if (first) first.checked = true;
            }
          }
        } catch (err) { console.error('[omb] 初始化预填失败:', err); }
      })();
    }
    // 向导状态：当前步骤与扫描缓存
    let obStep = 0;
    const obPanes = [...document.querySelectorAll('.onboard-pane')];
    const obTabs = [...document.querySelectorAll('.onboard-tab')];
    const obBack = $('#obBack');
    const obNext = $('#obNext');
    const gotoStep = (n) => {
      obStep = Math.max(0, Math.min(2, n));
      obPanes.forEach((p) => { p.hidden = Number(p.dataset.pane) !== obStep; });
      obTabs.forEach((t) => {
        const active = Number(t.dataset.step) === obStep;
        t.classList.toggle('active', active);
        t.setAttribute('aria-selected', String(active));
      });
      if (obBack) obBack.hidden = obStep === 0;
      if (obNext) obNext.textContent = obStep === 2 ? '完成并进入' : '下一步';
      if (obStep === 1) void runObScan();
    };
    if (obBack) obBack.addEventListener('click', () => gotoStep(obStep - 1));
    obTabs.forEach((t) => t.addEventListener('click', () => gotoStep(Number(t.dataset.step))));
    const runObScan = async () => {
      const status = $('#obScanStatus');
      const sh = window.shell;
      if (!sh || typeof sh.getHosts !== 'function') { if (status) status.textContent = '需在壳内使用'; return; }
      if (status) status.textContent = '扫描中…';
      try {
        const hosts = await sh.getHosts();
        const registered = await fetchRegisteredIds(sh);
        const cands = (Array.isArray(hosts.candidates) && hosts.candidates.length) ? hosts.candidates : (hosts.agents || []).map((a) => ({ id: a.id, name: a.id, kind: 'cli', installed: a.installed, version: a.version }));
        const list = $('#obCandidates');
        if (list) {
          list.replaceChildren();
          // F17: 已安装优先；未安装折叠为「支持的 Agent」。
          const shown2 = [];
          const missing2 = [];
          cands.forEach((c) => { (c.installed ? shown2 : missing2).push(c); });
          shown2.forEach((c) => {
            const li = el('li');
            const ico2 = el('span', 'p-icon');
            ico2.setAttribute('aria-hidden', 'true');
            agentBrand(ico2, c.id);
            li.appendChild(ico2);
            li.appendChild(el('span', 'p-name', c.name || c.id));
            li.appendChild(el('span', 'p-version', c.kind === 'desktop' ? '桌面应用' : (c.version || '命令行')));
            if (registered.has(c.id)) { li.appendChild(el('span', 'p-badge', '已添加')); list.appendChild(li); return; }
            const btn = el('button', 'p-add', '添加');
            btn.type = 'button';
            btn.addEventListener('click', () => { void addCandidateAgent(c, btn); });
            li.appendChild(btn);
            list.appendChild(li);
          });
          if (missing2.length) list.appendChild(buildAgentFold(missing2));
        }
        if (status) status.textContent = '';
      } catch (err) { if (status) status.textContent = '扫描失败：' + String((err && err.message) || err); }
    };
    // 「扫描本机 Agent」按钮之前没有绑定：进入第 2 步会自动扫一次，但用户手动点它没反应。
    const obScanBtn = $('#obScan');
    if (obScanBtn) obScanBtn.addEventListener('click', () => { void runObScan(); });
    // F8 rerun：设置页可随时重新打开向导（清标记 + 回到第一步）。
    const rerunOnboard = () => {
      writePref(ONBOARD_KEY, '');
      if (onboardView) {
        onboardView.hidden = false;
        gotoStep(0);
        hideSettings();
      }
    };
    window.__ombRerunOnboard = rerunOnboard;

    const obSkip = $('#obSkip');
    if (obSkip) obSkip.addEventListener('click', () => { writeAddedAgents([]); writePref(PREF_KEYS.setupSkipped, '1'); closeOnboard(); void renderRoster(($('#sidebarSearch') || {}).value || ''); });
    if (obNext) {
      obNext.addEventListener('click', async () => {
        if (obStep < 2) { gotoStep(obStep + 1); return; }
        const status = $('#obStatus');
        const sh = window.shell;
        if (status) status.textContent = '保存中…';
        try {
          const baseUrl = ($('#obBaseUrl') || {}).value || '';
          const apiKey = ($('#obApiKey') || {}).value || '';
          const model = ($('#obModel') || {}).value || '';
          if (sh && apiKey && typeof sh.saveQuorumModel === 'function') await sh.saveQuorumModel({ baseUrl, apiKey, model });
          const term = document.querySelector('#obTerminals input:checked');
          if (sh && term && typeof sh.setDefaultTerminal === 'function') await sh.setDefaultTerminal(term.value);
          if (sh && typeof sh.setQuorumConfig === 'function') await sh.setQuorumConfig({ enabled: !!($('#obQuorum') || {}).checked });
          if (status) status.textContent = '';
          closeOnboard();
          await renderRoster(($('#sidebarSearch') || {}).value || '');
        } catch (err) {
          if (status) status.textContent = '保存失败：' + String((err && err.message) || err);
        }
      });
    }    $('#btnSend').addEventListener('click', send);
    // F5：把左下角设置齿轮从 emoji 换成 Astryx 语义图标（currentColor 跟随主题）。
    const gear = document.querySelector('.foot-gear');
    if (gear) { gear.replaceChildren(icon('wrench', 14)); }
    // Astryx 语义图标：关闭/发送/展开，替换原先的文本符号 ✕ ↑ ›。
    [['#nativeClose', 'close', 14], ['#drawerClose', 'close', 14], ['#btnSend', 'arrowUp', 16], ['.head-chev', 'chevronRight', 12], ['.search-icon', 'search', 12]].forEach(([sel, name, size]) => {
      const host = $(sel);
      if (host) host.replaceChildren(icon(name, size));
    });

    // 顶栏模型名是「当前群主模型」，点击应打开设置页定位到群主模型；
    // 切皮肤统一在设置页外观区，不再由这里切换。
    $('#btnModel').addEventListener('click', () => {
      showSettings();
      const target = $('#quorumModel');
      if (target) {
        const sec = target.closest('.settings-section') || target;
        if (sec && typeof sec.scrollIntoView === 'function') sec.scrollIntoView({ block: 'center' });
        try { target.focus({ preventScroll: true }); } catch { /* 非可聚焦元素 */ }
      }
    });
    // Sidebar resize by dragging the handle.
    const handle = $('#resizeHandle');
    let dragging = false;
    let lastWidth = null;
    handle.addEventListener('mousedown', (e) => { dragging = true; e.preventDefault(); });
    // mouseup 才落盘：拖拽过程中每帧写 localStorage 是同步 IO，会让拖影掉帧。
    window.addEventListener('mouseup', () => {
      if (dragging && lastWidth != null) writePref(PREF_KEYS.sidebarWidth, String(lastWidth));
      dragging = false;
    });
    window.addEventListener('mousemove', (e) => {
      if (!dragging) return;
      // 与 boot() 恢复时同一套钳制：200..420，避免拖出的宽度下次启动被收回。
      lastWidth = applySidebarWidth(e.clientX);
      if ($('#sidebar').dataset.state !== 'expanded') {
        applySidebarState('expanded');
        writePref(PREF_KEYS.sidebarState, 'expanded');
      }
    });
  }

  async function boot() {
    try {
    // 壳内标记：用于隐藏手画交通灯、启用窗口拖拽区
    if (window.shell) document.documentElement.dataset.shell = '1';
    // 偏好必须在第一次绘制前落到 DOM：renderRoster() 之前恢复，否则会先闪
    // 一帧 Midnight + 280px，再跳到用户上次的皮肤/宽度。
    restorePrefs();
    await renderRoster('');
    renderFaces();
    if (window.__ombData && window.__ombData.loadMessages) {
      try {
        const live = await window.__ombData.loadMessages();
        if (Array.isArray(live)) { groupFallback = live; clearDataError('group'); renderMessages(live); }
        else if (window.shell) showDataError('群聊消息加载失败，正在显示上次结果', 'group');
        else renderMessages(MOCK_MESSAGES);
      } catch (err) {
        console.error('[omb] 群聊消息加载失败:', err);
        showDataError('群聊消息加载失败，正在显示上次结果', 'group');
      }
    } else {
      if (window.shell) showDataError('群聊消息桥不可用，正在显示上次结果', 'group');
      else renderMessages(MOCK_MESSAGES);
    }
    bind();
    if (window.__ombData && window.__ombData.subscribe) {
      window.__ombData.subscribe(() => {
        void renderRoster('');
        // 主视图正在跟随某个线程：事件到达时刷新该线程消息（新回复/新提问）
        const followed = currentThreadId;
        if (followed && window.__ombData.loadThreadMessages) {
          const token = Symbol();
          threadLoadToken = token;
          window.__ombData.loadThreadMessages(followed)
            .then((live) => {
              if (threadLoadToken !== token) return;
              if (Array.isArray(live)) { threadMessageCache.set(followed, live); clearDataError('thread'); renderMessages(live); }
              else if (window.shell) showDataError('线程消息刷新失败，正在显示上次结果', 'thread');
           })
            .catch((err) => showThreadLoadError(followed, err));
        } else if (followed === null && window.__ombData.loadMessages) {
          // 停在群聊频道：SSE 新消息要主动重载并上屏（此前只清 fallback，不重拉）。
          const token = Symbol();
          groupLoadToken = token;
          window.__ombData.loadMessages()
            .then((live) => {
              if (groupLoadToken !== token || currentThreadId !== null) return;
              if (Array.isArray(live)) { groupFallback = live; clearDataError('group'); renderMessages(live); }
              else if (window.shell) showDataError('群聊消息刷新失败，正在显示上次结果', 'group');
            })
            .catch((err) => { console.error('[omb] 群聊刷新失败:', err); showDataError('群聊消息刷新失败，正在显示上次结果', 'group'); });
        }
      });
    }
    window.__ombReady = true;
    } catch (err) { console.error('[omb] 启动失败:', err); showDataError('启动失败：' + String((err && err.message) || err), 'boot'); }
  }
  window.addEventListener('pagehide', () => {
    disposeAllHudBots();
    if (window.OMBBrand) window.OMBBrand.shutdownBots();
  });
  void boot();
})();
