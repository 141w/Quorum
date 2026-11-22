/**
 * 侧边栏 · Simple 模式（方案 C6：紧凑 5-agent 岛，?sbc=simple）
 *
 * C6（对齐 simple-mode-tour.webp）：岛 114px、环 66px/4px、gap 29px、5 个 agent；
 *   岛面独立深色卡片；logo 用自有 SVG + 品牌色 mask；bot canvas 本变体不加载。
 *   历史：C3 分段环/三路 logo → C4 移植活 bot → C5 浮动岛/生命感。
 *
 * 规格逐条抄自 refs/agent-hud-open/src/packages/hud/src/（Apache-2.0，只借设计与逻辑）：
 *   geometry.ts        stripMetrics()        size 22 / gap 10 / logo 12 / tight 4 / loose 10
 *   usage-meter/arcs.ts  SPANS + usageArcs()  分段几何：2/3/4 项的角度 + inset + 半径
 *   usage-meter/UsageRing.tsx                环两层画法：track 全段 + 彩色弧（percent>0.3 才画）
 *   usage-meter/mark-windows.ts markTrack()  track 色 #ffffff1f / #0000000f
 *   scene/AgentMark.tsx                      等待点 8px #e9a16d；logo 尺寸；numbers 模式
 *   HUDArtwork.tsx                           三路 logo：tint→maskImage 铺色 / img / Terminal
 *   settings/SmallHUDPreview.tsx             **Simple dock 的规范画法**（融合度的标准答案）：
 *       · dock 是浮动岛：borderRadius=metrics.radius + boxShadow 0 1px 3px rgba(0,0,0,.133)\ *       · 距屏幕边缘 24px（margin = simple ? 24 : 0）
 *       · surface 近黑 rgba(0,0,0,alpha)，不是侧栏底色
 *       · **!hasActiveVendor && index === 0 → working**：无活跃 agent 时第一个自动演干活
 *   tokens.ts          hudPalette()          SURFACE + LEVEL_FILL + LEVEL_TEXT_LIGHT 全套
 *   hud-metrics.ts                           duration 0.4 / ease [.2,.8,.2,1] / dockHeight 26
 *
 * C3→C4：接入**真 1:1 的活 bot 动画**——转译 refs/agent-hud-open 的 bots/ 系统
 *   （BotActor 状态机 + paintMark canvas 绘制 + Clawd 精灵表，共 5401 行 TS，
 *     tsc 只擦类型、业务逻辑零改动），入口见 vendor/bots/index.ts。
 *
 * C2→C3 修的三处（用户指出「答案就在源码里」）：
 *   ① 分段配额环：抄 SPANS + inset 真实几何。段数 = clamp(open_threads,1,4)（Quorum 真实字段）；
 *      Quorum 无「消耗百分比」，故每段画满（percent=100）——几何 1:1，语义重映射。
 *   ② logo：抄 HUDArtwork 三路逻辑。tint 类用 maskImage 把 SVG 当蒙版铺主题色
 *      （该技巧对 SVG 同样有效），素材用 Quorum 自己的 assets/*.svg，不引入第三方商标图。
 *   ③ 色板：抄 tokens.ts 的 SURFACE/LEVEL_FILL/LEVEL_TEXT_LIGHT，dock 表面不再用 Quorum 变量。
 */

(function () {
  'use strict';

  const SOURCE = window.__statusBarSource;
  if (!SOURCE) return;
  if (new URLSearchParams(location.search).get('sbc') !== 'simple') return;
  if (window.__sidebarSimple) return;

  // ---- 全部取自参考项目，不自己算 ----
  // vendor/hud/ 是转译过来的真实模块：geometry.stripMetrics() 算尺寸，
  // usage-meter/arcs.ts 算环几何，tokens.ts 给色板。
  let HUD = null;   // 懒加载
  // 数值不抄 hud-defaults.json 的 22/1.5——那是给未配置的 notch 屏用的默认值。
  // 这里按参考项目宣传图 simple-mode-tour.webp 的**实测像素比例**：
  //   环外径 66px、环粗 4px、间距 29px → gap/size = 0.44 ≈ 默认 gapScale 0.45
  // 即：size 取到范围顶格，gapScale 仍是默认。取 60（simpleSize 上限）。
  // C9：完整窗口下略大，按 ~0.8 等比缩小（保留 C6 的宣传图比例关系）：
  //   环 66→52、环粗 4→3、gap 29→23、logo 36→29、岛 114→90、侧栏 144→116。
  const CFG = {
    mode: 'simple', edge: 'left', simpleSize: 52, simpleGapScale: 0.44,
    ringWidth: 3, simpleStyle: 'segments', showsNumbers: false,
    separatesAgents: false, botLogos: false, animations: true,
    solidTransparency: 0, appearance: 'dark', hoverDelayMs: 400,
    visibleAgents: 5,          // 宣传图只画 5 个：活跃优先，其余隐藏（数据仍在 SOURCE）
  };

  async function loadHUD() {
    if (HUD !== null) return HUD;
    try { HUD = await import('./vendor/hud/index.js'); }
    catch (err) { console.warn('[sidebar-simple] HUD 模块加载失败：', err); HUD = false; }
    return HUD;
  }

  const isLight = () => document.documentElement.dataset.theme === 'light';

  const EDGE_MARGIN = 24;    // SmallHUDPreview.tsx:63  margin = simple ? 24 : 0

  // C14：可拖拽侧栏宽度。所有尺寸（环/logo/bot/gap）都是 JS 写死的 px，
  // 逐个改成弹性值容易漏；统一用一个缩放系数 --k 驱动整个岛最稳。
  const WIDTH_KEY = 'quorum_simple_sidebar_width';
  const BASE_SIDEBAR_W = 100;   // --k=1 时的侧栏宽
  const MIN_SIDEBAR_W = 72;     // 最小（环约 37px）
  const MAX_SIDEBAR_W = 180;    // 最大（环约 94px）

  const CSS = `
/* ---- 侧栏本身透明：dock 是浮动岛，surface 自己带 ---- */
/* C14：侧栏宽度由 --k 驱动，拖拽手柄改这个变量即可；
   岛整体 scale(--k)，环/logo/bot 全部等比缩放（包括 JS 写死的 px 尺寸）。 */
.simple-on {
  --k: 1;
  position: relative;
  width: calc(100px * var(--k)); min-width: calc(100px * var(--k));
  background: transparent;
  box-shadow: none;
}
/* C16：Simple 模式下隐藏浏览器预览横幅（默认路径不加载本 CSS，不受影响） */
body:has(.simple-on) #browserPreviewBanner { display: none !important; }

/* C18：主体区底部信息栏——留出高度，后续放 Agent 原生画面的状态/工具内容 */
body:has(.simple-on) .warp-main-stage > .warp-stage-view {
  height: auto; flex: 1; min-height: 0;   /* 给底栏让出空间 */
}
.agent-stage-footer {
  flex-shrink: 0;
  height: 40px; min-height: 40px;
  display: flex; align-items: center; gap: 10px;
  padding: 0 16px;
  border-top: 1px solid var(--border-subtle);
  background: var(--warp-surface-1);
  color: var(--warp-text-hint);
  font-family: var(--font-ui); font-size: 11px;
}

/* 右侧拖拽手柄 */
.simple-resizer {
  position: absolute; top: 0; right: -4px; width: 8px; height: 100%;
  cursor: col-resize; z-index: 50; touch-action: none;
}
.simple-resizer::after {
  content: ''; position: absolute; top: 42%; left: 2px;
  width: 3px; height: 22px; border-radius: 2px;
  background: rgba(255,255,255,.16); transition: background .2s;
}
.simple-resizer:hover::after, .simple-resizer.dragging::after { background: var(--warp-accent, #6c96b4); }
.simple-on .sidebar-search-row,
.simple-on .sidebar-group:has(#groupChatList),
.simple-on .sidebar-foot,
.simple-on .sidebar-group:has(#agentList) .group-header { display: none !important; }
.simple-on .sidebar-scrollable { padding: 0; gap: 0; overflow: visible; background: transparent; }
.simple-on .sidebar-group { gap: 0; }

/* C13：环列在侧栏里水平居中，去掉椭圆背景卡片（参考图是裸环列） */
.simple-island {
  margin: 24px auto 0;                /* 左右 auto → 侧栏内水平居中 */
  width: 90px; box-sizing: border-box;
  display: flex; flex-direction: column;
  align-items: center;
  background: none;
  border: none;
  box-shadow: none;
  border-radius: 0;
  color: #f2f2f5;
  padding: 0;                         /* 无卡片，环列自带间距 */
  transform: scale(var(--k));         /* C14：整体等比缩放，中心保持不动 */
  transform-origin: top center;
}
.simple-on #agentList { gap: 23px; align-items: center; }   /* C9：环 52 + gap 23 = 中心距 75 */

/* 单个 mark：C9 环外径 52px */
.simple-on #agentList .warp-list-item {
  padding: 0; width: 52px; height: 52px;
  border-radius: 50%; justify-content: center;
  background: none !important; flex-shrink: 0;
  /* 只画 5 个：其余隐藏（DOM 保留，app.js 引用/点击仍有效） */
}
.simple-on #agentList .warp-list-item.sb-hidden {
  display: none !important;
}
.simple-on #agentList .item-title-block,
.simple-on #agentList .item-sub-text,
.simple-on #agentList .row-hover-actions { display: none !important; }
.simple-on #agentList .item-icon-wrapper {
  width: 52px; height: 52px;
  display: inline-grid; place-items: center; position: relative;
}
/* logo：C9 = round(52*0.55) ≈ 29 */
.simple-on #agentList .item-icon-wrapper > img { display: none; }
.sart {
  position: relative; z-index: 2; flex-shrink: 0;
  width: 29px; height: 29px;
  display: inline-grid; place-items: center;
  background-position: center; background-repeat: no-repeat; background-size: contain;
  transition: transform .4s cubic-bezier(.2,.8,.2,1);
}
.sart.img { background: none; }
.sart.glyph { background: none; font-family: var(--font-mono); font-weight: 700; font-size: 17px; line-height: 1; }

/* 环：UsageRing.tsx overflow visible + inset 0 */
.sring { position: absolute; inset: 0; z-index: 1; overflow: visible; pointer-events: none; }
.sring path { fill: none; }
.sring .scolor { transition: stroke 0.4s cubic-bezier(0.2, 0.8, 0.2, 1); }

/* bot 宿主：logo 尺寸的居中 span，等价于参考项目 <span size=logo> 的容器 */
.sbot-host {
  position: relative; z-index: 2; flex-shrink: 0;
  display: inline-grid; place-items: center;
  /* 围绕自身中心对称缩放，永远不会偏离环心 */
  transform-origin: center center;
}
.sbot-host.active { animation: bot-breathe 2.6s ease-in-out infinite; }
@keyframes bot-breathe {
  0%, 100% { transform: scale(1); }
  50%      { transform: scale(1.06); }
}
@media (prefers-reduced-motion: reduce) {
  .sbot-host.active { animation: none; }
}
/* bot canvas：paintMark 自己算 extent 并设 style.width/left/top，这里不要覆盖 */
.simple-on #agentList .item-icon-wrapper canvas {
  position: absolute; z-index: 2; pointer-events: none;
}

/* 等待点：AgentMark.tsx —— 8px，right -2 bottom -2，2px 背景描边 */
.sdot {
  position: absolute; z-index: 3; right: -2px; bottom: -2px;
  width: 8px; height: 8px; border-radius: 50%;
  pointer-events: none;
}

.simple-foot { flex-shrink: 0; display: flex; justify-content: center; padding: 10px 0 12px; }
.simple-foot button { width: 22px; height: 22px; border: none; background: none; cursor: pointer; display: grid; place-items: center; border-radius: 3px; color: #6e6e73; }
.simple-foot button:hover { background: #ffffff0d; color: #f2f2f5; }
.simple-foot img { width: 12px; height: 12px; opacity: .7; }

/* 选中/hover：源码 separatesAgents=false → 选中不换环色；
   C6：品牌色 logo 不再用 brightness 滤镜（会把颜色洗白），改用轻微 scale 提示。 */
.simple-on #agentList .warp-list-item.active .sring .strack { stroke: #ffffff1f; }
.simple-on #agentList .warp-list-item:hover .sart { transform: scale(1.06); }

/* ---- 悬停面板 ---- */
.simple-hover {
  position: fixed; z-index: 60; width: 232px;
  background: rgba(0,0,0,.92);
  border: 1px solid #ffffff1f;
  border-radius: 8px; padding: 11px 13px 10px;
  box-shadow: 0 8px 28px rgba(0,0,0,.5);
  font-family: var(--font-ui); color: #98989d;
  display: none; pointer-events: none;
}
:root[data-theme="light"] .simple-hover { background: rgba(245,245,247,.96); border-color: #00000014; color: #6e6e73; }
.simple-hover.on { display: block; }
.sh-name { font-size: 13px; font-weight: 500; color: var(--warp-foreground); margin-bottom: 2px; }
.sh-meta { font-family: var(--font-mono); font-size: 10px; opacity: .8; margin-bottom: 8px; }
.sh-state { display: flex; align-items: center; gap: 6px; font-size: 12px; color: var(--warp-text-main); margin-bottom: 8px; }
.sh-dot { width: 8px; height: 8px; border-radius: 50%; background: var(--sc, #6e6e73); flex-shrink: 0; }
.sh-rows { display: flex; flex-direction: column; gap: 4px; margin: 0; }
.sh-row { display: flex; gap: 10px; font-size: 11px; align-items: baseline; }
.sh-row dt { width: 62px; flex-shrink: 0; opacity: .75; font-family: var(--font-mono); font-size: 10px; }
.sh-row dd { margin: 0; color: var(--warp-text-main); min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.sh-hint { margin-top: 9px; padding-top: 8px; border-top: 1px solid #ffffff1a; font-family: var(--font-mono); font-size: 9px; letter-spacing: .06em; opacity: .7; }
:root[data-theme="light"] .sh-hint { border-color: #00000014; }

/* ---- 最小化：只留岛 ---- */
.simple-on.mini { width: calc(100px * var(--k)); min-width: calc(100px * var(--k)); }
.simple-on.mini .simple-foot { display: none; }
.simple-on.mini .simple-island { margin-top: 12px; }
`;


  const sidebar = document.getElementById('warpSidebar');
  const agentList = document.getElementById('agentList');
  if (!sidebar || !agentList) return;

  const style = document.createElement('style');
  style.id = 'simple-style';
  style.textContent = CSS;
  document.head.appendChild(style);
  sidebar.classList.add('simple-on');

  // ---- 浮动岛：SmallHUDPreview.tsx 的 surface + radius + boxShadow ----
  // 把 app.js 的 #agentList 整个搬进岛里（DOM 归属变，app.js 的引用仍有效，
  // 因为它持有的是元素引用不是路径）。
  const island = document.createElement('div');
  island.className = 'simple-island';
  const agentGroupEl = agentList.closest('.sidebar-group');
  if (agentGroupEl) {
    agentGroupEl.replaceWith(island);
    island.appendChild(agentList);
  }

  // C12：删除自造品牌位（参考图 Simple 模式没有独立品牌位，岛上方是空白）。
  // 返回群聊入口去掉——点击任一 agent 仍能进入右侧原生页。

  const foot = document.createElement('div');
  foot.className = 'simple-foot';
  foot.innerHTML = '<button type="button" title="设置"><img src="assets/settings.svg" alt="设置"></button>';
  sidebar.appendChild(foot);
  foot.querySelector('button').addEventListener('click', () => {
    const entry = document.getElementById('btnSettingsEntry');
    if (entry) entry.click();
  });

  // ---- C18：主体底部信息栏（先留空，后续放 Agent 原生画面内容）----
  const mainStage = document.querySelector('.warp-main-stage');
  if (mainStage) {
    const stageFooter = document.createElement('div');
    stageFooter.className = 'agent-stage-footer';
    mainStage.appendChild(stageFooter);
  }

  // ---- C14：可拖拽宽度手柄 ----
  const resizer = document.createElement('div');
  resizer.className = 'simple-resizer';
  resizer.title = '拖拽调节侧栏宽度（图标等比缩放）';
  sidebar.appendChild(resizer);

  function applyWidth(px) {
    const w = Math.max(MIN_SIDEBAR_W, Math.min(MAX_SIDEBAR_W, Math.round(px)));
    sidebar.style.setProperty('--k', String(w / BASE_SIDEBAR_W));
    return w;
  }
  try {
    const saved = Number(localStorage.getItem(WIDTH_KEY));
    if (saved > 0) applyWidth(saved);
  } catch (_) { /* localStorage 不可用则用默认 */ }

  let dragging = false, startX = 0, startW = 0;
  resizer.addEventListener('pointerdown', (e) => {
    dragging = true;
    startX = e.clientX;
    startW = sidebar.getBoundingClientRect().width;
    resizer.classList.add('dragging');
    resizer.setPointerCapture(e.pointerId);
    e.preventDefault();
  });
  resizer.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    sidebar.dataset.sbWidth = String(applyWidth(startW + (e.clientX - startX)));
  });
  const endDrag = () => {
    if (!dragging) return;
    dragging = false;
    resizer.classList.remove('dragging');
    try { localStorage.setItem(WIDTH_KEY, sidebar.dataset.sbWidth || String(BASE_SIDEBAR_W)); } catch (_) {}
  };
  resizer.addEventListener('pointerup', endDrag);
  resizer.addEventListener('pointercancel', endDrag);

  // ---- 悬停面板（hoverDelayMs 400）----
  const hover = document.createElement('div');
  hover.className = 'simple-hover';
  hover.setAttribute('role', 'tooltip');
  document.body.appendChild(hover);
  let hoverTimer = null;

  function ageText(s) {
    if (s === null || s === undefined) return '—';
    if (s < 60) return s + ' 秒前';
    if (s < 3600) return Math.floor(s / 60) + ' 分钟前';
    if (s < 86400) return Math.floor(s / 3600) + ' 小时前';
    return Math.floor(s / 86400) + ' 天前';
  }
  function esc(s) {
    return String(s === null || s === undefined ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  // 浏览器 mock 模式：app.js 不给 agent 行写 title，只能按显示名反查 id。
  // 壳模式：title 第一段就是 agent id（app.js:1485）。
  const MOCK_ID_BY_NAME = {
    'Claude 会诊实例': 'claude-consult',
    'Quorum': 'quorum',
    '人类观察员': 'human',
    'DSH 主会话（求助方）': 'dsh-main',
    'DeepSeek Harness 主会话': 'dsh-main',
    'opencode 主会话（求助方）': 'opencode-main',
    'OpenCode CLI Agent': 'opencode-main',
    'pi 会诊实例': 'pi-consult',
    'Claude 主会话（求助方）': 'claude-main',
    'Claude 桌面端主会话': 'claude-main',
    'ChatGPT (网页版 AI)': 'chatgpt-web',
    'DeepSeek 网页版': 'deepseek-web'
  };

  function rowAgentId(row) {
    const title = row.dataset.simpleTitle || row.title || '';
    const head = title.split(' · ')[0].trim();
    if (head) return head;
    const el = row.querySelector('.item-title-text');
    const name = el ? el.textContent.trim() : '';
    return MOCK_ID_BY_NAME[name] || name || null;
  }

  const MOCK_STATE_BY_NAME = {
    'Claude 会诊实例': 'busy', 'Quorum': 'busy', '人类观察员': 'waiting',
    'DSH 主会话（求助方）': 'waiting', 'DeepSeek Harness 主会话': 'waiting',
    'opencode 主会话（求助方）': 'failed', 'OpenCode CLI Agent': 'failed',
    'pi 会诊实例': 'done', 'Claude 主会话（求助方）': 'done', 'Claude 桌面端主会话': 'done',
    'ChatGPT (网页版 AI)': 'idle', 'DeepSeek 网页版': 'idle'
  };
  // MOCK 演示用的段数（真实模式用 snapshot 的 open_threads）
  const MOCK_SEGMENTS = {
    'Claude 会诊实例': 3, 'Quorum': 2, '人类观察员': 1, 'DSH 主会话（求助方）': 1,
    'DeepSeek Harness 主会话': 1, 'opencode 主会话（求助方）': 4, 'OpenCode CLI Agent': 4,
    'pi 会诊实例': 2, 'Claude 主会话（求助方）': 1, 'Claude 桌面端主会话': 2,
    'ChatGPT (网页版 AI)': 0, 'DeepSeek 网页版': 0
  };
  function mockStateOf(row) {
    const el = row.querySelector('.item-title-text');
    const n = el ? el.textContent.trim() : '';
    return MOCK_STATE_BY_NAME[n] || 'idle';
  }
  function mockSegmentsOf(row) {
    const el = row.querySelector('.item-title-text');
    const n = el ? el.textContent.trim() : '';
    return MOCK_SEGMENTS[n] === undefined ? 1 : MOCK_SEGMENTS[n];
  }
  function detailOf(row) {
    const id = rowAgentId(row);
    if (SOURCE.isMock()) {
      const el = row.querySelector('.item-title-text');
      const st = mockStateOf(row);
      return { name: el ? el.textContent.trim() : id, runtime: 'mock', role: 'mock', wake: 'mock',
               state: st, openThreads: mockSegmentsOf(row), waiting: st === 'waiting',
               lastTitle: 'MOCK：最近线程标题', ageS: 83 };
    }
    const snap = SOURCE.snapshot();
    const a = (snap && snap.agents || []).find((x) => x.id === id);
    if (!a) return null;
    return { name: a.display_name || id, runtime: a.runtime, role: a.role, wake: a.wake_mode,
             state: a.state, openThreads: a.open_threads, waiting: a.waiting_on_you,
             lastThread: a.last_thread_title, ageS: a.last_event_age_s };
  }

  function showHover(row) {
    const d = detailOf(row);
    if (!d) return;
    hover.innerHTML =
      '<div class="sh-name">' + esc(d.name) + '</div>' +
      '<div class="sh-meta">' + esc(d.runtime) + ' · ' + esc(d.role) + ' · ' + esc(d.wake) + '</div>' +
      '<div class="sh-state" style="--sc:' + stateColor(d.state) + '"><span class="sh-dot"></span>' + esc(STATE_LABEL[d.state] || '空闲') + '</div>' +
      '<dl class="sh-rows">' +
        '<div class="sh-row"><dt>进行中</dt><dd>' + (d.openThreads || 0) + ' 个线程</dd></div>' +
        '<div class="sh-row"><dt>等你</dt><dd>' + (d.waiting ? '是' : '否') + '</dd></div>' +
        '<div class="sh-row"><dt>最近线程</dt><dd>' + esc(d.lastTitle || '—') + '</dd></div>' +
        '<div class="sh-row"><dt>最近活跃</dt><dd>' + ageText(d.ageS) + '</dd></div>' +
      '</dl>' +
      '<div class="sh-hint">' + (SOURCE.isMock() ? 'MOCK 假数据 · ' : '') + '点击进入该 Agent</div>';
    hover.classList.add('on');
    const r = row.getBoundingClientRect();
    hover.style.left = (r.right + 10) + 'px';
    const h = hover.offsetHeight;
    let top = r.top + r.height / 2 - h / 2;
    top = Math.max(8, Math.min(top, window.innerHeight - h - 8));
    hover.style.top = top + 'px';
  }
  function hideHover() { hover.classList.remove('on'); }
  function bindHover(row) {
    if (row.dataset.simpleBound) return;
    row.dataset.simpleBound = '1';
    row.addEventListener('mouseenter', () => {
      if (hoverTimer) clearTimeout(hoverTimer);
      hoverTimer = setTimeout(() => showHover(row), HOVER_DELAY);
    });
    row.addEventListener('mouseleave', () => {
      if (hoverTimer) clearTimeout(hoverTimer);
      hoverTimer = null;
      hideHover();
    });
    row.addEventListener('focus', () => showHover(row));
    row.addEventListener('blur', hideHover);
  }

  /**
   * 环：用转译过来的真实 usage-meter/arcs.ts —— usageArcs() + arcPath()。
   * 画法对齐 UsageRing.tsx:62-94（track 全段 + 彩色弧 round）。
   * Quorum 无「消耗百分比」，故每段 percent 取 100。
   */
  /**
   * 活 bot：真 1:1。BotActor 是参考项目的状态机（idle/working/asking/done），
   * paintMark 在 canvas 上程序化绘制；claude 额外走 Clawd 精灵表。
   * 每个 mark 一个 canvas + 一个 actor，装配顺序与 BotMark.tsx 一致。
   */
  let BOTS = null;
  const botMarks = new Map();
  const TINT_CACHE = new Map();   // C7：纯黑 logo 铺色后的 dataURL 缓存

  async function loadBots() {
    if (BOTS !== null) return BOTS;
    try { BOTS = await import('./vendor/bots/index.js'); }
    catch (err) { console.warn('[sidebar-simple] bot 系统加载失败，回落静态 logo：', err); BOTS = false; }
    return BOTS;
  }

  /** Quorum agent id → 参考项目的 vendor key（垫片 resolveVendorKey） */
  function vendorKeyOf(id) {
    return BOTS && BOTS.resolveVendorKey ? BOTS.resolveVendorKey(String(id || '')) : String(id || '');
  }

  /**
   * HUDArtwork 三路（抄 HUDArtwork.tsx）：
   *   tint  → maskImage 把图当蒙版，background 铺 tint（对 SVG 同样有效）
   *   无图  → 字符 glyph
   */
  function buildArtwork(row, state) {
    const icon = row.querySelector('.item-icon-wrapper');
    if (!icon) return null;
    // C6 修复：decorateRow 先 icon.innerHTML='' 会抹掉原始 <img>，
    // 所以先把 src/glyph 记在 dataset 上（第一次 decorate 时），之后从这里取。
    let src = row.dataset.sbLogoSrc;
    let glyph = row.dataset.sbLogoGlyph;
    if (src === undefined || glyph === undefined) {
      // decorateRow 已先 innerHTML='' 抹掉 <img>；原始 HTML 存在 dataset.simpleIcon。
      // 从那里解析 src / glyph（比 querySelector 可靠）。
      const original = row.dataset.simpleIcon || '';
      const m = original.match(/<img[^>]+src=["']([^"']+)["']/i);
      if (m) src = m[1];
      const g = original.match(/<span[^>]*>([^<]+)<\/span>/i);
      if (g) glyph = g[1].trim();
      row.dataset.sbLogoSrc = src || '';
      row.dataset.sbLogoGlyph = glyph || '';
    }
    if (!src) src = LOGO_FALLBACK[rowAgentId(row)] || '';
    const vendorPng = vendorLogoOf(row);
    const tint = vendorTintOf(row) || brandTint(row);
    const span = document.createElement('span');
    span.className = 'sart';
    span.setAttribute('role', 'img');
    if (vendorPng) {
      // C7：原厂多色 PNG 直接作为背景图（不用 maskImage），保留每一像素。
      span.classList.add('img', 'png');
      const needTint = Boolean(vendorTintOf(row));   // 纯黑图：chatgpt / pi
      if (needTint) {
        // 只对纯黑原图铺参考项目的固定色（与 bot artwork.ts 的 source-in 同口径）。
        const key = 'tinted:' + vendorPng + ':' + tint;
        let url = TINT_CACHE.get(key);
        if (url) {
          span.style.backgroundImage = 'url("' + url + '")';
        } else {
          const c = document.createElement('canvas');
          c.width = c.height = 128;
          const ctx = c.getContext('2d');
          const img = new Image();
          img.onload = () => {
            if (!ctx || !span.isConnected) return;
            ctx.drawImage(img, 0, 0, 128, 128);
            ctx.globalCompositeOperation = 'source-in';
            ctx.fillStyle = tint;
            ctx.fillRect(0, 0, 128, 128);
            const dataUrl = c.toDataURL();
            TINT_CACHE.set(key, dataUrl);
            span.style.backgroundImage = 'url("' + dataUrl + '")';
          };
          img.src = vendorPng;
          span.style.backgroundImage = 'url("' + vendorPng + '")';  // 加载前先用原图占位
        }
      } else {
        span.style.backgroundImage = 'url("' + vendorPng + '")';
      }
      span.style.backgroundPosition = 'center';
      span.style.backgroundRepeat = 'no-repeat';
      span.style.backgroundSize = 'contain';
    } else if (src) {
      // 无原厂 PNG：自有 SVG + 厂商色 mask（C6 口径）
      span.classList.add('img');
      span.style.maskImage = 'url("' + src + '")';
      span.style.webkitMaskImage = 'url("' + src + '")';
      span.style.maskPosition = 'center';
      span.style.maskRepeat = 'no-repeat';
      span.style.maskSize = 'contain';
      span.style.background = tint;
    } else {
      span.classList.add('glyph');
      span.textContent = glyph || '>';
      span.style.color = tint;
    }
    return span;
  }

  /** 视觉身份：logo 去重用的 key（src 或 glyph）。 */
  function logoIdentity(row) {
    // C7：按最终展示的 logo 去重——原厂 PNG 各不相同（chatgpt/deepseek/opencode/pi
    // 用的是不同 PNG），不能用 app.js 的原始 SVG src（agentmode/terminal 会撞车）。
    const png = vendorLogoOf(row);
    if (png) return 'png:' + png;
    const src = row.dataset.sbLogoSrc;
    const glyph = row.dataset.sbLogoGlyph;
    return src ? 'img:' + src : 'glyph:' + (glyph || rowAgentId(row));
  }

  function mountBot(row, state, segments, phase) {
    const icon = row.querySelector('.item-icon-wrapper');
    if (!icon || !BOTS) return null;
    const key = vendorKeyOf(rowAgentId(row));
    // C10：BotMark 在参考项目里被放进一个 size=logo 的 span（SmallHUDPreview.tsx:209），
    // paintMark 的 left/top 偏移就是按这个父容器算的。我们这里环容器是 52px、
    // logo 是 29px，若把 canvas 直接挂进环容器就会偏左上 (52-29)/2≈11px。
    // 加一个 logo 尺寸的居中宿主，偏移就天然正确，且不用改 vendor 代码。
    const LOGO_SIZE = Math.round(CFG.simpleSize * 0.55);
    const host = document.createElement('span');
    host.className = 'sbot-host active';   // C11：active 态套用对称呼吸缩放
    host.style.width = host.style.height = LOGO_SIZE + 'px';
    icon.appendChild(host);
    const canvas = document.createElement('canvas');
    // 不设 width/height/left/top：paintMark 自己按 extent 算并写 style
    canvas.style.position = 'absolute';
    canvas.style.zIndex = '2';
    canvas.style.pointerEvents = 'none';
    host.appendChild(canvas);
    // onNoArtwork：loadArtwork 是异步的，createBotMark 同步返回时还不知道
    // 有没有素材。等 Promise 落定时若发现没素材，卸掉空 canvas 并补静态 logo
    // （HUDArtwork 的 glyph 路）——否则 canvas 保持 300x150 盖住整个图标位。
    let alive = true;
    const mark = BOTS.createBotMark(canvas, key, isLight(), {
      size: LOGO_SIZE,
      state: BOTS.botPhaseState(phase || 'idle'),
    }, () => {
      if (!alive) return;
      alive = false;
      botMarks.delete(row);
      canvas.remove();
      host.remove();
      const art = buildArtwork(row, state);
      if (art && !icon.querySelector('.sart')) icon.appendChild(art);
    }, true /* pinCenter: bot 始终居于环心，只保留缩放呼吸与表情动画 */);
    if (!mark) {
      // 同步失败（拿不到 2d context）：同样补静态 logo
      alive = false;
      canvas.remove();
      host.remove();
      const art = buildArtwork(row, state);
      if (art) icon.appendChild(art);
      return null;
    }
    const entry = { canvas, host, mark };
    botMarks.set(row, entry);
    applyBot(row, state, segments, phase);
    return entry;
  }

  function applyBot(row, state, segments, phase) {
    const entry = botMarks.get(row);
    if (!entry || !BOTS) return;
    const botState = BOTS.botPhaseState(phase || 'idle');
    if (state === 'failed') {
      // 失败是一个已发生的状态：抬头徽标 cross（BotSign），不是「在问」
      botState.badge = 'failed';
    }
    entry.mark.set(botState, Math.round(CFG.simpleSize * 0.55), false);
  }

  /**
   * C8：接回 bot 动画。规则照 SmallHUDPreview.tsx:195-208：
   *   - active（working/asking/done）→ 挂 BotMark canvas（活的小生物）
   *   - idle → 静态原厂 PNG logo
   * bot 系统只在 ?sbc=simple 动态 import，默认路径零成本。
   */
  const isActivePhase = (p) => p === 'working' || p === 'asking' || p === 'done';

  function ensureBots(row, state, segments, phase) {
    // idle：确保没有 bot、显示静态 logo
    if (!isActivePhase(phase)) {
      if (botMarks.has(row)) unmountBot(row, state);
      return;
    }
    if (botMarks.has(row)) { applyBot(row, state, segments, phase); return; }
    void loadBots().then((bots) => {
      if (!bots) return;
      if (!row.isConnected || row.dataset.sbState !== state) return;
      // 状态可能在 loadBots 异步期间变了：用最新 phase 再判一次
      const latest = phaseOf(row, Number(row.dataset.sbIndex || 0));
      if (!isActivePhase(latest)) return;
      const icon = row.querySelector('.item-icon-wrapper');
      if (!icon || icon.querySelector('canvas')) return;
      const art = icon.querySelector('.sart');
      if (art) art.remove();
      if (!mountBot(row, state, segments, latest)) {
        const fallback = buildArtwork(row, state);
        if (fallback && !icon.querySelector('.sart')) icon.appendChild(fallback);
      }
    });
  }

  function unmountBot(row, state) {
    const entry = botMarks.get(row);
    if (!entry) return;
    entry.mark.dispose();
    entry.canvas.remove();
    if (entry.host) entry.host.remove();
    botMarks.delete(row);
    // C8：从 active → idle 时把静态原厂 PNG 放回去（否则图标位空了）
    const icon = row.querySelector('.item-icon-wrapper');
    if (icon && !icon.querySelector('.sart')) {
      const art = buildArtwork(row, state === undefined ? (row.dataset.sbState || 'idle') : state);
      if (art) icon.appendChild(art);
    }
  }

  const SVGNS = 'http://www.w3.org/2000/svg';

  function icon0(row, sel) {
    const icon = row.querySelector('.item-icon-wrapper');
    return icon ? icon.querySelector(sel) : null;
  }

  function ringSvg(segments, state) {
    const svg = document.createElementNS(SVGNS, 'svg');
    svg.classList.add('sring');
    svg.setAttribute('aria-hidden', 'true');
    if (!HUD) return svg;
    const n = Math.max(0, Math.min(4, Math.floor(segments || 0)));
    const spec = HUD.simpleRingSpec(CFG.simpleSize, CFG.ringWidth);   // arcs.ts simpleRingSpec
    // C8：改成参考图 simple-mode-tour 的**单段弧**画法（UsageRing.tsx:62-94 两层画法）：
    //   1 个整圈 track（暗色）+ 1 条彩色弧，弧长 = open_threads / 4。
    //   n=0 → 只画暗色 track 整圈，不画彩色弧。
    // 用 HUD 的真实原语 arcPath/isWholeRing/markTrack/usageArcs，公式逐行对齐。
    // （没直接用 drawRing 是因为它内置 percent>0.3 阈值会把 1/4 弧过滤掉。）
    const arcs = HUD.usageArcs('segments', 1, spec);   // 一个整圈
    const track = HUD.markTrack(isLight());            // mark-windows.ts markTrack
    const color = stateColor(state);
    const center = spec.size / 2;
    svg.setAttribute('viewBox', '0 0 ' + spec.size + ' ' + spec.size);
    svg.setAttribute('width', String(spec.size));
    svg.setAttribute('height', String(spec.size));
    arcs.forEach((arc) => {
      const whole = HUD.isWholeRing(arc);
      // 第一层：track 整圈
      const t = document.createElementNS(SVGNS, 'path');
      t.setAttribute('d', HUD.arcPath(center, arc, arc.start, arc.end));
      t.setAttribute('fill', 'none');
      t.setAttribute('stroke', track);
      t.setAttribute('stroke-width', String(arc.width));
      t.setAttribute('stroke-linecap', whole ? 'butt' : 'round');
      t.classList.add('strack');
      svg.appendChild(t);
      // 第二层：彩色弧 = threads/4（fill = start + (end-start)*percent/100）
      if (n > 0) {
        const fill = arc.start + ((arc.end - arc.start) * n) / 4;
        const f = document.createElementNS(SVGNS, 'path');
        f.setAttribute('d', HUD.arcPath(center, arc, arc.start, fill));
        f.setAttribute('fill', 'none');
        f.setAttribute('stroke', color);
        f.setAttribute('stroke-width', String(arc.width));
        f.setAttribute('stroke-linecap', 'round');
        f.classList.add('scolor');
        svg.appendChild(f);
      }
    });
    return svg;
  }

  /**
   * 五态 → BotPhase，以及「无活跃 agent 时第一个自动演干活中」。
   * 后者抄 SmallHUDPreview.tsx:200-207：
   *   vendor.waiting > 0 ? "asking"
   *     : vendor.working > 0 || (!hasActiveVendor && index === 0) ? "working"
   *     : "idle"
   * 这让 HUD 永远有一个活物在动——参考项目截图里总有一个在呼吸就是这个原因。
   */
  function anyActive() {
    if (SOURCE.isMock()) {
      return Object.values(MOCK_STATE_BY_NAME).some((st) => st === 'busy' || st === 'waiting' || st === 'failed');
    }
    const snap = SOURCE.snapshot();
    return (snap && snap.agents || []).some((a) => a.state === 'busy' || a.state === 'waiting' || a.state === 'failed');
  }

  function phaseOf(row, index) {
    const state = stateOf(row);
    if (state === null) return null;
    if (state === 'waiting') return 'asking';
    if (state === 'failed') return 'asking';        // 失败不是「在问」：抬头徽标表达
    if (state === 'busy') return 'working';
    if (!anyActive() && index === 0) return 'working';   // ← 参考项目的生命感来源
    return state === 'done' ? 'done' : 'idle';
  }

  function stateOf(row) {
    if (SOURCE.isMock()) return mockStateOf(row);
    if (!SOURCE.authoritative()) return null;
    const snap = SOURCE.snapshot();
    const hit = (snap && snap.agents || []).find((a) => a.id === rowAgentId(row));
    return hit ? hit.state : 'idle';
  }

  function segmentsOf(row) {
    if (SOURCE.isMock()) return mockSegmentsOf(row);
    const d = detailOf(row);
    return d ? d.openThreads : 0;
  }

  // Quorum 五态 → 参考项目的 level（statusColor 口径）
  const STATE_TO_LEVEL = { busy: 'normal', waiting: 'warning', failed: 'critical', done: 'normal', idle: 'stale' };
  const STATE_LABEL = { busy: '会诊中', waiting: '等你', failed: '失败', done: '刚完成', idle: '空闲' };

  /**
   * C7：原厂多色 logo（用户明确授权解除「不引第三方商标图」约束）。
   * 素材来自 refs/agent-hud-open/src/packages/hud/src/assets/*.png，按 agent id
   * 直接引用多色原图（不用 maskImage 铺单色），对齐 simple-mode-tour.webp。
   *
   * 深色栏适配（照参考源码 agent-artwork.ts:145-147 的口径，不是自创单色 mask）：
   *   - opencode 深色栏用 opencode-dark.png（否则白块刺眼）
   *   - chatgpt / pi 原图是纯黑，深色栏看不见 → 参考源码对 ChatGPT 固定铺
   *     #10a37f，对 template 类（pi）深色铺 #ffffff。这里只对这两类铺色，
   *     claude / deepseek 保留完整多色原图像素。
   */
  const VENDOR_PNG = {
    'claude-consult': 'assets/claude.png', 'claude-main': 'assets/claude.png', 'claude': 'assets/claude.png',
    'chatgpt-web': 'assets/chatgpt.png', 'openai': 'assets/chatgpt.png',
    'deepseek-web': 'assets/deepseek.png', 'deepseek': 'assets/deepseek.png',
    'opencode-main': 'assets/opencode-dark.png', 'opencode-consult': 'assets/opencode-dark.png', 'opencode': 'assets/opencode-dark.png',
    'pi-consult': 'assets/pi.png', 'pi': 'assets/pi.png',
  };
  const ALPHA_TINT = { 'chatgpt-web': '#10a37f', 'openai': '#10a37f', 'pi-consult': '#ffffff', 'pi': '#ffffff' };
  function vendorLogoOf(row) { return VENDOR_PNG[rowAgentId(row)] || null; }
  function vendorTintOf(row) { return ALPHA_TINT[rowAgentId(row)] || null; }

  // 品牌色兜底（无原厂 PNG 的 agent，如 dsh-main / human / quorum）：沿用 C6
  // 的自有 SVG + 厂商色 mask，保证「一眼能认出是谁」。
  const BRAND_TINT = {
    'dsh-main': '#4d8fd6', 'quorum': '#6c96b4', 'human': '#e0b060',
  };
  function brandTint(row) { return BRAND_TINT[rowAgentId(row)] || '#e4eef5'; }
  const LOGO_FALLBACK = {
    'dsh-main': '', 'human': 'assets/quorum-logo.svg', 'quorum': 'assets/quorum-logo.svg',
  };

  /**
   * 环色：tokens.ts statusColor 口径——
   * critical #ff453a / warning #ffd23f / normal #3ddc84 / stale #8e8e93
   */
  function stateColor(state) {
    const lvl = STATE_TO_LEVEL[state] || 'stale';
    return lvl === 'critical' ? '#ff453a'
      : lvl === 'warning' ? '#ffd23f'
      : lvl === 'normal' ? '#3ddc84'
      : '#8e8e93';
  }

  function alertFill(tone) {
    return isLight()
      ? (tone === 'warning' ? '#a8521c' : '#2f62d0')
      : (tone === 'warning' ? '#e9a16d' : '#82aaff');
  }

  /**
   * C6：宣传图只画 5 个。选出「值得看的 5 个」——活跃态优先（busy/waiting/failed），
   * 再按原顺序补到 5 个；其余加 .sb-hidden 只做视觉隐藏（DOM 仍在，app.js 的
   * 引用和点击跳转到原生 Agent 页都不受影响）。
   */
  function selectVisibleAgents() {
    const rows = Array.from(agentList.children).filter((r) => r.classList.contains('warp-list-item'));
    const rank = (s) => (s === 'busy' || s === 'waiting' || s === 'failed') ? 0
      : s === 'done' ? 1 : 2;
    const scored = rows.map((row, i) => ({
      row, i, s: row.dataset.sbState || stateOf(row),
      // C7：有原厂 PNG 的 agent 优先——宣传图的 5 个 mark 是 5 个不同厂商的 logo，
      // 让 chatgpt/deepseek 这些空闲厂商也能占据一格，5 个原厂 PNG 全部被用到。
      png: Boolean(vendorLogoOf(row)),
    }));
    scored.sort((a, b) => Number(b.png) - Number(a.png) || rank(a.s) - rank(b.s) || a.i - b.i);
    // C6：按 logo 去重——同一个 SVG/glyph 只占一格，避免两个 Claude 星重复出现；
    // 参考图的 5 个 mark 是 5 种不同身份。
    const seen = new Set();
    const picked = [];
    for (const x of scored) {
      if (picked.length >= CFG.visibleAgents) break;
      const key = logoIdentity(x.row);
      if (seen.has(key)) continue;
      seen.add(key);
      picked.push(x.row);
    }
    const chosen = new Set(picked);
    rows.forEach((row) => row.classList.toggle('sb-hidden', !chosen.has(row)));
    return rows.filter((r) => chosen.has(r));
  }

  function decorateRow(row, index) {
    if (!row.classList.contains('warp-list-item')) return;
    const state = stateOf(row);
    if (state === null) { undecorateRow(row); return; }
    const segments = segmentsOf(row);
    const phase = phaseOf(row, index);
    const sig = state + ':' + segments + ':' + phase;
    const already = row.dataset.sbSig === sig && row.querySelector('.sring');
    const first = row.dataset.sbState === undefined;
    row.dataset.sbState = state;
    row.dataset.sbSig = sig;
    row.dataset.sbIndex = String(index);
    if (already) {
      // 只换环色 + bot 相位，不重建 DOM（源码 useTween 也是原地过渡）
      const color = icon0(row, '.scolor');
      if (color) color.setAttribute('stroke', stateColor(state));
      // C8：状态变了要切换 bot / 静态 logo
      ensureBots(row, state, segments, phase);
      return;
    }

    const icon = row.querySelector('.item-icon-wrapper');
    if (!icon) return;
    if (row.dataset.simpleIcon === undefined) row.dataset.simpleIcon = icon.innerHTML;
    icon.innerHTML = '';
    icon.appendChild(ringSvg(segments, state));

    // HUD 模块（真实 arcs/tokens）是懒加载的：首帧可能还没到位，画出来是空 svg。
    // 到位后用真几何重画（幂等，同一 sig 只画一次）。
    void loadHUD().then(() => {
      if (!row.isConnected || row.dataset.sbSig !== sig) return;
      const ic = row.querySelector('.item-icon-wrapper');
      if (!ic) return;
      const old = ic.querySelector('.sring');
      const fresh = ringSvg(segments, state);
      if (old) old.replaceWith(fresh); else ic.insertBefore(fresh, ic.firstChild);
    });

    // 先放静态 logo 保证首帧有内容；bot 系统到位后换成活的（见 ensureBots）
    const art = buildArtwork(row, state);
    if (art) icon.appendChild(art);
    ensureBots(row, state, segments, phase);

    const old = icon.querySelector('.sdot');
    if (old) old.remove();
    if (state === 'waiting') {
      const dot = document.createElement('span');
      dot.className = 'sdot';
      dot.style.background = alertFill('warning');   // #e9a16d 暗 / #a8521c 亮
      dot.style.boxShadow = '0 0 0 2px ' + (isLight() ? '#f8f8fa' : '#000');
      icon.appendChild(dot);
    }

    if (row.dataset.simpleTitle === undefined) row.dataset.simpleTitle = row.title || '';
    row.title = row.dataset.simpleTitle + ' · ' + STATE_LABEL[state];
    bindHover(row);

    if (first) {
      row.style.opacity = '0';
      row.style.transform = 'translateY(5px)';   // entryDistance 5
      requestAnimationFrame(() => {
        row.style.transition = 'opacity .4s cubic-bezier(.2,.8,.2,1), transform .4s cubic-bezier(.2,.8,.2,1)';
        row.style.opacity = '1';
        row.style.transform = 'none';
      });
    }
  }

  function undecorateRow(row) {
    if (row.dataset.sbState === undefined) return;
    delete row.dataset.sbState;
    delete row.dataset.sbSig;
    unmountBot(row);
    const icon = row.querySelector('.item-icon-wrapper');
    if (icon && row.dataset.simpleIcon !== undefined) icon.innerHTML = row.dataset.simpleIcon;
  }

  function paint() {
    // 先确保所有行都带了状态，再选可见的 5 个
    Array.from(agentList.children).forEach((row, i) => decorateRow(row, i));
    const visible = selectVisibleAgents();
    // 重排被隐藏行的 sbSig 不影响；只给可见行重新编号 index（生命感用 index 0）
    visible.forEach((row, i) => decorateRow(row, i));

    const counts = { busy: 0, waiting: 0, failed: 0, done: 0, idle: 0 };
    for (const row of agentList.children) {
      const s = row.dataset.sbState;
      if (Object.prototype.hasOwnProperty.call(counts, s)) counts[s]++;
    }
    window.__sidebarSimple = {
      variant: 'simple', agents: counts, decorated: visible.filter((r) => r.dataset.sbState).length,
      visible: visible.length, total: agentList.children.length,
    };
    if (typeof SOURCE.refresh === 'function') SOURCE.refresh();
  }

  let mini = false;
  const toggle = document.getElementById('btnLayoutToggle');
  if (toggle) {
    toggle.addEventListener('click', () => {
      setTimeout(() => {
        sidebar.style.display = 'flex';
        mini = !mini;
        sidebar.classList.toggle('mini', mini);
        paint();   // 主题/尺寸变了，重画以刷新 mask 与色值
      }, 0);
    });
  }

  let queued = false;
  function schedule() {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; paint(); });
  }
  new MutationObserver(schedule).observe(agentList, { childList: true });
  const agentGroup = agentList.closest('.sidebar-group');
  if (agentGroup) new MutationObserver(schedule).observe(agentGroup, { childList: true });

  SOURCE.subscribe(() => paint());

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', paint, { once: true });
  } else {
    paint();
  }

  console.warn('[sidebar-simple] 方案 C3 · 分段环 + HUDArtwork 三路 logo + tokens.ts 色板，逐条抄源码。');
})();
