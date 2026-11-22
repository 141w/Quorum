/**
 * 群聊气泡变体（方案 C21，?bubble=1）
 *
 * 装饰器模式：不改 app.js 主体。app.js 用 createWarpBlock() 生成 6 种块级消息
 * （warp-block / agent-surface-card / sys-line / chat-row 等），本脚本在它们渲染后
 * 用 CSS + 一层薄 DOM 包裹把它们呈现成气泡：
 *   - human（自己）靠右；agent/quorum 靠左，带圆形 logo 头像
 *   - 系统消息居中细条
 *   - 保留原语义内容（上下文包折叠、markdown、采纳/驳回决策条、复制按钮）
 *
 * 只在 ?bubble=1 时加载本 CSS/逻辑，默认路径零成本。
 */
(function () {
  'use strict';
  if (new URLSearchParams(location.search).get('bubble') !== '1') return;
  if (window.__groupBubbles) return;

  const CSS = `
/* ============================================================
   C24 气泡打磨
   - 主题化表面：深色半透明 / 浅色近白（修浅色模式下出现黑块）
   - 对比度：正文/元信息统一 --warp-text-sub（深 5.88:1 / 浅 4.87:1）
   - 状态描边透明度按实测调到 >=3:1（非文本对比度）
   - 浏览器表面：选区 / 光标 / 滚动条 / 焦点环 / 等宽数字
   ============================================================ */
.bubble-on {
  --bubble-surface: rgba(28,32,35,.62);
  --bubble-surface-own: rgba(108,150,180,.14);
  --bubble-shadow: 0 2px 10px rgba(0,0,0,.22);
  --bubble-shadow-hover: 0 4px 16px rgba(0,0,0,.32);
  --bubble-divider: rgba(228,238,245,.10);
  --sb-thumb: #7d8388;
  --sb-track: #23272a;
  --st-normal: rgba(61,220,132,.55);
  --st-warning: rgba(255,210,63,.50);
  --st-critical: rgba(255,69,58,.80);
  --st-human: rgba(108,150,180,.75);
  --st-stale: rgba(142,142,147,.78);
  color-scheme: dark;
}
:root[data-theme="light"] .bubble-on {
  --bubble-surface: rgba(255,255,255,.88);
  --bubble-surface-own: rgba(0,194,255,.10);
  --bubble-shadow: 0 2px 10px rgba(17,17,17,.10);
  --bubble-shadow-hover: 0 4px 16px rgba(17,17,17,.16);
  --bubble-divider: rgba(17,17,17,.12);
  --sb-thumb: #767a7e;
  --sb-track: #eef0f1;
  --st-normal: #0d7a55;
  --st-warning: #8a5c00;
  --st-critical: #a52a20;
  --st-human: #0a6d88;
  --st-stale: #707070;
  color-scheme: light;
}

/* 消息流：滚动条归入调色板（thumb vs track >=3:1） */
.bubble-on .warp-blocks-stream {
  display: flex; flex-direction: column; gap: 14px;
  padding: 18px 24px 22px; overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-color: var(--sb-thumb) var(--sb-track);
}
@supports not (scrollbar-color: auto) {
  .bubble-on .warp-blocks-stream::-webkit-scrollbar { width: 10px; }
  .bubble-on .warp-blocks-stream::-webkit-scrollbar-track { background: var(--sb-track); }
  .bubble-on .warp-blocks-stream::-webkit-scrollbar-thumb {
    background: var(--sb-thumb); border-radius: 6px;
    border: 2px solid var(--sb-track);
  }
}
.bubble-on .session-card { margin-bottom: 6px; }

/* 浏览器表面：选区与输入光标 */
.bubble-on ::selection { background: rgba(108,150,180,.38); color: #ffffff; }
:root[data-theme="light"] .bubble-on ::selection { background: rgba(0,194,255,.30); color: #111111; }
.bubble-on textarea, .bubble-on input { caret-color: var(--warp-accent); }

/* 焦点环：气泡内的可交互元素（复制 / 采纳 / 驳回 / 上下文包） */
.bubble-on .warp-block :focus-visible,
.bubble-on .agent-surface-card :focus-visible {
  outline: 2px solid var(--warp-accent);
  outline-offset: 2px;
  border-radius: 4px;
}

.bubble-wrap { display: flex; align-items: flex-start; gap: 9px; max-width: 100%; }
.bubble-wrap.own { flex-direction: row-reverse; }
.bubble-avatar {
  width: 26px; height: 26px; border-radius: 50%; flex-shrink: 0; overflow: hidden;
  background: var(--warp-surface-2); border: 1px solid var(--border-subtle);
  display: grid; place-items: center;
  box-shadow: 0 1px 3px rgba(0,0,0,.18);
}
.bubble-avatar img { width: 15px; height: 15px; opacity: .9; }
.bubble-avatar span {
  font-family: var(--font-mono); font-size: 11px; font-weight: 700;
  color: var(--warp-text-sub);
}
.bubble-col { display: flex; flex-direction: column; gap: 4px; max-width: min(74%, 720px); min-width: 0; }
.bubble-wrap.own .bubble-col { align-items: flex-end; }

/* 元信息：等宽数字 + 达标的对比度（不再用 text-hint） */
.bubble-meta {
  font-family: var(--font-mono); font-size: 10px; color: var(--warp-text-sub);
  padding: 0 2px; display: flex; gap: 8px; align-items: baseline;
  font-variant-numeric: tabular-nums;
  letter-spacing: .01em;
}
.bubble-meta .b-author { color: var(--warp-text-sub); font-weight: 600; }

.bubble-wrap.grouped { margin-top: -8px; }
.bubble-wrap.grouped .bubble-avatar { visibility: hidden; }
.bubble-wrap.grouped .bubble-meta { min-height: 0; margin-bottom: -2px; }
.bubble-wrap.grouped .bubble-meta .b-time { display: none; }

/* 气泡表面：主题化 + 状态描边 */
.bubble-on .warp-block,
.bubble-on .agent-surface-card,
.bubble-on .chat-row {
  position: relative;
  background: var(--bubble-surface);
  border: 1px solid var(--bubble-state, var(--border-subtle));
  border-radius: 12px; padding: 10px 13px;
  box-shadow: var(--bubble-shadow);
  max-width: 100%;
}
.bubble-wrap.own .warp-block,
.bubble-wrap.own .agent-surface-card,
.bubble-wrap.own .chat-row {
  background: var(--bubble-surface-own);
  border-bottom-right-radius: 3px;
}
.bubble-wrap:not(.own) .warp-block,
.bubble-wrap:not(.own) .agent-surface-card,
.bubble-wrap:not(.own) .chat-row { border-top-left-radius: 3px; }

/* 状态描边（透明度按实测 >=3:1 非文本对比度标定） */
.bubble-wrap.b-state-normal   { --bubble-state: var(--st-normal); }
.bubble-wrap.b-state-warning  { --bubble-state: var(--st-warning); }
.bubble-wrap.b-state-critical { --bubble-state: var(--st-critical); }
.bubble-wrap.b-state-stale    { --bubble-state: var(--st-stale); }
.bubble-wrap.b-state-human    { --bubble-state: var(--st-human); }

/* 小三角尾巴：用气泡自身的表面色 + 状态描边 */
.bubble-wrap .warp-block::before,
.bubble-wrap .agent-surface-card::before,
.bubble-wrap .chat-row::before {
  content: ''; position: absolute; top: 11px;
  width: 7px; height: 7px;
  background: var(--bubble-surface);
  border: 1px solid var(--bubble-state, var(--border-subtle));
  transform: rotate(45deg);
}
.bubble-wrap.own .warp-block::before,
.bubble-wrap.own .agent-surface-card::before,
.bubble-wrap.own .chat-row::before {
  right: -4px; border-left: none; border-bottom: none;
  background: var(--bubble-surface-own);
}
.bubble-wrap:not(.own) .warp-block::before,
.bubble-wrap:not(.own) .agent-surface-card::before,
.bubble-wrap:not(.own) .chat-row::before {
  left: -4px; border-right: none; border-top: none;
}
.bubble-wrap.grouped .warp-block::before,
.bubble-wrap.grouped .agent-surface-card::before,
.bubble-wrap.grouped .chat-row::before { display: none; }

/* hover：只加深阴影、不位移（读的时候不晃） */
.bubble-wrap .warp-block,
.bubble-wrap .agent-surface-card {
  transition: box-shadow .18s ease, border-color .18s ease;
}
.bubble-wrap .warp-block:hover,
.bubble-wrap .agent-surface-card:hover {
  box-shadow: var(--bubble-shadow-hover);
}

/* 动效：只给"新到达"的消息，历史消息不逐个入场 */
.bubble-wrap.enter { animation: bubble-in .28s cubic-bezier(.2,.8,.2,1) both; }
@keyframes bubble-in {
  from { opacity: 0; transform: translateY(6px); }
  to   { opacity: 1; transform: none; }
}
@media (prefers-reduced-motion: reduce) {
  .bubble-wrap.enter { animation: none; }
  .bubble-wrap .warp-block, .bubble-wrap .agent-surface-card { transition: none; }
}

.bubble-on .warp-block .block-inline-header,
.bubble-on .agent-surface-card .agent-card-header {
  border-bottom: 1px solid var(--bubble-divider); padding-bottom: 6px; margin-bottom: 6px;
}
.bubble-on .block-hover-actions { top: 6px; right: 8px; }

/* 系统消息：居中细条，达标的对比度 */
.bubble-on .sys-line {
  align-self: center; max-width: 80%;
  font-family: var(--font-mono); font-size: 10px; color: var(--warp-text-sub);
  background: transparent; border: none; box-shadow: none;
  padding: 3px 12px; text-align: center;
  font-variant-numeric: tabular-nums;
}

/* 空态：有引导的构图，而不是一行灰字 */
.bubble-on .stream-empty-hint {
  padding: 56px 24px 40px; text-align: center;
  display: flex; flex-direction: column; align-items: center; gap: 12px;
  font-family: var(--font-ui); font-size: 12px; line-height: 1.6;
  color: var(--warp-text-sub); max-width: 46ch;
}
.bubble-on .stream-empty-hint::before {
  content: ''; width: 26px; height: 26px; flex-shrink: 0;
  border: 1.5px solid var(--warp-text-sub); border-radius: 50%;
  opacity: .5;
}
`;

  const style = document.createElement('style');
  style.textContent = CSS;
  document.head.appendChild(style);

  const stream = document.getElementById('chatMessageStream');
  if (!stream) return;

  function messageMetaAt(index) {
    let groups = [];
    try { groups = JSON.parse(localStorage.getItem('agent_hub_warp_groups_v6') || '[]'); } catch (_) {}
    const msgs = (groups[0] && groups[0].messages) || [];
    return msgs[index] || null;
  }

  const AVATAR = {
    human: null, quorum: 'assets/quorum-logo.svg',
    'claude-consult': 'assets/claude.svg', 'claude-main': 'assets/claude.svg',
    'opencode-main': 'assets/terminal.svg', 'opencode-consult': 'assets/terminal.svg',
    'pi-consult': 'assets/terminal.svg', 'dsh-main': ''
  };
  const NAME = {
    human: '人类观察员', quorum: 'Quorum 群主',
    'claude-consult': 'Claude 会诊实例', 'claude-main': 'Claude 主会话',
    'opencode-main': 'OpenCode CLI', 'pi-consult': 'pi 会诊实例', 'dsh-main': 'DeepSeek Harness'
  };
  function avatarHtml(author) {
    const src = AVATAR[author];
    if (src) return '<img src="' + src + '" alt="">';
    if (author === 'dsh-main') return '<span>D</span>';
    return '<span>' + (NAME[author] || '?').slice(0, 1) + '</span>';
  }

  // 流里所有"消息 DOM"按顺序排列（含 sys-line）。它们与 group.messages 一一对应，
  // 所以按 DOM 顺序取第 i 条数据即可——即使 system 消息夹在中间也不会错位。
  function messageDomElements() {
    return Array.from(stream.children).filter((el) =>
      (el.classList.contains('warp-block') || el.classList.contains('agent-surface-card') ||
       el.classList.contains('chat-row') || el.classList.contains('sys-line')) &&
      !el.parentElement.classList.contains('bubble-wrap'));
  }

  // 动效纪律：首帧（历史消息）不加入场动画，只给之后"新到达"的消息——
  // 否则一屏历史同时逐个淡入，是分散的效果而不是一个有作者意图的瞬间。
  let primed = false;

  function wrapBlocks() {
    if (!stream.isConnected) return;
    document.body.classList.add('bubble-on');
    const elements = messageDomElements();
    let lastAuthor = null;   // 同作者连续消息合并：隐藏重复头像/作者名
    let wrapped = 0;
    const animate = primed;
    elements.forEach((block, i) => {
      const meta = messageMetaAt(i);
      const isSystem = block.classList.contains('sys-line');
      if (isSystem) {
        // 系统消息保持居中细条，不包气泡，也不打断"同作者"分组
        lastAuthor = null;
        return;
      }
      const author = (meta && (meta.author || meta.from)) || 'quorum';
      const own = author === 'human';
      const name = NAME[author] || (meta && meta.from) || 'Agent';
      const time = (meta && meta.time) || '';
      // 状态色：human 蓝；consult_ask 黄（等你）；consult_answer 绿（完成）；
      // failed/critical 红；其余灰。对齐 tokens.ts 的 LEVEL_FILL 口径。
      const type = (meta && meta.type) || '';
      let state = 'stale';
      if (own) state = 'human';
      else if (type === 'consult_ask') state = 'warning';
      else if (type === 'consult_answer') state = 'normal';
      else if (type === 'failed' || (meta && meta.badge === 'failed')) state = 'critical';
      const grouped = author === lastAuthor;   // 连续同一作者
      const wrap = document.createElement('div');
      wrap.className = 'bubble-wrap b-state-' + state + (own ? ' own' : '') +
        (grouped ? ' grouped' : '') + (animate ? ' enter' : '');
      const av = document.createElement('div');
      av.className = 'bubble-avatar';
      av.innerHTML = avatarHtml(author);
      const col = document.createElement('div');
      col.className = 'bubble-col';
      const m = document.createElement('div');
      m.className = 'bubble-meta';
      m.innerHTML = grouped
        ? '<span class="b-time">' + time + '</span>'
        : '<span class="b-author">' + name + '</span><span class="b-time">' + time + '</span>';
      col.appendChild(m);
      block.parentNode.insertBefore(wrap, block);
      wrap.appendChild(av);
      wrap.appendChild(col);
      col.appendChild(block);
      wrapped++;
      lastAuthor = author;
    });
    window.__groupBubbles = { variant: 'bubble', wrapped };
    primed = true;   // 首帧之后，新增的消息才走入场动画
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => setTimeout(wrapBlocks, 0), { once: true });
  else setTimeout(wrapBlocks, 0);

  let queued = false;
  new MutationObserver(() => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; wrapBlocks(); });
  }).observe(stream, { childList: true });
})();
