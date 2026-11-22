/**
 * Agent Hub — Warp Terminal Edition (1:1 Official Replica)
 * 采用 Warp 官方 Assets、SVG 图标与块级终端架构设计
 */

(function () {
  'use strict';

  const HUB_API_BASE = 'http://127.0.0.1:7676';
  const STORAGE_KEY_GROUPS = 'agent_hub_warp_groups_v6';

  // Electron 壳注入的桥。为空 = 浏览器里直接打开，保持原有 mock 行为。
  const SHELL = window.shell || null;

  const DEFAULTS = window.__quorumDefaults || { VENDOR_AGENTS: [], DEFAULT_GROUPS: [] };
  const VENDOR_AGENTS = DEFAULTS.VENDOR_AGENTS;
  const DEFAULT_GROUPS = DEFAULTS.DEFAULT_GROUPS;

  // 全局响应式状态
  const state = {
    groups: loadGroups(),
    agents: VENDOR_AGENTS,
    activeType: 'group', // 'group' | 'agent' | 'settings'
    activeId: 'group_general_consult',
    settingsPage: 'quorum', // 'quorum' | 'appearance' | 'limits' | 'agents' | 'about'
    currentContainerMode: 'official', // 'official' | 'iframe'
    pendingContextPackage: null,
    autocompleteIndex: 0,
    searchQuery: ''
  };

  // 壳模式（Electron）专用状态。壳不存业务事实：这里是 Hub 数据的只读镜像 + UI 选择。
  const live = {
    ready: false,
    hub: {
      online: false,
      reconnecting: false,
      baseUrl: '',
      home: '',
      tokenPresent: false,
      error: '连接中…'
    },
    agents: [],
    threads: [],
    groupMessages: [],
    quorum: null,
    events: [],
    localLines: [],
    selected: { type: 'channel', id: 'channel' },
    threadCache: new Map(),
    threadLoading: new Set(),
    seenEvents: new Set(),
    refreshTimer: null,
    banner: null,
    webPane: {
      mode: false,
      agentId: null,
      state: null,
      hiddenByModal: false
    },
    desktopApps: {},
    desktopPane: {
      mode: false,
      agentId: null,
      state: null,
      hiddenByModal: false
    },
    cliPane: {
      mode: false,
      agentId: null,
      state: null
    }
  };
  let cliTerm = null;
  let cliFit = null;
  /** 待执行的“打开 CLI 面板”帧：连点时必须取消上一帧，否则两帧都往同一个 term 实例上 open() */
  let cliOpenRaf = 0;

  function loadGroups() {
    try {
      const s = localStorage.getItem(STORAGE_KEY_GROUPS);
      if (s) {
        const p = JSON.parse(s);
        if (Array.isArray(p) && p.length > 0) return p;
      }
    } catch { /* 忽略 */ }
    return JSON.parse(JSON.stringify(DEFAULT_GROUPS));
  }

  // 清理旧版本 localStorage 键 (示例数据随版本切换丢弃)
  function cleanupLegacyStorage() {
    try {
      for (let v = 1; v <= 5; v++) localStorage.removeItem('agent_hub_warp_groups_v' + v);
    } catch { /* 忽略 */ }
  }

  function saveGroups() {
    try {
      localStorage.setItem(STORAGE_KEY_GROUPS, JSON.stringify(state.groups));
    } catch { /* 忽略 */ }
  }

  // DOM 节点引用
  const dom = {
    groupChatList: document.getElementById('groupChatList'),
    agentList: document.getElementById('agentList'),
    btnNewGroup: document.getElementById('btnNewGroup'),
    btnNewGroupSide: document.getElementById('btnNewGroupSide'),
    btnLayoutToggle: document.getElementById('btnLayoutToggle'),
    warpSidebar: document.getElementById('warpSidebar'),
    groupChatView: document.getElementById('groupChatView'),
    agentContainerView: document.getElementById('agentContainerView'),
    settingsView: document.getElementById('settingsView'),
    settingsNav: document.getElementById('settingsNav'),
    settingsContent: document.getElementById('settingsContent'),
    btnSettings: document.getElementById('btnSettings'),
    btnSettingsEntry: document.getElementById('btnSettingsEntry'),

    sessionNameInput: document.getElementById('sessionNameInput'),
    sessionSavedFlash: document.getElementById('sessionSavedFlash'),
    sessionTypeText: document.getElementById('sessionTypeText'),
    globalSearchInput: document.getElementById('globalSearchInput'),
    sidebarSearchInput: document.getElementById('sidebarSearchInput'),
    btnQuorumReview: document.getElementById('btnQuorumReview'),
    btnStopConsults: document.getElementById('btnStopConsults'),
    chatMessageStream: document.getElementById('chatMessageStream'),
    chatInput: document.getElementById('chatInput'),
    btnSendMessage: document.getElementById('btnSendMessage'),
    btnAttachContext: document.getElementById('btnAttachContext'),
    currentDispatchTag: document.getElementById('currentDispatchTag'),
    autocompletePanel: document.getElementById('autocompletePanel'),
    autocompleteList: document.getElementById('autocompleteList'),

    containerAgentName: document.getElementById('containerAgentName'),
    containerRuntimeTag: document.getElementById('containerRuntimeTag'),
    containerModeHint: document.getElementById('containerModeHint'),
    btnSegOfficialUI: document.getElementById('btnSegOfficialUI'),
    btnSegWebIframe: document.getElementById('btnSegWebIframe'),
    btnSegDesktop: document.getElementById('btnSegDesktop'),
    btnSegCli: document.getElementById('btnSegCli'),
    btnReloadWebPane: document.getElementById('btnReloadWebPane'),
    webPaneSlot: document.getElementById('webPaneSlot'),
    cliPaneSlot: document.getElementById('cliPaneSlot'),
    btnViewMcpConfig: document.getElementById('btnViewMcpConfig'),
    btnOpenExternal: document.getElementById('btnOpenExternal'),
    officialUiWrapper: document.getElementById('officialUiWrapper'),
    webIframeWrapper: document.getElementById('webIframeWrapper'),
    iframeUrlInput: document.getElementById('iframeUrlInput'),
    btnRefreshIframe: document.getElementById('btnRefreshIframe'),
    agentIframe: document.getElementById('agentIframe'),

    newGroupModal: document.getElementById('newGroupModal'),
    btnCloseNewGroupModal: document.getElementById('btnCloseNewGroupModal'),
    btnCancelNewGroup: document.getElementById('btnCancelNewGroup'),
    btnConfirmCreateGroup: document.getElementById('btnConfirmCreateGroup'),
    newGroupNameInput: document.getElementById('newGroupNameInput'),
    modalMemberList: document.getElementById('modalMemberList'),

    contextPackageModal: document.getElementById('contextPackageModal'),
    btnCloseContextModal: document.getElementById('btnCloseContextModal'),
    btnClearContext: document.getElementById('btnClearContext'),
    btnSaveContext: document.getElementById('btnSaveContext'),
    ctxTaskSummary: document.getElementById('ctxTaskSummary'),
    ctxQuestionFocus: document.getElementById('ctxQuestionFocus'),
    ctxFiles: document.getElementById('ctxFiles'),
    ctxConstraints: document.getElementById('ctxConstraints'),

    mcpConfigModal: document.getElementById('mcpConfigModal'),
    btnCloseMcpModal: document.getElementById('btnCloseMcpModal'),
    btnCloseMcpModalBtn: document.getElementById('btnCloseMcpModalBtn'),
    mcpConfigModalTitle: document.getElementById('mcpConfigModalTitle'),
    mcpConfigFilePath: document.getElementById('mcpConfigFilePath'),
    mcpConfigNote: document.getElementById('mcpConfigNote'),
    mcpConfigCode: document.getElementById('mcpConfigCode'),
    btnCopyMcpCode: document.getElementById('btnCopyMcpCode')
  };

  // ---------------------------------------------------------------------------
  // 渲染函数 (Renderers)
  // ---------------------------------------------------------------------------

  function matchesQuery(text) {
    if (!state.searchQuery) return true;
    return String(text).toLowerCase().includes(state.searchQuery);
  }

  function renderSidebar() {
    if (SHELL) return renderShellSidebar();
    // 1. 群聊列表 (支持搜索过滤)
    dom.groupChatList.innerHTML = '';
    state.groups.forEach((group) => {
      if (!matchesQuery(group.name) && !matchesQuery(group.id)) return;
      const active = state.activeType === 'group' && state.activeId === group.id;
      const el = document.createElement('div');
      el.className = `warp-list-item ${active ? 'active' : ''}`;
      el.innerHTML = `
        <div class="item-icon-wrapper">
          <img src="assets/new-conversation.svg" width="12" height="12" style="filter: brightness(1.2);">
        </div>
        <div class="item-title-block">
          <span class="item-title-text">${escapeHtml(group.name)}</span>
        </div>
        <span class="item-sub-text">~</span>
        <div class="row-hover-actions">
          <button class="row-action-btn act-rename" title="重命名">⋮</button>
          <button class="row-action-btn act-delete" title="删除群聊">×</button>
        </div>
      `;
      el.addEventListener('click', () => {
        state.activeType = 'group';
        state.activeId = group.id;
        renderSidebar();
        renderMainStage();
      });
      el.querySelector('.act-rename').addEventListener('click', (e) => {
        e.stopPropagation();
        state.activeType = 'group';
        state.activeId = group.id;
        renderSidebar();
        renderMainStage();
        setTimeout(() => { dom.sessionNameInput.focus(); dom.sessionNameInput.select(); }, 30);
      });
      el.querySelector('.act-delete').addEventListener('click', (e) => {
        e.stopPropagation();
        if (state.groups.length <= 1) { alert('至少保留一个群聊'); return; }
        if (!confirm(`确认删除群聊「${group.name}」？其中的会诊记录将一并删除。`)) return;
        state.groups = state.groups.filter(g => g.id !== group.id);
        if (state.activeId === group.id) {
          state.activeType = 'group';
          state.activeId = state.groups[0].id;
        }
        saveGroups();
        renderSidebar();
        renderMainStage();
      });
      dom.groupChatList.appendChild(el);
    });

    // 2. 各厂商标准 Agent 列表
    dom.agentList.innerHTML = '';
    state.agents.forEach((agent) => {
      if (!matchesQuery(agent.displayName) && !matchesQuery(agent.id) && !matchesQuery(agent.runtime) && !matchesQuery(agent.vendor)) return;
      const active = state.activeType === 'agent' && state.activeId === agent.id;
      const el = document.createElement('div');
      el.className = `warp-list-item ${active ? 'active' : ''}`;
      
      const iconHtml = agent.iconSvg 
        ? `<img src="${agent.iconSvg}" width="12" height="12" style="filter: brightness(1.4); vertical-align: middle;">`
        : `<span style="font-family:var(--font-mono); font-weight:700;">${agent.iconChar}</span>`;

      el.innerHTML = `
        <div class="item-icon-wrapper">${iconHtml}</div>
        <div class="item-title-block">
          <span class="item-title-text">${escapeHtml(agent.displayName)}</span>
        </div>
        <span class="item-sub-text">${agent.runtime}</span>
      `;
      el.addEventListener('click', () => {
        state.activeType = 'agent';
        state.activeId = agent.id;
        renderSidebar();
        renderMainStage();
      });
      dom.agentList.appendChild(el);
    });
  }

  function renderMainStage() {
    if (SHELL) return renderShellMain();
    if (state.activeType === 'settings') {
      dom.groupChatView.style.display = 'none';
      dom.agentContainerView.style.display = 'none';
      dom.settingsView.style.display = 'flex';
      renderSettings();
      return;
    }
    // 离开设置页：必须把设置视图藏回去（浏览器模式同理）
    dom.settingsView.style.display = 'none';
    if (state.activeType === 'group') {
      dom.groupChatView.style.display = 'flex';
      dom.agentContainerView.style.display = 'none';
      renderGroupChat();
    } else {
      dom.groupChatView.style.display = 'none';
      dom.agentContainerView.style.display = 'flex';
      renderAgentContainer();
    }
  }

  function renderGroupChat() {
    const group = state.groups.find(g => g.id === state.activeId) || state.groups[0];
    if (!group) return;

    // 会话卡片: 名称 + 类型行 + 成员药珠
    dom.sessionNameInput.value = group.name;
    dom.sessionTypeText.textContent = `会诊频道 · ${group.members.length} 位成员`;
    // 渲染块级流 (Warp Blocks) — 保留会话卡片, 清空其余块
    [...dom.chatMessageStream.children].forEach(ch => { if (ch.id !== 'sessionCard' && ch.id !== 'streamEmptyHint') ch.remove(); });
    const hint = document.getElementById('streamEmptyHint');
    if (hint) hint.style.display = (group.messages || []).length ? 'none' : 'block';
    (group.messages || []).forEach((msg) => {
      const block = createWarpBlock(msg);
      if (block) dom.chatMessageStream.appendChild(block);
    });

    setTimeout(() => {
      dom.chatMessageStream.scrollTop = dom.chatMessageStream.scrollHeight;
    }, 20);
  }

  function createWarpBlock(msg) {
    const wrapper = document.createElement('div');
    const timeStr = msg.time || '';

    // 1. 系统审计行 (Warp 纯文本系统行)
    if (msg.type === 'system') {
      wrapper.className = 'sys-line';
      wrapper.innerHTML = `
        <span class="tag">${escapeHtml(msg.tag || 'hub // 系统')}</span>
        <span>${escapeHtml(msg.text)}</span>
        <span class="ts">${timeStr}</span>
      `;
      return wrapper;
    }

    // 2. 人类指令块 — Warp 终端命令块 (内联 '❯ ~/path (duration)' 头, 无卡片描边)
    if (msg.type === 'human') {
      wrapper.className = 'warp-block';
      wrapper.innerHTML = `
        <div class="block-hover-actions">
          <button class="action-icon-btn copy-btn" title="复制内容">
            <img src="assets/copy.svg" width="10" height="10" style="filter: brightness(1.2);">
            <span>复制</span>
          </button>
        </div>
        <div class="block-inline-header">
          <span class="hdr-prompt">❯</span>
          <span class="hdr-path">${escapeHtml(msg.path || '~/Quorum')}</span>
          <span class="hdr-duration">(${escapeHtml(msg.duration || '0.000s')})</span>
          <span class="hdr-time">${timeStr}</span>
        </div>
        <div class="block-command-text">${escapeHtml(msg.text)}</div>
      `;
      bindBlockCopy(wrapper, msg.text);
      return wrapper;
    }

    // 3. 跨 Agent 会诊求助卡 (Warp agent surface card: 主色方块 + from ➔ to + ContextPackage)
    if (msg.type === 'consult_ask') {
      wrapper.className = 'agent-surface-card';
      const ctx = msg.context || {};
      const ctxId = 'ctx_' + Math.random().toString(16).slice(2, 8);

      wrapper.innerHTML = `
        <div class="block-hover-actions">
          <button class="action-icon-btn copy-btn" title="复制内容">
            <img src="assets/copy.svg" width="10" height="10" style="filter: brightness(1.2);">
            <span>复制</span>
          </button>
        </div>
        <div class="agent-card-header">
          <span class="agent-card-square accent"></span>
          <span class="agent-card-title">${escapeHtml(msg.from)} ➔ ${escapeHtml(msg.to)}</span>
          <span class="agent-card-chevron">›</span>
        </div>
        <div class="agent-card-body">
          <div style="color: var(--warp-text-hint); font-size: 11px;">线程：${escapeHtml(msg.threadId || '—')} · ${timeStr}</div>
          <div style="margin-top: 4px;">${escapeHtml(msg.question || '')}</div>
          <div class="context-accordion">
            <button class="context-toggle-header" type="button">
              ▾ 上下文包（方案 4.3 规范）
            </button>
            <div id="${ctxId}" class="context-keyval-view" style="display: none;">
              <div class="kv-row"><span class="kv-k">task_summary:</span><span class="kv-v">${escapeHtml(ctx.task_summary || '-')}</span></div>
              <div class="kv-row"><span class="kv-k">question_focus:</span><span class="kv-v">${escapeHtml(ctx.question_focus || '-')}</span></div>
              <div class="kv-row"><span class="kv-k">files:</span><span class="kv-v">${escapeHtml((ctx.files || []).join(', ') || '-')}</span></div>
              <div class="kv-row"><span class="kv-k">constraints:</span><span class="kv-v" style="color: var(--warp-ansi-red);">${escapeHtml((ctx.constraints || []).join('; ') || '-')}</span></div>
            </div>
          </div>
        </div>
      `;
      const toggle = wrapper.querySelector('.context-toggle-header');
      if (toggle) {
        toggle.addEventListener('click', () => {
          const body = document.getElementById(ctxId);
          if (body) body.style.display = body.style.display === 'none' ? 'flex' : 'none';
        });
      }
      bindBlockCopy(wrapper, msg.question);
      return wrapper;
    }

    // 4. 会诊实例答复卡 (琥珀方块 + consult output + ✓exit code + Accept/Reject 决策条)
    if (msg.type === 'consult_answer') {
      wrapper.className = 'agent-surface-card';
      const stats = msg.stats || null;
      const isManual = !stats;
      const isAdopted = msg.resolution === 'adopted';
      const isRejected = msg.resolution === 'rejected';

      wrapper.innerHTML = `
        <div class="block-hover-actions">
          <button class="action-icon-btn copy-btn" title="复制内容">
            <img src="assets/copy.svg" width="10" height="10" style="filter: brightness(1.2);">
            <span>复制</span>
          </button>
        </div>
        <div class="agent-card-header">
          <span class="agent-card-square amber"></span>
          <span class="agent-card-title">${escapeHtml(msg.from)} // 会诊输出</span>
          <span class="agent-card-chevron">›</span>
        </div>
        <div class="agent-card-body">
          <div style="color: var(--warp-text-hint); font-size: 11px; margin-bottom: 4px;">${isManual ? `答复 · ${timeStr}` : `✓ 退出码 ${stats.exitCode} · ${timeStr}`}</div>
          ${formatMarkdown(msg.text || '')}
        </div>
        <div class="agent-card-footer">
          <span class="stats-info">${isManual ? 'hub reply' : `${stats.duration} · ${stats.tokens} tokens · ${stats.cost}`}</span>
          <div class="decision-btn-group">
            ${SHELL
              ? ''
              : isAdopted
                ? `<span class="status-capsule adopted">✓ 已采纳</span>`
                : isRejected
                  ? `<span class="status-capsule rejected">✗ 已驳回</span>`
                  : `
                    <button class="warp-btn primary accept-btn" data-id="${msg.id}">采纳 <span class="kbd-hint">⏎</span></button>
                    <button class="warp-btn outline reject-btn" data-id="${msg.id}">驳回</button>
                  `}
          </div>
        </div>
      `;

      bindBlockCopy(wrapper, msg.text);

      const btnA = wrapper.querySelector('.accept-btn');
      if (btnA) {
        btnA.addEventListener('click', () => {
          msg.resolution = 'adopted';
          saveGroups();
          renderGroupChat();
        });
      }
      const btnR = wrapper.querySelector('.reject-btn');
      if (btnR) {
        btnR.addEventListener('click', () => {
          msg.resolution = 'rejected';
          saveGroups();
          renderGroupChat();
        });
      }

      return wrapper;
    }

    // 4b. 线程贴条 (note)
    if (msg.type === 'note') {
      wrapper.className = 'quorum-line';
      wrapper.innerHTML = `
        <span class="tag">note // ${escapeHtml(msg.from || 'system')}</span>
        <span>${escapeHtml(msg.text)}</span>
        <span class="ts">${timeStr}</span>
      `;
      return wrapper;
    }

    // 5. Quorum 巡检行
    if (msg.type === 'quorum') {
      wrapper.className = 'quorum-line';
      wrapper.innerHTML = `
        <span class="tag">quorum // 巡检报告</span>
        <span>${escapeHtml(msg.text)}</span>
        <span class="ts">${timeStr}</span>
      `;
      return wrapper;
    }

    return null;
  }
  function bindBlockCopy(blockEl, content) {
    const btn = blockEl.querySelector('.copy-btn');
    if (!btn) return;
    btn.addEventListener('click', () => {
      navigator.clipboard.writeText(content).then(() => {
        const span = btn.querySelector('span');
        if (span) {
          const orig = span.textContent;
          span.textContent = '已复制';
          // C24：bgreen #1ca05a 仅 4.28:1；换成同调色板 ansi-green #57c78a（6.83:1）
          span.style.color = 'var(--warp-ansi-green)';
          setTimeout(() => {
            span.textContent = orig;
            span.style.color = '';
          }, 1200);
        }
      });
    });
  }

  // ---------------------------------------------------------------------------
  // 各厂商标准 Agent 原样容器 (保持纯净，仅做容器)
  // ---------------------------------------------------------------------------

  function renderAgentContainer() {
    const agent = state.agents.find(a => a.id === state.activeId) || state.agents[0];
    if (!agent) return;

    dom.containerAgentName.textContent = agent.displayName;
    dom.containerRuntimeTag.textContent = agent.runtime;
    dom.iframeUrlInput.value = agent.webUrl || 'https://chat.deepseek.com';

    if (state.currentContainerMode === 'official') {
      dom.officialUiWrapper.style.display = 'block';
      dom.webIframeWrapper.style.display = 'none';
      dom.btnSegOfficialUI.classList.add('active');
      dom.btnSegWebIframe.classList.remove('active');
      renderOfficialUi(agent);
    } else {
      dom.officialUiWrapper.style.display = 'none';
      dom.webIframeWrapper.style.display = 'flex';
      dom.btnSegOfficialUI.classList.remove('active');
      dom.btnSegWebIframe.classList.add('active');
      if (dom.agentIframe.getAttribute('data-id') !== agent.id) {
        dom.agentIframe.src = agent.webUrl || 'about:blank';
        dom.agentIframe.setAttribute('data-id', agent.id);
      }
    }
  }

  function renderOfficialUi(agent) {
    dom.officialUiWrapper.innerHTML = '';

    // DeepSeek 官方原样容器
    if (agent.runtime === 'dsh' || agent.vendor === 'DeepSeek') {
      const el = document.createElement('div');
      el.style.cssText = 'height:100%; display:flex; background:#0d1117; color:#c9d1d9; font-family:var(--font-sans);';
      el.innerHTML = `
        <div style="width:200px; background:#161b22; border-right:1px solid #30363d; padding:12px; display:flex; flex-direction:column; gap:8px;">
          <button style="padding:6px 10px; border-radius:4px; background:#238636; color:#fff; border:none; font-size:12px; font-weight:600; cursor:pointer;">+ 开启新会话</button>
          <div style="font-size:11px; color:#8b949e; margin-top:8px;">历史会话</div>
          <div style="font-size:12px; color:#58a6ff; padding:4px 6px; background:#21262d; border-radius:4px;">跨厂商总线会诊</div>
        </div>
        <div style="flex:1; display:flex; flex-direction:column; justify-content:space-between; padding:20px;">
          <div style="max-width:720px; margin:0 auto; width:100%; display:flex; flex-direction:column; gap:12px;">
            <div style="font-weight:600; font-size:14px; color:#f0f6fc;">DeepSeek-R1 (深度思考)</div>
            <div style="background:#161b22; border-left:3px solid #58a6ff; padding:10px 12px; border-radius:0 4px 4px 0; font-size:12px; color:#8b949e;">
              已深度思考：正在通过 MCP stdio 挂载于 Agent Hub 隔离容器中运行...
            </div>
            <div style="font-size:13px; line-height:1.6;">
              DeepSeek 原生交互工作台已就绪。所有跨 Agent 协同请在左侧「群聊」中发起。
            </div>
          </div>
          <div style="max-width:720px; margin:0 auto; width:100%; background:#161b22; border:1px solid #30363d; border-radius:8px; padding:10px 12px;">
            <input type="text" placeholder="向 DeepSeek 发送指令..." style="width:100%; background:transparent; border:none; outline:none; color:#fff; font-size:13px;">
          </div>
        </div>
      `;
      dom.officialUiWrapper.appendChild(el);
      return;
    }

    // Claude 官方原样容器
    if (agent.runtime === 'claude' || agent.vendor === 'Anthropic') {
      const el = document.createElement('div');
      el.style.cssText = 'height:100%; display:flex; flex-direction:column; justify-content:space-between; background:#21201c; color:#ece8e1; padding:32px 20px;';
      el.innerHTML = `
        <div style="max-width:680px; margin:0 auto; width:100%;">
          <div style="font-size:22px; font-weight:500; margin-bottom:16px;">Claude 3.7 Sonnet</div>
          <div style="display:grid; grid-template-columns:1fr 1fr; gap:10px;">
            <div style="background:#2b2926; border:1px solid #3d3a36; padding:12px; border-radius:6px; font-size:12px;">代码评审与方案反思</div>
            <div style="background:#2b2926; border:1px solid #3d3a36; padding:12px; border-radius:6px; font-size:12px;">无头会诊与第二意见</div>
          </div>
        </div>
        <div style="max-width:680px; margin:0 auto; width:100%; background:#2b2926; border:1px solid #4a4640; border-radius:8px; padding:12px;">
          <input type="text" placeholder="回复 Claude..." style="width:100%; background:transparent; border:none; outline:none; color:#ece8e1; font-size:13px;">
        </div>
      `;
      dom.officialUiWrapper.appendChild(el);
      return;
    }

    // 默认终端容器
    const el = document.createElement('div');
    el.style.cssText = 'height:100%; background:#0c0d10; color:#a6accd; font-family:var(--font-mono); padding:16px; font-size:12px;';
    el.innerHTML = `
      <div><span style="color: var(--warp-ansi-blue);">~</span> <span style="color: var(--warp-ansi-green);">${agent.runtime}</span> --容器模式</div>
      <div style="color: var(--warp-text-hint);">[AgentHub] 桥接已连接：dist/mcp-shim.js</div>
      <div style="color: var(--warp-ansi-green);">[就绪] ${agent.displayName} 隔离容器已激活。</div>
    `;
    dom.officialUiWrapper.appendChild(el);
  }

  // ---------------------------------------------------------------------------
  // 交互逻辑
  // ---------------------------------------------------------------------------

  function handleSendMessage() {
    if (SHELL) return shellSendMessage();
    const text = dom.chatInput.value.trim();
    if (!text) return;

    const group = state.groups.find(g => g.id === state.activeId);
    if (!group) return;

    const timeStr = new Date().toTimeString().slice(0, 8);

    // 人类指令 Block
    group.messages.push({
      id: 'blk_' + Date.now(),
      type: 'human',
      author: 'human',
      path: '~/Quorum',
      time: timeStr,
      text: text
    });
    dom.chatInput.value = '';
    autoResizeTextarea(dom.chatInput);

    // 触发 Warp 跨 Agent 会诊 Block
    setTimeout(() => {
      const askMsg = {
        id: 'ask_' + Date.now(),
        type: 'consult_ask',
        from: 'dsh-main',
        to: 'claude-consult',
        threadId: 'thr_' + Math.random().toString(16).slice(2, 8),
        time: new Date().toTimeString().slice(0, 8),
        question: text,
        context: state.pendingContextPackage || {
          task_summary: '群内协同任务',
          question_focus: text.slice(0, 40),
          files: ['src/main.ts'],
          constraints: ['只读会诊']
        }
      };
      group.messages.push(askMsg);
      saveGroups();
      renderGroupChat();

      // 会诊专家返回
      setTimeout(() => {
        group.messages.push({
          id: 'ans_' + Date.now(),
          type: 'consult_answer',
          from: 'claude-consult',
          time: new Date().toTimeString().slice(0, 8),
          stats: { duration: '11.4s', tokens: 720, cost: '$0.038', exitCode: 0 },
          resolution: 'pending',
          text: `针对「${text}」的代码评审建议：\n1. **设计符合规范**：各模块遵循单一职责；\n2. **实现红线**：必须通过 \`--strict-mcp-config\` 防范递归求助死循环。`
        });
        state.pendingContextPackage = null;
        dom.btnAttachContext.classList.remove('active');
        saveGroups();
        renderGroupChat();
      }, 1200);

    }, 300);

    saveGroups();
    renderGroupChat();
  }

  function handleQuorumReview() {
    if (SHELL) return shellQuorumReview();
    const group = state.groups.find(g => g.id === state.activeId);
    if (!group) return;

    group.messages.push({
      id: 'stew_' + Date.now(),
      type: 'quorum',
      author: 'quorum',
      time: new Date().toTimeString().slice(0, 8),
      text: `【Quorum 巡检诊断】通道健康度 100%，无循环求助死锁，全场 Agent 状态正常。`
    });
    saveGroups();
    renderGroupChat();
  }

  function handleEmergencyStop() {
    if (SHELL) return shellEmergencyStop();
    if (!confirm('确认执行急停？杀掉全场所有正在运行的无头会诊进程组！')) return;

    const group = state.groups.find(g => g.id === state.activeId);
    const pushSystem = (text) => {
      if (!group) return;
      group.messages.push({
        id: 'stop_' + Date.now(),
        type: 'system',
        author: 'system',
        time: new Date().toTimeString().slice(0, 8),
        text
      });
      saveGroups();
      renderGroupChat();
    };

    // 浏览器页面没有 Hub token（Hub 只认 Authorization 头），这里如实展示 401；
    // Electron 壳里由 main 进程持 token 调用，见 shellEmergencyStop。
    fetch(`${HUB_API_BASE}/v1/stop`, { method: 'POST' })
      .then((res) => {
        if (!res.ok) throw new Error('HTTP ' + res.status + '（浏览器页面没有 Hub token；壳内走 main 进程）');
        return res.json().catch(() => ({}));
      })
      .then((data) => pushSystem('🛑 急停完成：终止 ' + (data.killed || 0) + ' 个会诊进程'))
      .catch((err) => pushSystem('⚠️ 急停失败：' + (err && err.message ? err.message : String(err))));
  }

  // ---------------------------------------------------------------------------
  // @ 补全下拉逻辑 (Warp Autocomplete)
  // ---------------------------------------------------------------------------

  function updateAutocomplete() {
    const val = dom.chatInput.value;
    const lastAt = val.lastIndexOf('@');
    if (lastAt !== -1 && lastAt >= val.length - 20) {
      const query = val.slice(lastAt + 1).toLowerCase();
      const filtered = state.agents.filter(a => a.id.toLowerCase().includes(query) || a.displayName.toLowerCase().includes(query));
      if (filtered.length > 0) {
        dom.autocompleteList.innerHTML = '';
        filtered.forEach((a, idx) => {
          const item = document.createElement('div');
          item.className = `ac-item ${idx === state.autocompleteIndex ? 'selected' : ''}`;
          const iconH = a.iconSvg ? `<img src="${a.iconSvg}" width="12" height="12">` : `<span>${a.iconChar}</span>`;
          item.innerHTML = `
            <div class="ac-icon">${iconH}</div>
            <span>${a.id}</span>
            <span class="ac-desc">${a.displayName}</span>
          `;
          item.addEventListener('click', () => {
            applyAutocomplete(a.id);
          });
          dom.autocompleteList.appendChild(item);
        });
        dom.autocompletePanel.style.display = 'block';
        return;
      }
    }
    dom.autocompletePanel.style.display = 'none';
  }

  function applyAutocomplete(agentId) {
    const val = dom.chatInput.value;
    const lastAt = val.lastIndexOf('@');
    if (lastAt !== -1) {
      dom.chatInput.value = val.slice(0, lastAt) + '@' + agentId + ' ';
    }
    dom.currentDispatchTag.textContent = '@' + agentId;
    dom.autocompletePanel.style.display = 'none';
    dom.chatInput.focus();
    autoResizeTextarea(dom.chatInput);
  }

  function autoResizeTextarea(el) {
    el.style.height = 'auto';
    el.style.height = Math.min(el.scrollHeight, 120) + 'px';
  }

  // ---------------------------------------------------------------------------
  // 工具与启动
  // ---------------------------------------------------------------------------

  function escapeHtml(s) {
    if (!s) return '';
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function formatMarkdown(t) {
    if (!t) return '';
    let h = escapeHtml(t);
    h = h.replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>');
    h = h.replace(/`([^\`]+)`/g, '<code>$1</code>');
    h = h.replace(/\n/g, '<br>');
    return h;
  }

  function openNewGroupModal() {
    dom.newGroupNameInput.value = `新协同群 ${state.groups.length + 1}`;
    dom.modalMemberList.innerHTML = '';
    state.agents.forEach(a => {
      const l = document.createElement('label');
      l.className = 'member-opt';
      l.innerHTML = `<input type="checkbox" value="${a.id}" checked> <span>${a.displayName} (${a.vendor})</span>`;
      dom.modalMemberList.appendChild(l);
    });
    dom.newGroupModal.style.display = 'flex';
    dom.newGroupNameInput.focus();
  }

  function initEvents() {
    // 全局搜索 (顶栏 + 侧栏双向同步, 过滤会话/Agent)
    const onSearchInput = (fromEl) => {
      state.searchQuery = fromEl.value.trim().toLowerCase();
      if (dom.globalSearchInput !== fromEl) dom.globalSearchInput.value = fromEl.value;
      if (dom.sidebarSearchInput !== fromEl) dom.sidebarSearchInput.value = fromEl.value;
      renderSidebar();
    };
    dom.globalSearchInput.addEventListener('input', () => onSearchInput(dom.globalSearchInput));
    dom.sidebarSearchInput.addEventListener('input', () => onSearchInput(dom.sidebarSearchInput));
    dom.globalSearchInput.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { dom.globalSearchInput.value = ''; onSearchInput(dom.globalSearchInput); }
      if (e.key === 'Enter') {
        const first = dom.groupChatList.firstElementChild || dom.agentList.firstElementChild;
        if (first) first.click();
      }
    });

    // 会话卡片名称即改即存
    dom.sessionNameInput.addEventListener('change', () => {
      const group = state.groups.find(g => g.id === state.activeId);
      if (group) {
        const val = dom.sessionNameInput.value.trim();
        if (val) {
          group.name = val;
          saveGroups();
          renderSidebar();
          dom.sessionSavedFlash.style.display = 'inline-block';
          setTimeout(() => {
            dom.sessionSavedFlash.style.display = 'none';
          }, 1200);
        } else {
          dom.sessionNameInput.value = group.name;
        }
      }
    });

    // 发送与键盘导航
    dom.chatInput.addEventListener('input', () => {
      updateAutocomplete();
      autoResizeTextarea(dom.chatInput);
    });

    dom.chatInput.addEventListener('keydown', (e) => {
      if (dom.autocompletePanel.style.display === 'block') {
        const items = dom.autocompleteList.querySelectorAll('.ac-item');
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          state.autocompleteIndex = (state.autocompleteIndex + 1) % items.length;
          items.forEach((it, i) => it.classList.toggle('selected', i === state.autocompleteIndex));
          return;
        }
        if (e.key === 'ArrowUp') {
          e.preventDefault();
          state.autocompleteIndex = (state.autocompleteIndex - 1 + items.length) % items.length;
          items.forEach((it, i) => it.classList.toggle('selected', i === state.autocompleteIndex));
          return;
        }
        if (e.key === 'Enter' || e.key === 'Tab') {
          e.preventDefault();
          const sel = items[state.autocompleteIndex];
          if (sel) {
            const agentId = sel.querySelector('span:nth-child(2)').textContent;
            applyAutocomplete(agentId);
          }
          return;
        }
        if (e.key === 'Escape') {
          dom.autocompletePanel.style.display = 'none';
          return;
        }
      }

      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        handleSendMessage();
      }
    });

    dom.btnSendMessage.addEventListener('click', handleSendMessage);

    // 新建群聊
    dom.btnNewGroup.addEventListener('click', openNewGroupModal);
    if (dom.btnNewGroupSide) dom.btnNewGroupSide.addEventListener('click', openNewGroupModal);

    // 布局开关: 收起 / 展开左侧栏
    if (dom.btnLayoutToggle) {
      dom.btnLayoutToggle.addEventListener('click', () => {
        dom.warpSidebar.style.display = dom.warpSidebar.style.display === 'none' ? 'flex' : 'none';
      });
    }
    dom.btnCloseNewGroupModal.addEventListener('click', () => dom.newGroupModal.style.display = 'none');
    dom.btnCancelNewGroup.addEventListener('click', () => dom.newGroupModal.style.display = 'none');
    dom.btnConfirmCreateGroup.addEventListener('click', () => {
      const name = dom.newGroupNameInput.value.trim() || '新群聊';
      const members = [];
      dom.modalMemberList.querySelectorAll('input:checked').forEach(c => members.push(c.value));
      const newG = {
        id: 'g_' + Date.now(),
        name: name,
        pinned: true,
        members: members.length > 0 ? members : ['dsh-main', 'claude-consult', 'human'],
        messages: [{
          id: 'init_' + Date.now(),
          type: 'system',
          author: 'system',
          time: new Date().toTimeString().slice(0, 8),
          text: `频道「${name}」已创建。`
        }]
      };
      state.groups.unshift(newG);
      saveGroups();
      dom.newGroupModal.style.display = 'none';
      state.activeType = 'group';
      state.activeId = newG.id;
      renderSidebar();
      renderMainStage();
    });

    // 上下文包
    dom.btnAttachContext.addEventListener('click', () => {
      dom.contextPackageModal.style.display = 'flex';
    });
    dom.btnCloseContextModal.addEventListener('click', () => dom.contextPackageModal.style.display = 'none');
    dom.btnClearContext.addEventListener('click', () => {
      state.pendingContextPackage = null;
      dom.btnAttachContext.classList.remove('active');
      dom.contextPackageModal.style.display = 'none';
    });
    dom.btnSaveContext.addEventListener('click', () => {
      state.pendingContextPackage = {
        task_summary: dom.ctxTaskSummary.value.trim() || '未指定',
        question_focus: dom.ctxQuestionFocus.value.trim() || '未指定',
        files: dom.ctxFiles.value.split(/[,\n]/).map(s=>s.trim()).filter(Boolean),
        constraints: [dom.ctxConstraints.value.trim()].filter(Boolean)
      };
      dom.btnAttachContext.classList.add('active');
      dom.contextPackageModal.style.display = 'none';
    });

    // 容器切换
    dom.btnSegOfficialUI.addEventListener('click', () => {
      state.currentContainerMode = 'official';
      renderAgentContainer();
    });
    dom.btnSegWebIframe.addEventListener('click', () => {
      state.currentContainerMode = 'iframe';
      renderAgentContainer();
    });
    dom.btnRefreshIframe.addEventListener('click', () => {
      const url = dom.iframeUrlInput.value.trim();
      if (url) dom.agentIframe.src = url;
    });

    // MCP 配置（浏览器预览：不读取本机真实配置）
    dom.btnViewMcpConfig.addEventListener('click', () => {
      const a = state.agents.find(x => x.id === state.activeId) || state.agents[0];
      dom.mcpConfigModalTitle.textContent = `${a.displayName} // MCP 接入配置`;
      dom.mcpConfigFilePath.textContent = '浏览器预览模式 · 不读取本机配置';
      if (dom.mcpConfigNote) dom.mcpConfigNote.textContent = '真实配置路径、安装状态与完整示例请在 Electron 壳中查看；这里只是占位示例，token 由 agent-hub install 写入。';
      dom.mcpConfigCode.textContent = JSON.stringify({
        mcpServers: {
          agenthub: {
            type: 'stdio',
            command: 'node',
            args: ['<repo>/dist/mcp-shim.js'],
            env: { AGENT_HUB_URL: 'http://127.0.0.1:7676', AGENT_HUB_TOKEN: '<由 agent-hub install 写入>' }
          }
        }
      }, null, 2);
      dom.mcpConfigModal.style.display = 'flex';
    });
    dom.btnCloseMcpModal.addEventListener('click', () => dom.mcpConfigModal.style.display = 'none');
    dom.btnCloseMcpModalBtn.addEventListener('click', () => dom.mcpConfigModal.style.display = 'none');
    dom.btnCopyMcpCode.addEventListener('click', () => {
      navigator.clipboard.writeText(dom.mcpConfigCode.textContent).then(() => {
        dom.btnCopyMcpCode.textContent = '已复制!';
        setTimeout(() => { dom.btnCopyMcpCode.textContent = '复制配置'; }, 1200);
      });
    });

    // 外部打开
    dom.btnOpenExternal.addEventListener('click', () => {
      const a = state.agents.find(x => x.id === state.activeId);
      if (a && a.webUrl) window.open(a.webUrl, '_blank');
    });

    // 巡检与急停
    dom.btnQuorumReview.addEventListener('click', handleQuorumReview);
    dom.btnStopConsults.addEventListener('click', handleEmergencyStop);

    // 设置页
    if (dom.btnSettings) dom.btnSettings.addEventListener('click', () => openSettings('quorum'));
    if (dom.btnSettingsEntry) dom.btnSettingsEntry.addEventListener('click', () => openSettings('quorum'));
  }

  // ---------------------------------------------------------------------------
  // 壳模式 (Electron)：Hub 真实数据；壳不存业务事实
  // ---------------------------------------------------------------------------

  const FEED_EVENT_KINDS = new Set([
    'thread.created', 'consult.started', 'consult.finished', 'consult.timeout',
    'thread.closed', 'thread.deleted', 'group.cleared', 'ask.pending_manual', 'limit.hit',
    'quorum.review_started', 'quorum.review_finished', 'quorum.action', 'quorum.suggested',
    'quorum.skipped', 'quorum.error', 'quorum.dispatch', 'quorum.dispatch_finished',
    'quorum.dispatch_finished', 'quorum.dispatch_failed',
    // 旧事件名 steward.*（历史回放时仍会出现）
    'steward.review_started', 'steward.review_finished', 'steward.action', 'steward.suggested',
    'steward.skipped', 'steward.error', 'steward.dispatch', 'steward.dispatch_finished',
    'steward.dispatch_failed'
  ]);

  function initShellMode() {
    document.body.classList.add('shell-mode');

    if (dom.sessionNameInput) {
      dom.sessionNameInput.readOnly = true;
      dom.sessionNameInput.title = '线程/频道名称来自 Hub，壳内不可改名';
    }
    if (dom.btnNewGroup) dom.btnNewGroup.style.display = 'none';
    if (dom.btnNewGroupSide) dom.btnNewGroupSide.style.display = 'none';
    if (dom.btnAttachContext) dom.btnAttachContext.style.display = 'none';
    if (dom.btnSegWebIframe) dom.btnSegWebIframe.textContent = '网页版';
    if (dom.btnSegDesktop) dom.btnSegDesktop.textContent = '桌面应用';
    if (dom.btnSegCli) dom.btnSegCli.textContent = '命令行';
    if (dom.btnSegOfficialUI) dom.btnSegOfficialUI.textContent = 'Agent 信息';
    if (dom.btnViewMcpConfig) dom.btnViewMcpConfig.textContent = 'MCP 接入';
    if (dom.agentIframe) {
      // 厂商页面普遍禁止被 iframe（frame-ancestors），壳里不保留这个死视图。
      dom.agentIframe.remove();
    }

    const titles = document.querySelectorAll('.sidebar-group .group-title');
    if (titles[0]) titles[0].textContent = '线程 / 频道';
    if (titles[1]) titles[1].textContent = '智能体';

    dom.chatInput.placeholder = '给全局频道发消息… @Quorum 可触发群主巡检';
    createShellBanner();
    bindShellEvents();

    window.addEventListener('resize', () => requestAnimationFrame(syncPaneBounds));
    window.addEventListener('resize', () => requestAnimationFrame(fitCliPane));
    if (dom.webPaneSlot && typeof ResizeObserver !== 'undefined') {
      new ResizeObserver(() => syncPaneBounds()).observe(dom.webPaneSlot);
    }
    if (dom.webPaneSlot) {
      dom.webPaneSlot.addEventListener('click', () => {
        if (live.desktopPane.mode) SHELL.activateDesktopPane().catch(() => {});
      });
    }

    SHELL.desktopApps()
      .then((apps) => {
        live.desktopApps = apps || {};
        if (live.selected.type === 'agent') renderShellAgent();
      })
      .catch(() => {});

    SHELL.onWebPaneState((state) => {
      if (!state || state.agentId !== live.webPane.agentId) return;
      live.webPane.state = state;
      updatePaneHint();
      if (live.webPane.mode && state.status === 'ready') {
        requestAnimationFrame(syncWebPaneBounds);
      }
      publishShellState();
    });

    SHELL.onDesktopPaneState((state) => {
      if (!state || state.agentId !== live.desktopPane.agentId) return;
      live.desktopPane.state = state;
      updatePaneHint();
      if (live.desktopPane.mode && state.active) requestAnimationFrame(syncDesktopPaneBounds);
      publishShellState();
    });

    SHELL.onPtyData((payload) => {
      if (!payload || payload.agentId !== live.cliPane.agentId || !cliTerm) return;
      cliTerm.write(String(payload.data || ''));
    });

    SHELL.onPtyState((state) => {
      if (!state || state.agentId !== live.cliPane.agentId) return;
      live.cliPane.state = state;
      updatePaneHint();
      if (live.cliPane.mode && state.status === 'ready') requestAnimationFrame(fitCliPane);
      publishShellState();
    });

    SHELL.onStatus((status) => {
      const wasOffline = !live.hub.online;
      live.hub = Object.assign({}, live.hub, status || {});
      applyHubStatus();
      // 重连成功后重新拉一次快照；首次连接由 bootstrapShell 负责，避免重复。
      if (wasOffline && live.hub.online && live.ready) void bootstrapShell();
    });
    SHELL.onEvent(onHubEvent);

    publishShellState();
    void bootstrapShell();
  }

  function bindShellEvents() {
    const onSearch = (fromEl) => {
      state.searchQuery = fromEl.value.trim().toLowerCase();
      if (dom.globalSearchInput !== fromEl) dom.globalSearchInput.value = fromEl.value;
      if (dom.sidebarSearchInput !== fromEl) dom.sidebarSearchInput.value = fromEl.value;
      renderSidebar();
    };
    dom.globalSearchInput.addEventListener('input', () => onSearch(dom.globalSearchInput));
    dom.sidebarSearchInput.addEventListener('input', () => onSearch(dom.sidebarSearchInput));

    dom.chatInput.addEventListener('input', () => {
      updateAutocomplete();
      autoResizeTextarea(dom.chatInput);
    });
    dom.chatInput.addEventListener('keydown', (e) => {
      if (dom.autocompletePanel.style.display === 'block') {
        const items = dom.autocompleteList.querySelectorAll('.ac-item');
        if (e.key === 'Escape') {
          dom.autocompletePanel.style.display = 'none';
          return;
        }
        if (e.key === 'Tab' || e.key === 'Enter') {
          e.preventDefault();
          const sel = items[state.autocompleteIndex];
          if (sel) {
            const agentId = sel.querySelector('span:nth-child(2)').textContent;
            applyAutocomplete(agentId);
          }
          return;
        }
      }
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        handleSendMessage();
      }
    });
    dom.btnSendMessage.addEventListener('click', handleSendMessage);
    dom.btnStopConsults.addEventListener('click', handleEmergencyStop);
    dom.btnQuorumReview.addEventListener('click', handleQuorumReview);

    // 设置页（壳模式同样绑定；浏览器模式的绑定在 initEvents）
    if (dom.btnSettings) dom.btnSettings.addEventListener('click', () => openSettings('quorum'));
    if (dom.btnSettingsEntry) dom.btnSettingsEntry.addEventListener('click', () => openSettings('quorum'));

    if (dom.btnLayoutToggle) {
      dom.btnLayoutToggle.addEventListener('click', () => {
        dom.warpSidebar.style.display = dom.warpSidebar.style.display === 'none' ? 'flex' : 'none';
        setTimeout(syncPaneBounds, 60);
        setTimeout(fitCliPane, 60);
      });
    }
    if (dom.btnSegOfficialUI) dom.btnSegOfficialUI.addEventListener('click', showShellAgentInfo);
    if (dom.btnSegWebIframe) dom.btnSegWebIframe.addEventListener('click', openShellWebPane);
    if (dom.btnSegDesktop) dom.btnSegDesktop.addEventListener('click', openShellDesktopPane);
    if (dom.btnSegCli) dom.btnSegCli.addEventListener('click', openShellCliPane);
    if (dom.btnReloadWebPane) dom.btnReloadWebPane.addEventListener('click', () => {
      if (live.desktopPane.mode) {
        SHELL.activateDesktopPane().catch((err) => appendLocalLine('重新定位失败：' + errText(err)));
      } else {
        SHELL.reloadWebPane().catch((err) => appendLocalLine('刷新失败：' + errText(err)));
      }
    });
    if (dom.btnOpenExternal) {
      dom.btnOpenExternal.addEventListener('click', () => {
        const agent = live.agents.find(a => a.id === live.selected.id);
        if (agent && agent.webUrl) {
          SHELL.openExternal(agent.webUrl).catch((err) => appendLocalLine('外部打开失败：' + errText(err)));
        } else {
          appendLocalLine('该 Agent 没有配置网页地址');
        }
      });
    }
    if (dom.btnViewMcpConfig) dom.btnViewMcpConfig.addEventListener('click', showShellMcpConfig);
    if (dom.btnCloseMcpModal) dom.btnCloseMcpModal.addEventListener('click', () => {
      dom.mcpConfigModal.style.display = 'none';
      setWebPaneModal(false);
      setDesktopPaneModal(false);
    });
    if (dom.btnCloseMcpModalBtn) dom.btnCloseMcpModalBtn.addEventListener('click', () => {
      dom.mcpConfigModal.style.display = 'none';
      setWebPaneModal(false);
      setDesktopPaneModal(false);
    });
    if (dom.btnCopyMcpCode) {
      dom.btnCopyMcpCode.addEventListener('click', () => {
        navigator.clipboard.writeText(dom.mcpConfigCode.textContent).then(() => {
          dom.btnCopyMcpCode.textContent = '已复制!';
          setTimeout(() => { dom.btnCopyMcpCode.textContent = '复制配置'; }, 1200);
        });
      });
    }
  }

  function createShellBanner() {
    if (live.banner) return;
    const banner = document.createElement('div');
    banner.className = 'shell-offline-banner';
    banner.style.display = 'none';
    banner.addEventListener('click', async () => {
      banner.textContent = '重连中…';
      try {
        await SHELL.refreshConnection();
      } catch { /* 状态会通过 onStatus 回来 */ }
      setTimeout(() => {
        void refreshThreads();
        void bootstrapShell();
      }, 1200);
    });
    const toolbar = document.querySelector('.warp-toolbar');
    if (toolbar) toolbar.insertAdjacentElement('afterend', banner);
    else document.body.appendChild(banner);
    live.banner = banner;
  }

  async function bootstrapShell() {
    try {
      const snap = await SHELL.snapshot();
      applySnapshot(snap);
      live.ready = true;
    } catch (err) {
      live.hub = Object.assign({}, live.hub, { online: false, error: errText(err) });
      live.ready = true;
      applyHubStatus();
      renderSidebar();
      renderMainStage();
    }
    publishShellState();
  }

  function applySnapshot(snap) {
    if (!snap) return;
    live.hub = Object.assign({}, live.hub, snap.hub || {});
    applyHubStatus();

    // 离线时 snapshot 返回空数组：保留上一次真实数据，避免壳里内容被清空。
    if (snap.hub && snap.hub.online === false) {
      renderSidebar();
      renderMainStage();
      return;
    }

    live.agents = mergeShellAgents(snap.agents || []);
    state.agents = live.agents;
    live.threads = (snap.threads || []).slice();
    live.quorum = snap.quorum || live.quorum;
    syncQuorumReviewButton();
    if (live.webPane.agentId && !live.agents.some((a) => a.id === live.webPane.agentId)) {
      closeShellWebPane();
    }
    if (live.desktopPane.agentId && !live.agents.some((a) => a.id === live.desktopPane.agentId)) {
      closeShellDesktopPane();
    }

    // 快照与 SSE 可能并发：群消息/事件按 id/seq 合并，避免把刚推来的消息覆盖掉。
    const groupById = new Map(live.groupMessages.map((m) => [m.id, m]));
    (snap.groupMessages || []).forEach((m) => groupById.set(m.id, m));
    live.groupMessages = Array.from(groupById.values())
      .sort((a, b) => (Date.parse(a.createdAt) || 0) - (Date.parse(b.createdAt) || 0));

    const eventsBySeq = new Map(live.events.map((ev) => [ev.seq, ev]));
    (snap.events || []).forEach((ev) => eventsBySeq.set(ev.seq, ev));
    live.events = Array.from(eventsBySeq.values())
      .sort((a, b) => a.seq - b.seq)
      .slice(-500);
    live.seenEvents = new Set(live.events.map((ev) => ev.seq));

    renderSidebar();
    renderMainStage();
  }

  function mergeShellAgents(hubAgents) {
    const metaById = new Map(VENDOR_AGENTS.map((a) => [a.id, a]));
    return (hubAgents || []).map((a) => {
      const meta = metaById.get(a.id) || {};
      return Object.assign({}, meta, {
        id: a.id,
        runtime: a.runtime,
        displayName: a.display_name || meta.displayName || a.id,
        vendor: meta.vendor || a.runtime,
        wakeMode: a.wake_mode || meta.wakeMode || 'manual',
        role: a.role || 'member',
        dispatchable: a.dispatchable,
        cwd: a.cwd,
        skills: a.skills || [],
        iconSvg: meta.iconSvg,
        iconChar: meta.iconChar || String(a.id || '?').slice(0, 1).toUpperCase(),
        desc: meta.desc || ((a.role || 'member') + ' · ' + a.runtime),
        webUrl: meta.webUrl || '',
        configFile: meta.configFile || ''
      });
    });
  }

  function applyHubStatus() {
    if (live.banner) {
      if (live.hub.online) {
        live.banner.style.display = 'none';
      } else {
        live.banner.style.display = 'block';
        live.banner.textContent = 'Hub 离线 · ' + (live.hub.error || '连接中…') + ' · 点击重试';
      }
    }
    publishShellState();
  }

  function renderShellSidebar() {
    dom.groupChatList.innerHTML = '';
    const q = state.searchQuery;
    const matches = (s) => !q || String(s || '').toLowerCase().includes(q);

    const channel = document.createElement('div');
    channel.className = 'warp-list-item' + (live.selected.type === 'channel' ? ' active' : '');
    channel.innerHTML = `
      <div class="item-icon-wrapper"><img src="assets/new-conversation.svg" width="12" height="12" style="filter: brightness(1.2);"></div>
      <div class="item-title-block"><span class="item-title-text"># 全局频道</span></div>
      <span class="item-sub-text">${live.groupMessages.length}</span>
      <div class="row-hover-actions">
        <button type="button" class="row-action-btn act-clear-channel" title="清空频道消息（不可恢复）">×</button>
      </div>
    `;
    channel.addEventListener('click', () => selectShellTarget('channel', 'channel'));
    channel.querySelector('.act-clear-channel').addEventListener('click', async (e) => {
      e.stopPropagation();
      const n = live.groupMessages.length;
      if (n === 0) return;
      if (!confirm('确认清空群聊频道？全部 ' + n + ' 条群消息将永久删除，不可恢复。')) return;
      try {
        await SHELL.clearGroupMessages();
        live.groupMessages = [];
        live.events = live.events.filter((ev) => ev.kind !== 'group.message');
        selectShellTarget('channel', 'channel');
        void bootstrapShell();
      } catch (err) {
        alert('清空失败：' + errText(err));
      }
    });
    dom.groupChatList.appendChild(channel);

    const threads = sortedShellThreads().filter((t) =>
      matches(t.title) || matches(t.id) || matches(t.fromAgent) || matches(t.toAgent)
    );
    threads.forEach((t) => {
      const active = live.selected.type === 'thread' && live.selected.id === t.id;
      const el = document.createElement('div');
      el.className = 'warp-list-item' + (active ? ' active' : '');
      el.title = t.fromAgent + ' → ' + t.toAgent + ' · ' + t.id;
      el.innerHTML = `
        <div class="item-icon-wrapper"><span class="shell-thread-glyph">${t.status === 'working' ? '◉' : '›'}</span></div>
        <div class="item-title-block"><span class="item-title-text">${escapeHtml(t.title || t.id)}</span></div>
        <span class="item-sub-text ${t.status === 'working' ? 'busy' : ''}">${escapeHtml(statusLabel(t.status))}</span>
        <div class="row-hover-actions">
          <button type="button" class="row-action-btn act-del-thread" title="删除线程（不可恢复）">×</button>
        </div>
      `;
      el.addEventListener('click', () => selectShellTarget('thread', t.id));
      el.querySelector('.act-del-thread').addEventListener('click', async (e) => {
        e.stopPropagation();
        if (t.status === 'working' || t.status === 'submitted') {
          alert('线程正在会诊中，不能删除；请先急停或等待它结束。');
          return;
        }
        if (!confirm('确认删除线程「' + (t.title || t.id) + '」？\n' + t.fromAgent + ' → ' + t.toAgent + '\n线程及其全部消息将永久删除，不可恢复。')) return;
        try {
          await SHELL.deleteThread(t.id);
          live.threadCache.delete(t.id);
          if (live.selected.type === 'thread' && live.selected.id === t.id) {
            selectShellTarget('channel', 'channel');
          } else {
            renderSidebar();
          }
          void bootstrapShell();
        } catch (err) {
          alert('删除失败：' + errText(err));
        }
      });
      dom.groupChatList.appendChild(el);
    });
    if (threads.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'shell-sidebar-empty';
      empty.textContent = live.hub.online ? '暂无线程' : 'Hub 离线';
      dom.groupChatList.appendChild(empty);
    }

    dom.agentList.innerHTML = '';
    const busy = busyShellAgents();
    live.agents.forEach((agent) => {
      if (!matches(agent.displayName) && !matches(agent.id) && !matches(agent.runtime) && !matches(agent.vendor)) return;
      const active = live.selected.type === 'agent' && live.selected.id === agent.id;
      const el = document.createElement('div');
      el.className = 'warp-list-item' + (active ? ' active' : '');
      const iconHtml = agent.iconSvg
        ? `<img src="${agent.iconSvg}" width="12" height="12" style="filter: brightness(1.4); vertical-align: middle;">`
        : `<span style="font-family:var(--font-mono); font-weight:700;">${escapeHtml(agent.iconChar || '?')}</span>`;
      const isBusy = busy.has(agent.id);
      el.title = agent.id + ' · ' + agent.role + ' · ' + agent.runtime;
      el.innerHTML = `
        <div class="item-icon-wrapper">${iconHtml}</div>
        <div class="item-title-block"><span class="item-title-text">${escapeHtml(agent.displayName)}</span></div>
        <span class="item-sub-text ${isBusy ? 'busy' : ''}">${escapeHtml(isBusy ? '会诊中' : agent.runtime)}</span>
      `;
      el.addEventListener('click', () => selectShellTarget('agent', agent.id));
      dom.agentList.appendChild(el);
    });
    if (dom.agentList.children.length === 0) {
      const emptyAgent = document.createElement('div');
      emptyAgent.className = 'shell-sidebar-empty';
      emptyAgent.textContent = live.hub.online ? '暂无 Agent' : 'Hub 离线';
      dom.agentList.appendChild(emptyAgent);
    }

    publishShellState();
  }

  function sortedShellThreads() {
    return live.threads.slice().sort((a, b) => {
      const ta = Date.parse(b.updatedAt || b.createdAt || 0) || 0;
      const tb = Date.parse(a.updatedAt || a.createdAt || 0) || 0;
      return ta - tb;
    });
  }

  function busyShellAgents() {
    const set = new Set();
    live.threads.forEach((t) => {
      if (t.status === 'working') {
        set.add(t.toAgent);
        set.add(t.fromAgent);
      }
    });
    return set;
  }

  function selectShellTarget(type, id) {
    if (live.cliPane.mode && (type !== 'agent' || live.cliPane.agentId !== id)) disposeCliPane(true);
    if (type !== 'agent'
      || (live.webPane.agentId && live.webPane.agentId !== id)
      || (live.desktopPane.agentId && live.desktopPane.agentId !== id)) {
      closeShellWebPane();
      closeShellDesktopPane();
    }
    live.selected = { type, id };
    state.activeType = type === 'agent' ? 'agent' : 'group';
    state.activeId = id;
    dom.autocompletePanel.style.display = 'none';
    renderSidebar();
    renderMainStage();
    if (type === 'thread') {
      void loadShellThread(id).then(() => {
        if (live.selected.type === 'thread' && live.selected.id === id) renderMainStage();
      });
    }
  }

  function renderShellMain() {
    if (state.activeType === 'settings') {
      dom.groupChatView.style.display = 'none';
      dom.agentContainerView.style.display = 'none';
      dom.settingsView.style.display = 'flex';
      renderSettings();
      publishShellState();
      return;
    }
    // 离开设置页：必须把设置视图藏回去，否则会和其他视图同时显示（曾出现的“卡住”）
    dom.settingsView.style.display = 'none';
    if (live.selected.type === 'agent') {
      dom.groupChatView.style.display = 'none';
      dom.agentContainerView.style.display = 'flex';
      renderShellAgent();
    } else {
      if (live.webPane.agentId) closeShellWebPane();
      if (live.desktopPane.agentId) closeShellDesktopPane();
      if (live.cliPane.mode) disposeCliPane(true);
      dom.groupChatView.style.display = 'flex';
      dom.agentContainerView.style.display = 'none';
      renderShellFeed();
    }
    publishShellState();
  }

  function renderShellFeed() {
    [...dom.chatMessageStream.children].forEach((ch) => {
      if (ch.id !== 'sessionCard' && ch.id !== 'streamEmptyHint') ch.remove();
    });

    const hint = document.getElementById('streamEmptyHint');
    let blocks = [];
    let emptyText = '';

    if (live.selected.type === 'thread') {
      const threadId = live.selected.id;
      const data = live.threadCache.get(threadId);
      const thread = (data && data.thread) || live.threads.find((t) => t.id === threadId);
      dom.sessionNameInput.value = thread ? (thread.title || thread.id) : ('线程 ' + threadId);
      if (thread) {
        const agentLink = (id) => {
          const known = live.agents.some((a) => a.id === id);
          return known
            ? `<button type="button" class="thread-agent-link" data-agent="${escapeHtml(id)}" title="打开 Agent：${escapeHtml(id)}">${escapeHtml(id)}</button>`
            : escapeHtml(id);
        };
        dom.sessionTypeText.innerHTML = agentLink(thread.fromAgent) + ' → ' + agentLink(thread.toAgent)
          + ' · ' + escapeHtml(statusLabel(thread.status)) + ' · hop ' + escapeHtml(String(thread.hop));
        dom.sessionTypeText.querySelectorAll('.thread-agent-link').forEach((btn) => {
          btn.addEventListener('click', (e) => {
            e.stopPropagation();
            selectShellTarget('agent', btn.getAttribute('data-agent'));
          });
        });
      } else {
        dom.sessionTypeText.textContent = '加载中…';
      }
      dom.currentDispatchTag.textContent = '@线程';
      dom.chatInput.placeholder = '以 human 身份回复该线程…（Enter 发送）';

      if (!data) {
        emptyText = '正在读取线程…';
        if (!live.threadLoading.has(threadId)) {
          live.threadLoading.add(threadId);
          void loadShellThread(threadId).then(() => {
            live.threadLoading.delete(threadId);
            if (live.selected.type === 'thread' && live.selected.id === threadId) renderMainStage();
          });
        }
      } else if (data.error) {
        emptyText = '读取失败：' + data.error;
      } else {
        blocks = shellThreadBlocks(data);
        emptyText = '线程暂无消息';
      }
    } else {
      dom.sessionNameInput.value = '# 全局频道';
      dom.sessionTypeText.textContent = channelSummary();
      dom.currentDispatchTag.textContent = '@频道';
      dom.chatInput.placeholder = '给全局频道发消息… @Quorum 可触发群主巡检';
      blocks = shellChannelBlocks();
      emptyText = '频道暂无消息 — 在下方输入会发到 Hub 群聊';
    }

    blocks.forEach((block) => { if (block) dom.chatMessageStream.appendChild(block); });
    if (hint) {
      hint.style.display = blocks.length ? 'none' : 'block';
      hint.textContent = emptyText;
    }
    setTimeout(() => {
      dom.chatMessageStream.scrollTop = dom.chatMessageStream.scrollHeight;
    }, 20);
    publishShellState();
  }

  function channelSummary() {
    const quorum = live.quorum || {};
    let st = quorum.enabled ? (quorum.running ? '巡检中' : '已启用') : '未启用';
    if (quorum.running && quorum.browse && quorum.browse.enabled) st = '上网中';
    if (quorum.browse && quorum.browse.enabled && !quorum.running) st += ' · 可上网';
    return `频道 · ${live.groupMessages.length} 条消息 · ${live.threads.length} 个线程 · 群主 ${st}`;
  }

  function createChatBubble(msg) {
    const own = msg.from === 'human';
    const agent = live.agents.find((a) => a.id === msg.from);
    const name = agent ? agent.displayName : (msg.from === 'human' ? '人类观察员' : String(msg.from || 'unknown'));
    const initial = String(agent && agent.iconChar ? agent.iconChar : (name || '?')).slice(0, 1).toUpperCase();
    const icon = agent && agent.iconSvg
      ? `<img src="${agent.iconSvg}" alt="">`
      : `<span>${escapeHtml(initial)}</span>`;
    const avatar = own ? '' : `<div class="chat-avatar">${icon}</div>`;

    const copyIcon = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>';
    const editIcon = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>';

    const meta = own
      ? `<div class="chat-meta">
          <span class="chat-time">${fmtFullTime(msg.createdAt)}</span>
          <span class="chat-meta-actions">
            <button type="button" class="chat-action" data-action="edit" title="把这条消息带回输入框（不会修改原消息）" aria-label="编辑">${editIcon}</button>
            <button type="button" class="chat-action" data-action="copy" title="复制" aria-label="复制">${copyIcon}</button>
          </span>
        </div>`
      : `<div class="chat-meta">
          <span class="chat-author">${escapeHtml(name)}</span>
          <span class="chat-time">${fmtClock(msg.createdAt)}</span>
        </div>`;

    const bubble = `<div class="chat-bubble" ${own ? 'tabindex="0"' : ''}>${escapeHtml(msg.text)}</div>`;
    const bubbleWrap = own ? `${bubble}${meta}` : `${meta}${bubble}`;

    const row = document.createElement('div');
    row.className = 'chat-row ' + (own ? 'own' : 'other');
    row.innerHTML = `${avatar}<div class="chat-bubble-wrap">${bubbleWrap}</div>`;

    if (own) {
      const bubbleEl = row.querySelector('.chat-bubble');
      const metaEl = row.querySelector('.chat-meta');
      let hideTimer = null;
      const show = () => {
        if (hideTimer) {
          clearTimeout(hideTimer);
          hideTimer = null;
        }
        row.classList.add('show-meta');
      };
      const hideLater = () => {
        if (hideTimer) clearTimeout(hideTimer);
        hideTimer = setTimeout(() => {
          row.classList.remove('show-meta');
          hideTimer = null;
        }, 1500);
      };
      bubbleEl.addEventListener('mouseenter', show);
      bubbleEl.addEventListener('mouseleave', hideLater);
      bubbleEl.addEventListener('focus', show);
      bubbleEl.addEventListener('blur', hideLater);
      metaEl.addEventListener('mouseenter', show);
      metaEl.addEventListener('mouseleave', hideLater);

      const copyBtn = row.querySelector('[data-action="copy"]');
      if (copyBtn) {
        copyBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          const copying = SHELL.copyText
            ? SHELL.copyText(msg.text)
            : navigator.clipboard.writeText(msg.text);
          copying.then(() => {
            copyBtn.classList.add('flash');
            copyBtn.title = '已复制';
            setTimeout(() => {
              copyBtn.classList.remove('flash');
              copyBtn.title = '复制';
            }, 1200);
          }).catch(() => {});
        });
      }

      const editBtn = row.querySelector('[data-action="edit"]');
      if (editBtn) {
        editBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          dom.chatInput.value = msg.text;
          autoResizeTextarea(dom.chatInput);
          dom.chatInput.focus();
        });
      }
    }

    return row;
  }

  function shellChannelBlocks() {
    const items = [];
    live.groupMessages.forEach((m) => items.push({ ts: Date.parse(m.createdAt) || 0, kind: 'group', m }));
    live.events.forEach((ev) => {
      if (!FEED_EVENT_KINDS.has(ev.kind)) return;
      items.push({ ts: Date.parse(ev.ts) || 0, kind: 'event', ev });
    });
    live.localLines.forEach((l) => items.push({ ts: Date.parse(l.ts) || 0, kind: 'local', l }));
    items.sort((a, b) => a.ts - b.ts);

    return items.slice(-300).map((item) => {
      if (item.kind === 'group') {
        return createChatBubble(item.m);
      }
      if (item.kind === 'local') {
        return createWarpBlock({ type: 'system', tag: 'hub // shell', text: item.l.text, time: fmtClock(item.l.ts) });
      }
      let evText;
      try {
        evText = describeEvent(item.ev);
      } catch {
        // 单条事件描述失败不能炸掉整个频道流（曾因一处笔误导致全流空白 + 假离线）
        evText = item.ev.kind + ' ' + JSON.stringify(item.ev.detail || {}).slice(0, 160);
      }
      return createWarpBlock({
        type: 'system', tag: 'hub // ' + item.ev.kind,
        text: evText, time: fmtClock(item.ev.ts)
      });
    });
  }

  function shellThreadBlocks(data) {
    return (data.messages || []).map((m) => {
      const time = fmtClock(m.createdAt);
      if (m.type === 'question') {
        return createWarpBlock({
          type: 'consult_ask', from: m.from, to: (m.to || []).join(' / '), threadId: m.threadId,
          question: m.text, context: m.context || {}, time
        });
      }
      if (m.type === 'answer') {
        return createWarpBlock({
          type: 'consult_answer', from: m.from, text: m.text,
          stats: null, resolution: 'pending', time
        });
      }
      if (m.type === 'note') {
        return createWarpBlock({ type: 'note', from: m.from, text: m.text, time });
      }
      return createWarpBlock({ type: 'system', tag: 'hub // ' + m.type, text: m.from + '：' + m.text, time });
    }).filter(Boolean);
  }

  function renderShellAgent() {
    const agent = live.agents.find((a) => a.id === live.selected.id);
    if (live.cliPane.mode && live.cliPane.agentId !== live.selected.id) disposeCliPane(true);
    const webMode = Boolean(live.webPane.mode && live.webPane.agentId === live.selected.id && agent && agent.webUrl);
    const desktopMode = Boolean(live.desktopPane.mode && live.desktopPane.agentId === live.selected.id && agent && live.desktopApps[agent.id]);
    const cliMode = Boolean(live.cliPane.mode && live.cliPane.agentId === live.selected.id && agent);
    const paneMode = webMode || desktopMode || cliMode;

    if (!agent) {
      if (live.webPane.agentId) closeShellWebPane();
      if (live.desktopPane.agentId) closeShellDesktopPane();
      if (live.cliPane.mode) disposeCliPane(true);
      dom.officialUiWrapper.style.display = 'block';
      dom.webPaneSlot.style.display = 'none';
      if (dom.cliPaneSlot) dom.cliPaneSlot.style.display = 'none';
      dom.webIframeWrapper.style.display = 'none';
      dom.officialUiWrapper.innerHTML = `<div class="shell-agent-card"><p>Agent 不存在：${escapeHtml(live.selected.id)}</p></div>`;
      return;
    }

    dom.officialUiWrapper.style.display = paneMode ? 'none' : 'block';
    dom.webPaneSlot.style.display = (webMode || desktopMode) ? 'flex' : 'none';
    if (dom.cliPaneSlot) dom.cliPaneSlot.style.display = cliMode ? 'flex' : 'none';
    dom.webIframeWrapper.style.display = 'none';

    if (dom.btnSegOfficialUI) {
      dom.btnSegOfficialUI.textContent = 'Agent 信息';
      dom.btnSegOfficialUI.classList.toggle('active', !paneMode);
    }
    if (dom.btnSegWebIframe) {
      dom.btnSegWebIframe.textContent = '网页版';
      dom.btnSegWebIframe.style.display = agent.webUrl ? '' : 'none';
      dom.btnSegWebIframe.classList.toggle('active', webMode);
    }
    if (dom.btnSegDesktop) {
      dom.btnSegDesktop.textContent = '桌面应用';
      dom.btnSegDesktop.style.display = live.desktopApps[agent.id] ? '' : 'none';
      dom.btnSegDesktop.classList.toggle('active', desktopMode);
    }
    if (dom.btnSegCli) {
      dom.btnSegCli.textContent = '命令行';
      dom.btnSegCli.style.display = runtimeSupportsCli(agent) ? '' : 'none';
      dom.btnSegCli.classList.toggle('active', cliMode);
    }
    if (dom.btnReloadWebPane) {
      dom.btnReloadWebPane.style.display = (webMode || desktopMode) ? 'inline-flex' : 'none';
      dom.btnReloadWebPane.textContent = desktopMode ? '重新定位' : '刷新';
    }
    if (dom.webPaneSlot) {
      const span = dom.webPaneSlot.firstElementChild;
      if (span) span.textContent = paneSlotText(webMode, desktopMode);
    }

    dom.containerAgentName.textContent = agent.displayName;
    dom.containerRuntimeTag.textContent = agent.role + ' · ' + agent.runtime;
    updatePaneHint();

    const busy = busyShellAgents().has(agent.id);
    const related = live.threads.filter((t) => t.fromAgent === agent.id || t.toAgent === agent.id);
    dom.officialUiWrapper.innerHTML = `
      <div class="shell-agent-card">
        <div class="shell-agent-head">
          <div>
            <h2>${escapeHtml(agent.displayName)}</h2>
            <p>${escapeHtml(agent.desc || '')}</p>
          </div>
          <span class="shell-agent-state ${busy ? 'busy' : ''}">${busy ? '会诊中' : '空闲'}</span>
        </div>
        <dl class="shell-agent-facts">
          <div><dt>id</dt><dd>${escapeHtml(agent.id)}</dd></div>
          <div><dt>runtime</dt><dd>${escapeHtml(agent.runtime)}</dd></div>
          <div><dt>role</dt><dd>${escapeHtml(agent.role || 'member')}</dd></div>
          <div><dt>wake</dt><dd>${escapeHtml(agent.wakeMode || '')}</dd></div>
          <div><dt>dispatchable</dt><dd>${agent.dispatchable ? '是' : '否'}</dd></div>
          <div><dt>skills</dt><dd>${escapeHtml((agent.skills || []).join(' / ') || '—')}</dd></div>
          <div class="wide"><dt>cwd</dt><dd>${escapeHtml(agent.cwd || '—')}</dd></div>
        </dl>
        <h3 class="shell-agent-section-title">相关线程 · ${related.length}</h3>
        <div class="shell-agent-threads">
          ${related.length
            ? related.map((t) => `
              <button class="shell-thread-link" data-thread="${escapeHtml(t.id)}">
                <span>${escapeHtml(t.title || t.id)}</span>
                <span class="shell-thread-status">${escapeHtml(statusLabel(t.status))}</span>
              </button>
            `).join('')
            : '<div class="shell-sidebar-empty">还没有与该 Agent 相关的线程</div>'}
        </div>
        <p class="shell-agent-note">上方「网页版」用独立分区打开该厂商的网页版，登录态独立保存；claude / opencode 可切到「命令行」跑真实 CLI，继承真实环境与配置。</p>
        ${agent.webUrl ? `<button class="warp-btn outline" id="shellAgentOpenWeb">外部打开 ${escapeHtml(agent.webUrl)}</button>` : ''}
      </div>
    `;

    dom.officialUiWrapper.querySelectorAll('.shell-thread-link').forEach((btn) => {
      btn.addEventListener('click', () => selectShellTarget('thread', btn.getAttribute('data-thread')));
    });
    const openBtn = document.getElementById('shellAgentOpenWeb');
    if (openBtn) {
      openBtn.addEventListener('click', () => {
        SHELL.openExternal(agent.webUrl).catch((err) => appendLocalLine('外部打开失败：' + errText(err)));
      });
    }
    if (webMode) requestAnimationFrame(syncWebPaneBounds);
    if (desktopMode) requestAnimationFrame(syncDesktopPaneBounds);
    if (cliMode) requestAnimationFrame(fitCliPane);
  }

  function openShellWebPane() {
    const agent = live.agents.find((a) => a.id === live.selected.id);
    if (!agent || !agent.webUrl) {
      appendLocalLine('该 Agent 没有配置网页地址');
      return;
    }
    if (live.desktopPane.mode) closeShellDesktopPane();
    if (live.cliPane.mode) disposeCliPane(true);

    live.webPane.mode = true;
    live.webPane.agentId = agent.id;
    live.webPane.hiddenByModal = false;
    live.webPane.state = { status: 'loading', agentId: agent.id, url: agent.webUrl, title: '', error: null };
    renderShellAgent();

    requestAnimationFrame(() => {
      syncWebPaneBounds();
      SHELL.openWebPane(agent.id, agent.webUrl)
        .then((state) => {
          live.webPane.state = state || live.webPane.state;
          updatePaneHint();
          publishShellState();
          requestAnimationFrame(syncWebPaneBounds);
        })
        .catch((err) => {
          live.webPane.state = { status: 'error', agentId: agent.id, url: agent.webUrl, error: errText(err) };
          updatePaneHint();
          publishShellState();
        });
    });
  }

  function openShellDesktopPane() {
    const agent = live.agents.find((a) => a.id === live.selected.id);
    if (!agent || !live.desktopApps[agent.id]) {
      appendLocalLine('该 Agent 没有配置桌面应用');
      return;
    }
    if (live.webPane.mode) closeShellWebPane();
    if (live.cliPane.mode) disposeCliPane(true);

    live.desktopPane.mode = true;
    live.desktopPane.agentId = agent.id;
    live.desktopPane.hiddenByModal = false;
    live.desktopPane.state = {
      agentId: agent.id,
      appName: live.desktopApps[agent.id].appName,
      active: false,
      visible: false,
      bounds: null,
      error: null,
      needsAccessibility: false
    };
    renderShellAgent();

    requestAnimationFrame(() => {
      const r = dom.webPaneSlot.getBoundingClientRect();
      const rect = { x: r.x, y: r.y, width: r.width, height: r.height };
      SHELL.openDesktopPane(agent.id, rect)
        .then((state) => {
          live.desktopPane.state = state || live.desktopPane.state;
          updatePaneHint();
          publishShellState();
          requestAnimationFrame(syncDesktopPaneBounds);
        })
        .catch((err) => {
          live.desktopPane.state = {
            agentId: agent.id,
            appName: live.desktopApps[agent.id].appName,
            active: false,
            error: errText(err),
            needsAccessibility: false
          };
          updatePaneHint();
          publishShellState();
        });
    });
  }

  function runtimeSupportsCli(agent) {
    return Boolean(agent && (agent.runtime === 'claude' || agent.runtime === 'opencode' || agent.runtime === 'codex'));
  }

  function ensureCliTerminal() {
    if (cliTerm) return cliTerm;
    if (!window.Terminal) throw new Error('xterm 资源未加载（vendor/xterm/xterm.js）');
    const term = new window.Terminal({
      cursorBlink: true,
      convertEol: true,
      scrollback: 3000,
      fontFamily: "'Hack', 'Menlo', 'Roboto Mono', monospace",
      fontSize: 12,
      theme: { background: '#0f1112', foreground: '#e4eef5', cursor: '#6c96b4', selectionBackground: '#33414b' }
    });
    const fit = window.FitAddon && window.FitAddon.FitAddon ? new window.FitAddon.FitAddon() : null;
    if (fit) term.loadAddon(fit);
    term.onData((data) => {
      if (live.cliPane.agentId) SHELL.writePty(data).catch(() => {});
    });
    term.onResize(({ cols, rows }) => {
      if (live.cliPane.agentId) SHELL.resizePty(cols, rows).catch(() => {});
    });
    cliTerm = term;
    cliFit = fit;
    return term;
  }

  function fitCliPane() {
    if (!live.cliPane.mode || !cliTerm || !cliFit) return;
    try {
      cliFit.fit();
      SHELL.resizePty(cliTerm.cols, cliTerm.rows).catch(() => {});
    } catch { /* 面板隐藏时 fit 可能失败 */ }
  }

  function disposeCliPane(closeIpc) {
    const existed = Boolean(live.cliPane.agentId);
    if (cliOpenRaf) {
      cancelAnimationFrame(cliOpenRaf);
      cliOpenRaf = 0;
    }
    live.cliPane.mode = false;
    live.cliPane.agentId = null;
    live.cliPane.state = null;
    if (cliTerm) {
      try { cliTerm.dispose(); } catch { /* ignore */ }
      cliTerm = null;
    }
    cliFit = null;
    if (dom.cliPaneSlot) {
      dom.cliPaneSlot.innerHTML = '';
      dom.cliPaneSlot.style.display = 'none';
    }
    if (closeIpc && existed) SHELL.closePty().catch(() => {});
  }

  function closeShellCliPane() {
    disposeCliPane(true);
    renderShellAgent();
    updatePaneHint();
    publishShellState();
  }

  function openShellCliPane() {
    const agent = live.agents.find((a) => a.id === live.selected.id);
    if (!agent || !runtimeSupportsCli(agent)) {
      appendLocalLine('该 Agent 没有命令行面板（只支持 claude / opencode / codex）');
      return;
    }
    if (live.cliPane.mode) closeShellCliPane();
    if (live.webPane.mode) closeShellWebPane();
    if (live.desktopPane.mode) closeShellDesktopPane();

    live.cliPane.mode = true;
    live.cliPane.agentId = agent.id;
    live.cliPane.state = { status: 'starting', agentId: agent.id };
    renderShellAgent();

    if (cliOpenRaf) cancelAnimationFrame(cliOpenRaf);
    cliOpenRaf = requestAnimationFrame(async () => {
      cliOpenRaf = 0;
      // 丢弃过期请求：连点或中途切走时，这一帧可能已经不属于当前面板
      if (!live.cliPane.mode || live.cliPane.agentId !== agent.id) return;
      try {
        const term = ensureCliTerminal();
        if (dom.cliPaneSlot) {
          // 留白在 host 的 inset 上（见 style.css 注释）：term.open 的宿主就是
          // FitAddon 的测量对象，宿主带 padding 会多算出行数、裁掉最后一行。
          dom.cliPaneSlot.innerHTML = '';
          const host = document.createElement('div');
          host.className = 'cli-term-host';
          dom.cliPaneSlot.appendChild(host);
          term.open(host);
        }
        if (cliFit) cliFit.fit();
        const state = await SHELL.openPty(agent.id, term.cols, term.rows);
        live.cliPane.state = state || live.cliPane.state;
        term.focus();
      } catch (err) {
        live.cliPane.state = { status: 'error', agentId: agent.id, error: errText(err) };
        appendLocalLine('命令行启动失败：' + errText(err));
        if (dom.cliPaneSlot) {
          dom.cliPaneSlot.innerHTML = '';
          const box = document.createElement('div');
          box.className = 'shell-sidebar-empty';
          box.textContent = '命令行启动失败：' + errText(err);
          dom.cliPaneSlot.appendChild(box);
        }
      }
      updatePaneHint();
      publishShellState();
    });
  }

  function showShellAgentInfo() {
    if (live.cliPane.mode) { closeShellCliPane(); return; }
    if (!live.webPane.mode && !live.desktopPane.mode) return;
    if (live.webPane.mode) {
      live.webPane.mode = false;
      live.webPane.hiddenByModal = false;
      SHELL.setWebPaneVisible(false).catch(() => {});
    }
    if (live.desktopPane.mode) {
      live.desktopPane.mode = false;
      live.desktopPane.hiddenByModal = false;
      SHELL.hideDesktopPane().catch(() => {});
    }
    renderShellAgent();
    publishShellState();
  }

  function closeShellWebPane() {
    const existed = Boolean(live.webPane.agentId);
    live.webPane.mode = false;
    live.webPane.agentId = null;
    live.webPane.state = null;
    live.webPane.hiddenByModal = false;
    if (dom.webPaneSlot) dom.webPaneSlot.style.display = 'none';
    if (dom.btnReloadWebPane) dom.btnReloadWebPane.style.display = 'none';
    if (existed) SHELL.closeWebPane().catch(() => {});
    updatePaneHint();
    publishShellState();
  }

  function closeShellDesktopPane() {
    const existed = Boolean(live.desktopPane.agentId);
    live.desktopPane.mode = false;
    live.desktopPane.agentId = null;
    live.desktopPane.state = null;
    live.desktopPane.hiddenByModal = false;
    if (dom.webPaneSlot) dom.webPaneSlot.style.display = 'none';
    if (existed) SHELL.closeDesktopPane().catch(() => {});
    updatePaneHint();
    publishShellState();
  }

  function syncWebPaneBounds() {
    if (!live.webPane.mode || live.selected.type !== 'agent' || !dom.webPaneSlot) return;
    const r = dom.webPaneSlot.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return;
    SHELL.setWebPaneBounds({
      x: r.x,
      y: r.y,
      width: r.width,
      height: r.height
    }).catch(() => {});
  }

  function syncDesktopPaneBounds() {
    if (!live.desktopPane.mode || live.selected.type !== 'agent' || !dom.webPaneSlot) return;
    const r = dom.webPaneSlot.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return;
    SHELL.setDesktopPaneBounds({
      x: r.x,
      y: r.y,
      width: r.width,
      height: r.height
    }).catch(() => {});
  }

  function syncPaneBounds() {
    syncWebPaneBounds();
    syncDesktopPaneBounds();
  }

  function setDesktopPaneModal(open) {
    if (!live.desktopPane.mode) return;
    live.desktopPane.hiddenByModal = Boolean(open);
    if (open) {
      SHELL.hideDesktopPane().catch(() => {});
    } else {
      setTimeout(() => {
        if (live.desktopPane.mode) SHELL.activateDesktopPane().catch(() => {});
      }, 40);
    }
    publishShellState();
  }

  function setWebPaneModal(open) {
    if (!live.webPane.mode) return;
    live.webPane.hiddenByModal = Boolean(open);
    SHELL.setWebPaneVisible(!open).catch(() => {});
    if (!open) setTimeout(syncWebPaneBounds, 40);
    publishShellState();
  }

  function updatePaneHint() {
    if (!dom.containerModeHint) return;
    if (!live.webPane.mode && !live.desktopPane.mode && !live.cliPane.mode) {
      dom.containerModeHint.textContent = 'Hub 注册信息 · 只读';
      dom.containerModeHint.title = '';
      return;
    }
    if (live.cliPane.mode) {
      const c = live.cliPane.state || {};
      if (c.status === 'error') dom.containerModeHint.textContent = '命令行 · 启动失败';
      else if (c.status === 'exited') dom.containerModeHint.textContent = '命令行 · 已退出（' + (c.exitCode ?? '?') + '）';
      else if (c.status === 'starting') dom.containerModeHint.textContent = '命令行 · 启动中…';
      else dom.containerModeHint.textContent = '命令行 · ' + (c.command || '') + (c.pid ? ' · pid ' + c.pid : '');
      dom.containerModeHint.title = c.error || c.cwd || '';
      return;
    }
    if (live.desktopPane.mode) {
      const d = live.desktopPane.state || {};
      if (d.needsAccessibility) {
        dom.containerModeHint.textContent = '桌面应用 · 需要辅助功能权限';
      } else if (d.error) {
        dom.containerModeHint.textContent = '桌面应用 · 定位失败';
      } else if (d.active) {
        dom.containerModeHint.textContent = '桌面应用 · ' + (d.appName || '') + '（浮窗覆盖）';
      } else {
        dom.containerModeHint.textContent = '桌面应用 · 已隐藏';
      }
      dom.containerModeHint.title = d.error || d.appName || '';
      return;
    }
    const state = live.webPane.state || {};
    if (state.status === 'error') {
      dom.containerModeHint.textContent = '网页版 · 加载失败';
      dom.containerModeHint.title = state.error || '';
      return;
    }
    if (state.status === 'loading') {
      dom.containerModeHint.textContent = '网页版 · 加载中…';
      dom.containerModeHint.title = state.url || '';
      return;
    }
    dom.containerModeHint.textContent = '网页版 · 独立分区登录';
    dom.containerModeHint.title = state.title || state.url || '';
  }

  function paneSlotText(webMode, desktopMode) {
    if (desktopMode) {
      const d = live.desktopPane.state || {};
      if (d.needsAccessibility) return '桌面应用 · 需要「辅助功能」权限';
      if (d.error) return '桌面应用 · 定位失败：' + d.error;
      if (d.active) return '桌面应用 · ' + (d.appName || '') + '（浮窗覆盖）';
      return '桌面应用 · 点击聚焦';
    }
    if (webMode) {
      const w = live.webPane.state || {};
      if (w.status === 'error') return '网页版 · 加载失败';
      if (w.status === 'loading') return '正在加载网页版…';
      return '网页版 · 独立分区登录';
    }
    return '正在加载…';
  }

  function showShellMcpConfig() {
    const agent = live.agents.find((a) => a.id === live.selected.id) || live.agents[0];
    if (!agent) return;
    const info = agent.mcp || null;
    dom.mcpConfigModalTitle.textContent = agent.displayName + ' // MCP 接入配置';
    if (!info) {
      dom.mcpConfigFilePath.textContent = '（该 Agent 不使用 MCP 垫片）';
      if (dom.mcpConfigNote) dom.mcpConfigNote.textContent = '只有 claude / dsh / opencode 运行时的 Agent 需要 agenthub 垫片；human、generic、pi 不写入 MCP 配置。';
      dom.mcpConfigCode.textContent = '// 无需配置';
    } else {
      const shortPath = String(info.configFile || '').replace(/^\/Users\/[^/]+/, '~');
      dom.mcpConfigFilePath.textContent = shortPath + ' · ' + (info.installed ? '已安装' : '未安装');
      if (dom.mcpConfigNote) dom.mcpConfigNote.textContent = (info.tokenNote || '') + (info.installed ? '' : ' 运行 agent-hub install 可写入真实 token。');
      dom.mcpConfigCode.textContent = info.snippet || '';
    }
    setWebPaneModal(true);
    setDesktopPaneModal(true);
    dom.mcpConfigModal.style.display = 'flex';
  }

  async function shellSendMessage() {
    const text = dom.chatInput.value.trim();
    if (!text) return;
    const target = live.selected;
    if (target.type === 'agent') {
      appendLocalLine('当前是 Agent 信息页；切到频道或线程再发言。');
      return;
    }

    dom.btnSendMessage.disabled = true;
    try {
      if (target.type === 'thread') {
        await SHELL.replyThread(target.id, text);
        live.threadCache.delete(target.id);
        await loadShellThread(target.id);
      } else {
        const res = await SHELL.sendGroupMessage(text);
        if (res && res.message && !live.groupMessages.some((m) => m.id === res.message.id)) {
          live.groupMessages.push(res.message);
        }
      }
      await refreshThreads();
      dom.chatInput.value = '';
      autoResizeTextarea(dom.chatInput);
      dom.autocompletePanel.style.display = 'none';
      renderSidebar();
      renderMainStage();
    } catch (err) {
      appendLocalLine('发送失败：' + errText(err));
      renderSidebar();
      renderMainStage();
    } finally {
      dom.btnSendMessage.disabled = false;
    }
  }

  async function shellEmergencyStop() {
    if (!confirm('确认急停？会向 Hub 发送 /v1/stop，终止所有正在运行的无头会诊进程（不影响壳窗口）。')) return;
    try {
      const res = await SHELL.emergencyStop();
      appendLocalLine('急停完成：终止 ' + (res && typeof res.killed === 'number' ? res.killed : 0) + ' 个会诊进程');
    } catch (err) {
      appendLocalLine('急停失败：' + errText(err));
    }
    await refreshThreads();
    renderSidebar();
    renderMainStage();
  }

  // 前端门控复用服务端标志：Hub 里 quorum.enabled=false 时按钮置灰并说明原因。
  // 不用 disabled 属性——Chromium 里 disabled 按钮不弹 title 提示，会变成"点了没反应"。
  function syncQuorumReviewButton() {
    if (!dom.btnQuorumReview) return;
    const q = live.quorum || {};
    const off = SHELL ? q.enabled === false : false;
    dom.btnQuorumReview.classList.toggle('is-off', off);
    dom.btnQuorumReview.title = off
      ? 'Quorum 群主未启用（Hub 配置 quorum.enabled=false），启用后即可巡检'
      : '触发 Quorum 群主全域巡检诊断';
  }

  function quorumReviewDisabled() {
    return !!(dom.btnQuorumReview && dom.btnQuorumReview.classList.contains('is-off'));
  }

  async function shellQuorumReview() {
    if (quorumReviewDisabled()) {
      appendLocalLine('群主巡检未执行：Quorum 未启用（Hub 配置 quorum.enabled=false）');
      return;
    }
    dom.btnQuorumReview.disabled = true;
    try {
      const res = (await SHELL.quorumReview()) || {};
      if (res.skipped) appendLocalLine('群主跳过：' + res.skipped);
      else if (res.ok) appendLocalLine('群主巡检完成：' + (res.actions || 0) + ' 个动作');
      else appendLocalLine('群主巡检未执行：' + (res.error || '未知原因'));
      const snap = await SHELL.snapshot();
      applySnapshot(snap);
    } catch (err) {
      const msg = errText(err);
      appendLocalLine(/409/.test(msg)
        ? '群主巡检被 Hub 拒绝：Quorum 未启用（quorum.enabled=false）'
        : '群主巡检失败：' + msg);
    } finally {
      dom.btnQuorumReview.disabled = false;
      syncQuorumReviewButton();
      renderSidebar();
      renderMainStage();
    }
  }

  function appendLocalLine(text) {
    live.localLines.push({ ts: new Date().toISOString(), text });
    if (live.localLines.length > 50) live.localLines.shift();
    if (live.selected.type === 'channel') renderShellMain();
    publishShellState();
  }

  async function loadShellThread(id) {
    try {
      const data = await SHELL.getThread(id);
      live.threadCache.set(id, data);
      if (data && data.thread) upsertShellThread(data.thread);
    } catch (err) {
      live.threadCache.set(id, {
        thread: live.threads.find((t) => t.id === id),
        messages: [],
        error: errText(err)
      });
    }
  }

  function upsertShellThread(thread) {
    if (!thread) return;
    const idx = live.threads.findIndex((t) => t.id === thread.id);
    if (idx >= 0) live.threads[idx] = thread;
    else live.threads.unshift(thread);
  }

  async function refreshThreads() {
    try {
      const threads = await SHELL.threads();
      live.threads = threads || [];
      if (live.selected.type === 'thread') {
        const exists = live.threads.some((t) => t.id === live.selected.id);
        if (exists) {
          live.threadCache.delete(live.selected.id);
          await loadShellThread(live.selected.id);
        }
      }
      if (!live.hub.online) {
        live.hub = Object.assign({}, live.hub, { online: true, reconnecting: false, error: null });
      }
      applyHubStatus();
    } catch (err) {
      live.hub = Object.assign({}, live.hub, { online: false, reconnecting: true, error: errText(err) });
      applyHubStatus();
    }
  }

  function scheduleThreadsRefresh() {
    if (live.refreshTimer) return;
    live.refreshTimer = setTimeout(() => {
      live.refreshTimer = null;
      void refreshThreads().then(() => {
        renderSidebar();
        renderMainStage();
      });
    }, 300);
  }

  function onHubEvent(ev) {
    if (!ev || typeof ev.seq !== 'number' || live.seenEvents.has(ev.seq)) return;
    live.seenEvents.add(ev.seq);
    if (live.seenEvents.size > 2000) {
      live.seenEvents = new Set(Array.from(live.seenEvents).slice(-1000));
    }
    live.events.push(ev);
    if (live.events.length > 500) live.events.splice(0, live.events.length - 500);

    if (ev.kind === 'group.message') {
      const detail = ev.detail || {};
      const msg = {
        id: String(detail.messageId || ''),
        from: String(detail.from || ev.agentId || 'unknown'),
        text: String(detail.text || ''),
        createdAt: ev.ts
      };
      if (msg.id && !live.groupMessages.some((m) => m.id === msg.id)) live.groupMessages.push(msg);
      renderSidebar();
      if (live.selected.type === 'channel') renderShellMain();
      return;
    }

    if (ev.kind === 'message.created' && ev.threadId && live.threadCache.has(ev.threadId)) {
      live.threadCache.delete(ev.threadId);
    }
    scheduleThreadsRefresh();
    if (live.selected.type === 'channel') renderShellMain();
    if (live.selected.type === 'thread' && ev.threadId === live.selected.id) {
      live.threadCache.delete(ev.threadId);
      void loadShellThread(ev.threadId).then(() => renderMainStage());
    }
    publishShellState();
  }

  function publishShellState() {
    window.__shellState = {
      ready: live.ready,
      hub: {
        online: live.hub.online,
        reconnecting: live.hub.reconnecting,
        baseUrl: live.hub.baseUrl,
        home: live.hub.home,
        tokenPresent: live.hub.tokenPresent,
        error: live.hub.error,
        lastEventSeq: live.hub.lastEventSeq
      },
      agents: live.agents.map((a) => ({ id: a.id, runtime: a.runtime, role: a.role, wakeMode: a.wakeMode })),
      threads: live.threads.map((t) => ({ id: t.id, status: t.status, title: t.title })),
      groupMessages: live.groupMessages.length,
      events: live.events.length,
      localLines: live.localLines.slice(-8).map((l) => l.text),
      selected: live.selected,
      webPane: {
        mode: live.webPane.mode,
        agentId: live.webPane.agentId,
        hiddenByModal: live.webPane.hiddenByModal,
        status: live.webPane.state ? live.webPane.state.status : null,
        title: live.webPane.state ? live.webPane.state.title : null,
        url: live.webPane.state ? live.webPane.state.url : null,
        visible: live.webPane.state ? live.webPane.state.visible : null,
        bounds: live.webPane.state ? live.webPane.state.bounds : null,
        error: live.webPane.state ? live.webPane.state.error : null
      },
      desktopApps: Object.keys(live.desktopApps),
      desktopPane: {
        mode: live.desktopPane.mode,
        agentId: live.desktopPane.agentId,
        hiddenByModal: live.desktopPane.hiddenByModal,
        active: live.desktopPane.state ? live.desktopPane.state.active : null,
        appName: live.desktopPane.state ? live.desktopPane.state.appName : null,
        bounds: live.desktopPane.state ? live.desktopPane.state.bounds : null,
        error: live.desktopPane.state ? live.desktopPane.state.error : null,
        needsAccessibility: live.desktopPane.state ? live.desktopPane.state.needsAccessibility : null
      },
      cliPane: {
        mode: live.cliPane.mode,
        agentId: live.cliPane.agentId,
        status: live.cliPane.state ? live.cliPane.state.status : null,
        command: live.cliPane.state ? live.cliPane.state.command : null,
        pid: live.cliPane.state ? live.cliPane.state.pid : null,
        error: live.cliPane.state ? live.cliPane.state.error : null
      },
      dom: {
        sidebarItems: dom.groupChatList ? dom.groupChatList.children.length : 0,
        agentItems: dom.agentList ? dom.agentList.children.length : 0,
        blocks: dom.chatMessageStream
          ? dom.chatMessageStream.querySelectorAll('.warp-block, .agent-surface-card, .sys-line, .quorum-line, .chat-row').length
          : 0,
        banner: live.banner ? live.banner.style.display : null
      }
    };
  }

  function statusLabel(status) {
    return ({
      submitted: '已提交', working: '会诊中', completed: '已完成',
      failed: '失败', canceled: '已取消'
    })[status] || String(status || '');
  }

  function fmtClock(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    return d.toTimeString().slice(0, 8);
  }

  function fmtFullTime(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    const p = (n) => String(n).padStart(2, '0');
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
  }

  function errText(err) {
    if (!err) return '未知错误';
    const raw = err.message || String(err);
    return String(raw).replace(/^Error invoking remote method '[^']+':\s*(Error:\s*)?/, '');
  }

  function describeEvent(ev) {
    const d = ev.detail || {};
    // 旧事件名 steward.* 归一成 quorum.*，历史回放也能正确描述
    const kind = ev.kind.startsWith('steward.') ? 'quorum.' + ev.kind.slice('steward.'.length) : ev.kind;
    switch (kind) {
      case 'thread.created':
        return `新线程：${d.title || ''} → ${d.to || ''}`;
      case 'message.created':
        return `线程 ${ev.threadId || ''} 新消息（${d.type || ''}）`;
      case 'consult.started':
        return `${d.agent || ev.agentId || ''} 开始会诊${d.timeoutS ? '（超时 ' + d.timeoutS + 's）' : ''}`;
      case 'consult.finished': {
        const ms = typeof d.elapsedMs === 'number' ? ' · ' + (d.elapsedMs / 1000).toFixed(1) + 's' : '';
        return `${ev.agentId || ''} 会诊${d.ok ? '完成' : '失败'}${ms}`;
      }
      case 'consult.timeout':
        return `${ev.agentId || ''} 会诊超时（${d.timeoutS || '?'}s）`;
      case 'thread.closed':
        return `线程关闭：${d.resolution || ''}`;
      case 'thread.deleted':
        return `线程已删除：${d.title || ''}（${d.from || ''} → ${d.to || ''}）`;
      case 'group.cleared':
        return `群聊频道已清空（${d.cleared ?? 0} 条）`;
      case 'ask.pending_manual':
        return `${ev.agentId || ''} 为 manual 模式，等待人工回复`;
      case 'limit.hit':
        return `限额触发：${d.reason || ''}`;
      case 'quorum.review_started':
        return `群主巡检开始（${d.reason || ''}）` + (d.browse_enabled ? ' · 已开放浏览器' : '') + (d.browse_blocked ? ` · 浏览器不可用：${d.browse_blocked}` : '');
      case 'quorum.review_finished':
        return `群主巡检完成${typeof d.actions === 'number' ? ' · 动作 ' + d.actions : ''}` + (d.browse_enabled ? ' · 含浏览器往返' : '') + (d.browse_audit ? ' · 网页操作 ' + String(d.browse_audit).split('\n').length + ' 步' : '');
      case 'quorum.suggested':
        return `群主建议：${d.say || ''}`;
      case 'quorum.action':
        return `群主动作：${d.action || ''} ${d.detail || ''}`;
      case 'quorum.skipped':
        return `群主跳过：${d.detail || d.action || ''}`;
      case 'quorum.error':
        return `群主错误：${d.error || ''}`;
      case 'quorum.dispatch':
      case 'quorum.dispatch_finished':
      case 'quorum.dispatch_failed':
        return `${kind} · ${d.detail || d.agent || ''}`;
      default:
        return ev.kind + ' ' + JSON.stringify(d).slice(0, 160);
    }
  }

  // ---------------------------------------------------------------------------
  // 设置页代理（实现已拆分至 settings-view.js）
  // ---------------------------------------------------------------------------
  let settingsCtrl = null;
  function getSettingsCtrl() {
    if (!settingsCtrl && typeof window.createQuorumSettings === 'function') {
      settingsCtrl = window.createQuorumSettings({
        state, live, dom, SHELL, renderSidebar, renderMainStage, renderShellMain,
      });
    }
    return settingsCtrl;
  }
  function applyAppearancePrefs() { getSettingsCtrl()?.applyAppearancePrefs(); }
  function openSettings(page) { getSettingsCtrl()?.openSettings(page); }
  function renderSettings() { getSettingsCtrl()?.renderSettings(); }

  function closeOpenModals() {
    let closed = false;
    for (const m of [dom.newGroupModal, dom.contextPackageModal, dom.mcpConfigModal]) {
      if (m && m.style.display !== 'none' && m.style.display !== '') {
        m.style.display = 'none';
        closed = true;
      }
    }
    if (closed && SHELL) {
      setWebPaneModal(false);
      setDesktopPaneModal(false);
    }
    return closed;
  }

  function exitSettingsView() {
    if (state.activeType !== 'settings') return false;
    if (SHELL) {
      state.activeType = live.selected.type === 'agent' ? 'agent' : 'group';
      renderShellMain();
    } else {
      state.activeType = 'group';
      renderSidebar();
      renderMainStage();
    }
    return true;
  }

  function bindGlobalShortcuts() {
    for (const m of [dom.newGroupModal, dom.contextPackageModal, dom.mcpConfigModal]) {
      if (!m) continue;
      m.addEventListener('click', (e) => {
        if (e.target === m) closeOpenModals();
      });
    }
    document.addEventListener('keydown', (e) => {
      if (e.isComposing) return;
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (dom.globalSearchInput) {
          dom.globalSearchInput.focus();
          dom.globalSearchInput.select();
        }
        return;
      }
      if (mod && e.key.toLowerCase() === 'b') {
        // Simple 模式由 sidebar-simple.js 接管 ⌘B（收起为环列而非隐藏）
        if (dom.warpSidebar && !dom.warpSidebar.classList.contains('simple-on')) {
          e.preventDefault();
          dom.warpSidebar.style.display = dom.warpSidebar.style.display === 'none' ? 'flex' : 'none';
          if (SHELL) {
            setTimeout(syncPaneBounds, 60);
            setTimeout(fitCliPane, 60);
          }
        }
        return;
      }
      if (e.key === 'Escape') {
        if (closeOpenModals()) return;
        if (exitSettingsView()) return;
      }
    });
  }

  function init() {
    applyAppearancePrefs();
    bindGlobalShortcuts();
    if (SHELL) return initShellMode();
    // 浏览器里直接打开 Hub 时必须明确：这是 mock，不是真实 Hub 数据。
    document.title = 'Warp // Agent Hub（浏览器预览 / mock）';
    const banner = document.getElementById('browserPreviewBanner');
    if (banner) banner.hidden = false;
    const hint = document.getElementById('streamEmptyHint');
    if (hint) hint.textContent = '浏览器预览模式：下面是本地 mock 数据；真实 Agent / 线程 / 群主状态请用 Electron 壳打开。';
    cleanupLegacyStorage();
    renderSidebar();
    renderMainStage();
    initEvents();
  }

  document.addEventListener('DOMContentLoaded', init);
})();
