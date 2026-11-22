/**
 * 侧边栏状态条（路线 A / docs/status-bar-go-design.md v3 §5.2，MVP 步骤 5）
 *
 * 数据源与权威规则：
 *   · 壳模式：读 quorum-status 的快照（经 main 进程 StatusClient 代理的 IPC，
 *     renderer 不直连任何端口，CSP connect-src 'self' 不变）。
 *     服务在线 → agent 行状态以快照为准；
 *     服务不可用 → **完全回落**到 app.js 既有 busy 派生（撤掉本文件的一切装饰），
 *     单一渲染路径，不会双轨显示。
 *   · 浏览器预览（无 window.shell）：用下方 MOCK 假数据演示五态，带 MOCK 药珠。
 *
 * 落地方式 = 装饰器：app.js 是封闭 IIFE，每次 renderSidebar() 都重建
 * #agentList.innerHTML。这里用 MutationObserver 在重建后重新贴环，
 * 所以 app.js 与 index.html 现有结构一行都不用改。
 *
 * 视觉已评审定稿（docs/status-bar-visual-review.md）：
 *   D1 环 18px · D2 套图标外圈 · D3 替代 busy 徽标 · D4 idle 也画环
 *   D5 注意力条在智能体组内 · D6 failed=--warp-error · D7 接受浅色环对比
 */

(function () {
  'use strict';

  if (window.__statusBar) return; // 防重复加载

  const SHELL = window.shell || null;
  /**
   * 视觉变体开关：数据路径只有一份，两个变体共用，方便同屏对比。
   *   ?sbc=simple → Simple 模式环列（sidebar-simple.js）
   *   默认        → ring（评审定稿的方案）
   * 非 ring 时本文件只取数/投影，不碰 DOM——装饰交给对应变体做。
   */
  const params = new URLSearchParams(location.search);
  const VARIANT = params.get('sbc') === 'simple' ? 'simple' : 'ring';
  const RING_SIZE = 18;
  const STATE_LABEL = { busy: '会诊中', waiting: '等你', failed: '失败', done: '刚完成', idle: '' };
  const REFRESH_DEBOUNCE_MS = 300; // 与 app.js scheduleThreadsRefresh 同节奏
  const ATTENTION_KIND_LABEL = {
    pending_manual: '待人工回复',
    failed_thread: '会诊失败',
    quorum_error: '群主巡检报错'
  };

  // ---------------------------------------------------------------------------
  // MOCK：仅浏览器预览用（没有 window.shell 时）。壳模式永远走真实快照。
  // ---------------------------------------------------------------------------
  const MOCK_STATE_BY_NAME = {
    'Claude 会诊实例': 'busy',
    'Quorum': 'busy',
    '人类观察员': 'waiting',
    'DSH 主会话（求助方）': 'waiting',
    'DeepSeek Harness 主会话': 'waiting',
    'opencode 主会话（求助方）': 'failed',
    'OpenCode CLI Agent': 'failed',
    'pi 会诊实例': 'done',
    'Claude 主会话（求助方）': 'done',
    'Claude 桌面端主会话': 'done',
    'ChatGPT (网页版 AI)': 'idle',
    'DeepSeek 网页版': 'idle'
  };
  const MOCK_SNAPSHOT = {
    version: 'mock',
    hub: { online: true },
    agents: [],
    attention: [
      {
        kind: 'pending_manual',
        thread_id: 't-42',
        title: '问：端口占用怎么处理',
        from: 'claude-consult',
        to: 'human',
        age_s: 83,
        detail: 'manual 成员待人工回复'
      }
    ]
  };

  // ---------------------------------------------------------------------------
  // live.status —— 本文件是唯一写方（设计稿 §5.2）
  // ---------------------------------------------------------------------------
  const live = {
    status: null,          // StatusSnapshot | null
    service: null,         // StatusServiceState | null
    mock: !SHELL
  };

  /** 服务是否可作为状态权威。不可用 → 回落，本文件不画任何东西。 */
  function authoritative() {
    if (live.mock) return true;
    return Boolean(live.service && live.service.available && live.service.online && live.status);
  }

  function attentionItems() {
    if (!authoritative()) return [];
    const snap = live.mock ? MOCK_SNAPSHOT : live.status;
    return (snap && snap.attention) || [];
  }

  /** 按 agent id 取状态（快照口径）。回落态返回 null，交给 DOM 派生。 */
  function stateOfAgent(id) {
    if (!authoritative() || live.mock) return null;
    const hit = (live.status.agents || []).find((a) => a.id === id);
    return hit ? hit.state : 'idle';
  }

  // ---------------------------------------------------------------------------
  // 样式：全部复用 --warp-* 现成变量（style.css:46-133 深色 / 141-195 浅色）
  // ---------------------------------------------------------------------------
  const CSS = `
.sb-on { --sb-ring: 18px; --sb-stroke: 1.5px; }
.sb-on #agentList .item-icon-wrapper { position: relative; }

/* 状态环：套在既有 15px 图标位外圈，绝对定位 → 行高与列宽零变化 */
.sb-ring {
  position: absolute;
  inset: calc(50% - var(--sb-ring) / 2);
  border: var(--sb-stroke) solid var(--sb-color);
  border-radius: 50%;
  pointer-events: none;
}
.sb-ring[data-state="busy"]    { --sb-color: var(--warp-ansi-green);  animation: sb-breathe 1.6s ease-in-out infinite; }
.sb-ring[data-state="waiting"] { --sb-color: var(--warp-ansi-yellow); }
/* failed 用 --warp-error 而非 --warp-ansi-red：后者在浅色主题被官方 Light
   调色板覆盖成洋红 #c30771，语义失真（评审 D6）。--warp-error 两主题同值 #bc362a。 */
.sb-ring[data-state="failed"]  { --sb-color: var(--warp-error); }
.sb-ring[data-state="done"]    { --sb-color: var(--warp-green); animation: sb-done 2.4s ease-out forwards; }
.sb-ring[data-state="idle"]    { --sb-color: var(--warp-text-hint); }

@keyframes sb-breathe {
  0%, 100% { opacity: .5; transform: scale(.88); }
  50%      { opacity: 1;  transform: scale(1); }
}
/* 「刚完成」亮起后收敛，但**不能淡过 idle**：
   实测 0.45 时环对背景只有 2.01:1，比 idle 的 3.37:1 还低——
   语义上「刚完成」在整个 600s 窗口内都该比「空闲」更显眼。
   0.85 是两主题都仍高于 idle 的下限（深 3.89 / 浅 2.80）。 */
@keyframes sb-done {
  from { opacity: 1; }
  to   { opacity: .85; }
}

/* 状态词沿用既有 .item-sub-text 槽位，颜色统一走 --warp-text-sub：
   颜色只由环表达（单一颜色通道），文字承担非颜色通道。 */
.sb-on #agentList .item-sub-text[data-sb] { color: var(--warp-text-sub); }

/* 注意力条：无边框、只有底色微染，跟本侧栏「行只有 hover 底色」的语言一致 */
.sb-attention {
  background: color-mix(in srgb, var(--warp-ansi-yellow) 12%, transparent);
  margin-bottom: 3px;
  border: none;
  width: 100%;
  font: inherit;
  text-align: left;
}
.sb-attention:hover { background: color-mix(in srgb, var(--warp-ansi-yellow) 20%, transparent); }
.sb-attention:focus-visible { outline: 1px solid var(--warp-accent); outline-offset: 1px; }
.sb-dot {
  width: 7px; height: 7px; border-radius: 50%;
  border: 1.5px solid var(--warp-ansi-yellow);
}
/* 副标题 = 标题（可截断）+ 时长（永不截断）。
   时长是「等多久了」的紧迫度信号，不能被标题挤掉——所以给它 flex-shrink:0，
   让省略号只发生在标题上。 */
.sb-attention-sub {
  display: flex;
  align-items: baseline;
  gap: 5px;
  min-width: 0;
  font-family: var(--font-mono);
  font-size: var(--warp-font-overline);
  color: var(--warp-text-sub);
}
.sb-attn-title { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.sb-attn-age { flex-shrink: 0; color: var(--warp-text-hint); }
/* MOCK 药珠：既有 .preview-pill 是硬编码深色（为顶部横幅设计），
   直接放进侧栏在浅色主题下会是一块突兀的黑牌，故按主题变量重画。 */
.sb-mock-pill {
  flex-shrink: 0;
  color: var(--warp-text-sub);
  background: transparent;
  border-color: var(--warp-surface-4); /* 不用 --border-strong：它没有浅色覆盖，白底上等于隐形 */
}

@media (prefers-reduced-motion: reduce) {
  .sb-ring { animation: none !important; transform: none !important; }
  .sb-ring[data-state="done"] { opacity: .85; }
}
`;

  // ---------------------------------------------------------------------------
  // 渲染
  // ---------------------------------------------------------------------------
  const sidebar = document.getElementById('warpSidebar');
  const agentList = document.getElementById('agentList');
  const groupChatList = document.getElementById('groupChatList');
  if (!sidebar || !agentList) return;

  const style = document.createElement('style');
  style.id = 'sb-style';
  style.textContent = CSS;
  document.head.appendChild(style);
  sidebar.classList.add('sb-on');
  sidebar.style.setProperty('--sb-ring', RING_SIZE + 'px');

  /**
   * 行 → agent id。app.js 没把 id 写进 DOM，但 title 是 "id · role · runtime"
   * （app.js:1485），取第一段即可；浏览器 mock 模式没有 title，回落到名字匹配。
   */
  function rowAgentId(row) {
    const title = row.dataset.sbTitle || row.title || '';
    const head = title.split(' · ')[0].trim();
    return head || null;
  }

  function rowState(row) {
    if (live.mock) {
      const nameEl = row.querySelector('.item-title-text');
      const name = nameEl ? nameEl.textContent.trim() : '';
      return MOCK_STATE_BY_NAME[name] || 'idle';
    }
    const byId = stateOfAgent(rowAgentId(row));
    if (byId) return byId;
    return fallbackState(row);
  }

  /**
   * 回落：读 app.js 自己派生的 busy（.item-sub-text.busy，来自 busyShellAgents）。
   * 只在「这一代 DOM 还没被我们装饰过」时读 class——装饰后 class 已被撤掉，
   * 再读会误判成 idle，所以把首次读到的值记在 dataset 上。
   * app.js 每次 render 都重建行，dataset 随之刷新，不会读到上一代的陈旧值。
   */
  function fallbackState(row) {
    if (row.dataset.sbBusy === undefined) {
      const sub = row.querySelector('.item-sub-text');
      row.dataset.sbBusy = sub && sub.classList.contains('busy') ? '1' : '0';
    }
    return row.dataset.sbBusy === '1' ? 'busy' : 'idle';
  }

  /** 贴环 + 改状态词。幂等：同一状态不重复写 DOM。 */
  function decorateRow(row) {
    if (!row.classList.contains('warp-list-item')) return; // 跳过 .shell-sidebar-empty
    const state = rowState(row);
    if (row.dataset.sbState === state) return;
    row.dataset.sbState = state;

    const icon = row.querySelector('.item-icon-wrapper');
    if (icon) {
      const old = icon.querySelector('.sb-ring');
      if (old) old.remove();
      const ring = document.createElement('span');
      ring.className = 'sb-ring';
      ring.dataset.state = state;
      ring.setAttribute('aria-hidden', 'true');
      icon.appendChild(ring);
    }

    const sub = row.querySelector('.item-sub-text');
    if (sub) {
      if (row.dataset.sbOrigText === undefined) {
        row.dataset.sbOrigText = sub.textContent;
        row.dataset.sbOrigBusy = sub.classList.contains('busy') ? '1' : '0';
      }
      const label = STATE_LABEL[state];
      if (label) {
        sub.textContent = label;
        sub.dataset.sb = state;
        sub.classList.remove('busy'); // D3：撤掉既有绿色徽标，颜色交给环
      } else {
        sub.textContent = row.dataset.sbOrigText;
        delete sub.dataset.sb;
      }
    }
    const baseTitle = row.dataset.sbTitle || row.title || '';
    row.dataset.sbTitle = baseTitle;
    const suffix = live.mock ? '状态(MOCK)：' : '状态：';
    row.title = baseTitle + (baseTitle ? ' · ' : '') + suffix + (STATE_LABEL[state] || '空闲');
  }

  /** 撤掉本文件的一切装饰，把行还原成 app.js 的原样（服务不可用时）。 */
  function undecorateRow(row) {
    if (row.dataset.sbState === undefined) return;
    delete row.dataset.sbState;
    const ring = row.querySelector('.sb-ring');
    if (ring) ring.remove();
    const sub = row.querySelector('.item-sub-text');
    if (sub && row.dataset.sbOrigText !== undefined) {
      sub.textContent = row.dataset.sbOrigText;
      sub.classList.toggle('busy', row.dataset.sbOrigBusy === '1');
      delete sub.dataset.sb;
    }
    if (row.dataset.sbTitle !== undefined) row.title = row.dataset.sbTitle;
  }

  function ageText(s) {
    if (s < 60) return s + ' 秒前';
    if (s < 3600) return Math.floor(s / 60) + ' 分钟前';
    return Math.floor(s / 3600) + ' 小时前';
  }

  let attentionEl = null;

  function renderAttention() {
    const items = attentionItems();
    const host = agentList.closest('.sidebar-group');
    if (!host) return;

    if (!items.length) {
      if (attentionEl) attentionEl.remove();
      attentionEl = null;
      return;
    }
    if (!attentionEl) {
      attentionEl = document.createElement('button');
      attentionEl.type = 'button';
      attentionEl.className = 'warp-list-item sb-attention';
      attentionEl.innerHTML = `
        <div class="item-icon-wrapper"><span class="sb-dot" aria-hidden="true"></span></div>
        <div class="item-title-block">
          <span class="item-title-text"><span class="sb-count" aria-live="polite"></span> 项等你</span>
          <span class="sb-attention-sub"><span class="sb-attn-title"></span><span class="sb-attn-age"></span></span>
        </div>`;
      attentionEl.addEventListener('click', onAttentionClick);
    }
    // D5：挂在智能体表头与列表之间
    if (attentionEl.nextElementSibling !== agentList || attentionEl.parentElement !== host) {
      host.insertBefore(attentionEl, agentList);
    }
    const first = items[0];
    // quorum_error 没有线程，Go 侧 title/from/to 都是空串（实测快照）：
    // 用 detail 兜底，否则副标题会渲染成 " · 1 秒前" 这种带头空白的残句。
    const label = first.title || first.detail || ATTENTION_KIND_LABEL[first.kind] || '待处理';
    const route = first.from && first.to ? '（' + first.from + ' → ' + first.to + '）' : '';
    attentionEl.querySelector('.sb-count').textContent = String(items.length);
    attentionEl.querySelector('.sb-attn-title').textContent = label;
    attentionEl.querySelector('.sb-attn-age').textContent = '· ' + ageText(first.age_s);
    attentionEl.title = (live.mock ? 'MOCK 假数据 · ' : '') + (first.detail || label) + route;
    attentionEl.setAttribute('aria-label', items.length + ' 项等你：' + label + '，点击查看');
  }

  /** 不改 app.js 就调不到 selectShellTarget()：点既有线程行，走它自己的跳转。 */
  function onAttentionClick() {
    const item = attentionItems()[0];
    if (!item || !groupChatList) return;
    const rows = Array.from(groupChatList.querySelectorAll('.warp-list-item'));
    const hit = rows.find((r) => (r.title || '').endsWith('· ' + item.thread_id))
      || rows.find((r) => {
        const t = r.querySelector('.item-title-text');
        return t && t.textContent.trim() === item.title;
      });
    if (hit) { hit.click(); return; }
    // 找不到那行（被搜索过滤 / 已删除）：说清原因，2.6s 后复原。
    // 写 title 槽而不是整个 sub，否则会抹掉时长节点的结构。
    const titleEl = attentionEl && attentionEl.querySelector('.sb-attn-title');
    const ageEl = attentionEl && attentionEl.querySelector('.sb-attn-age');
    if (!titleEl || !ageEl) return;
    const keepTitle = titleEl.textContent;
    const keepAge = ageEl.textContent;
    titleEl.textContent = live.mock ? '该线程不在列表（MOCK）' : '该线程不在列表（可能被搜索过滤）';
    ageEl.textContent = '';
    setTimeout(() => {
      if (titleEl.textContent === keepTitle) return;
      titleEl.textContent = keepTitle;
      ageEl.textContent = keepAge;
    }, 2600);
  }

  function renderMockPill() {
    const group = agentList.closest('.sidebar-group');
    const header = group && group.querySelector('.group-header');
    if (!header) return;
    const existing = header.querySelector('.sb-mock-pill');
    if (!live.mock) {
      if (existing) existing.remove();
      return;
    }
    if (existing) return;
    const pill = document.createElement('span');
    pill.className = 'preview-pill sb-mock-pill';
    pill.textContent = 'MOCK';
    pill.title = '浏览器预览：状态环与注意力条是硬编码假数据，未接 quorum-status 服务';
    header.appendChild(pill);
  }

  /** 壳 selftest 探针用的投影（设计稿 §5.2）。 */
  function projection() {
    const counts = { busy: 0, waiting: 0, failed: 0, done: 0, idle: 0 };
    for (const row of agentList.children) {
      const s = row.dataset.sbState;
      if (Object.prototype.hasOwnProperty.call(counts, s)) counts[s]++;
    }
    const snap = live.mock ? MOCK_SNAPSHOT : live.status;
    return {
      source: live.mock ? 'mock' : authoritative() ? 'service' : 'fallback',
      available: live.mock ? false : Boolean(live.service && live.service.available),
      online: live.mock ? false : Boolean(live.service && live.service.online),
      agents: counts,
      // hud 变体的注意力条由 sidebar-hud.js 画，计数仍走同一口径
      attention: attentionItems().length,
      goVersion: (snap && snap.version) || null,
      hubOnline: Boolean(snap && snap.hub && snap.hub.online),
      warning: (live.service && live.service.warning) || null
    };
  }

  /** 变体订阅：sidebar-hud.js 用它拿实时快照，不必自己再走一遍 IPC。 */
  const listeners = [];
  function notify() {
    for (const cb of listeners) {
      try { cb(); } catch { /* 一个订阅者出错不影响其他 */ }
    }
  }

  function paint() {
    const use = authoritative();
    let decorated = 0;
    // hud 变体的装饰由 sidebar-hud.js 做（同一份数据、同一套 dataset 契约），
    // 这里只负责取数与投影，不碰 DOM，避免两条路径同时装饰同一批行。
    if (VARIANT === 'ring') {
      for (const row of agentList.children) {
        if (use) {
          decorateRow(row);
          if (row.dataset.sbState) decorated++;
        } else {
          undecorateRow(row);
        }
      }
      renderAttention();
      renderMockPill();
    } else {
      decorated = Array.from(agentList.children).filter((r) => r.dataset.sbState).length;
    }
    window.__statusBar = Object.assign({ mock: live.mock, decorated, variant: VARIANT }, projection());
    notify();
  }

  /**
   * 数据源出口：给 hud 变体用。hud 变体自己不连 IPC、不读 MOCK，
   * 只消费这里的快照/服务状态，保证两条视觉路径的事实完全一致。
   */
  window.__statusBarSource = {
    variant: VARIANT,
    isMock: () => live.mock,
    snapshot: () => (live.mock ? MOCK_SNAPSHOT : live.status),
    service: () => live.service,
    authoritative,
    attentionItems,
    subscribe: (cb) => { listeners.push(cb); return () => { const i = listeners.indexOf(cb); if (i >= 0) listeners.splice(i, 1); }; },
    /**
     * 重算一次投影（不碰 DOM）。hud 变体画完自己的环后调它，
     * 否则 __shellState.status 的计数会停在 hud 装饰前的那一帧（全是 0）。
     */
    refresh: paint
  };

  // ---------------------------------------------------------------------------
  // __shellState 投影：app.js 的 publishShellState() 每次都整体赋值
  // window.__shellState，我们不能改它。用访问器在每次赋值时补上 status 字段，
  // 保证探针任何时刻读到的都带状态投影（而不是只在 sidebar render 后才有）。
  // ---------------------------------------------------------------------------
  if (SHELL) {
    let base = null;
    Object.defineProperty(window, '__shellState', {
      configurable: true,
      get() {
        return base === null ? null : Object.assign({}, base, { status: projection() });
      },
      set(value) { base = value; }
    });
  }

  // ---------------------------------------------------------------------------
  // 数据接入
  // ---------------------------------------------------------------------------
  let refreshTimer = null;
  function scheduleRefresh() {
    if (!SHELL || live.mock) return;
    if (refreshTimer) clearTimeout(refreshTimer);
    refreshTimer = setTimeout(() => { refreshTimer = null; void pullSnapshot(); }, REFRESH_DEBOUNCE_MS);
  }

  async function pullSnapshot() {
    if (!SHELL || typeof SHELL.statusSnapshot !== 'function') return;
    try {
      const snap = await SHELL.statusSnapshot();
      live.status = snap || null;
    } catch {
      live.status = null;
    }
    paint();
  }

  function connectShell() {
    if (typeof SHELL.onStatusState === 'function') {
      SHELL.onStatusState((state) => {
        live.service = state || null;
        if (state && state.available && state.online) scheduleRefresh();
        else paint(); // 服务掉了 → 立刻回落
      });
    }
    if (typeof SHELL.onStatusEvent === 'function') {
      // 任何状态事件都防抖拉一次全量：快照很小，全量比局部合并更不容易漂移。
      SHELL.onStatusEvent(() => scheduleRefresh());
    }
    void (async () => {
      if (typeof SHELL.statusState === 'function') {
        try { live.service = (await SHELL.statusState()) || null; } catch { live.service = null; }
      }
      await pullSnapshot();
    })();
  }

  // childList + subtree:false —— 只看列表直接子节点的增删；
  // 我们自己往行内部贴环不会再次触发，天然无回环。
  let queued = false;
  function schedule() {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; paint(); });
  }

  function boot() {
    paint();
    if (SHELL) connectShell();
    else console.warn('[status-bar] 浏览器预览：五态与注意力条为 MOCK 假数据，未接 quorum-status。');
  }

  // hud 变体：本文件只管取数（ observers 由 hud 变体自己挂在行上），
  // 不贴环、不插注意力条，避免两条视觉路径同时装饰同一批行。
  if (VARIANT === 'ring') {
    new MutationObserver(schedule).observe(agentList, { childList: true });
    const agentGroup = agentList.closest('.sidebar-group');
    if (agentGroup) new MutationObserver(schedule).observe(agentGroup, { childList: true });
  }
  // simple / hud 变体自己挂 observer，本文件不再重复观察

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot, { once: true });
  } else {
    boot();
  }
})();
