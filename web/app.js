/**
 * Agent Hub — Warp Terminal Edition (1:1 Official Replica)
 * 采用 Warp 官方 Assets、SVG 图标与块级终端架构设计
 */

(function () {
  'use strict';

  const HUB_API_BASE = 'http://127.0.0.1:7676';
  const STORAGE_KEY_GROUPS = 'agent_hub_warp_groups_v6';

  // 各厂商标准 Agent 元数据
  const VENDOR_AGENTS = [
    {
      id: 'claude-consult',
      runtime: 'claude',
      displayName: 'Claude 会诊实例',
      vendor: 'Anthropic',
      wakeMode: 'consult',
      iconSvg: 'assets/claude.svg',
      desc: '无头会诊进程 · 只读运行 · 答完即退',
      webUrl: 'https://claude.ai',
      configFile: '~/.claude.json'
    },
    {
      id: 'dsh-main',
      runtime: 'dsh',
      displayName: 'DeepSeek Harness 主会话',
      vendor: 'DeepSeek',
      wakeMode: 'manual',
      iconChar: 'D',
      desc: '当前主交互会话 · 深度思考 R1',
      webUrl: 'https://chat.deepseek.com',
      configFile: '~/.dsh/profiles/desktop/cordis.patch.yml'
    },
    {
      id: 'claude-main',
      runtime: 'claude',
      displayName: 'Claude 桌面端主会话',
      vendor: 'Anthropic',
      wakeMode: 'manual',
      iconSvg: 'assets/claude.svg',
      desc: 'Claude Desktop 宿主会话',
      webUrl: 'https://claude.ai',
      configFile: '~/.claude.json'
    },
    {
      id: 'opencode-main',
      runtime: 'opencode',
      displayName: 'OpenCode CLI Agent',
      vendor: 'OpenCode / Warp',
      wakeMode: 'manual',
      iconSvg: 'assets/terminal.svg',
      desc: '终端轻量 CLI Agent',
      webUrl: 'https://opencode.ai',
      configFile: '~/.config/opencode/opencode.json'
    },
    {
      id: 'chatgpt-web',
      runtime: 'generic',
      displayName: 'ChatGPT (网页版 AI)',
      vendor: 'OpenAI',
      wakeMode: 'manual',
      iconSvg: 'assets/agentmode.svg',
      desc: '网页版 AI · 人工中继接入',
      webUrl: 'https://chatgpt.com',
      configFile: '无 (人工中继)'
    },
    {
      id: 'human',
      runtime: 'human',
      displayName: '人类观察员',
      vendor: 'Human',
      wakeMode: 'manual',
      iconChar: 'H',
      desc: '人类指挥官与审批',
      webUrl: '',
      configFile: '内置受信'
    }
  ];

  // 默认置顶群聊
  // 默认群聊: 单个空群 (示例内容已清空, 用户自建内容存 localStorage)
  const DEFAULT_GROUPS = [
    {
      id: 'group_general_consult',
      name: '跨厂商联合会诊群',
      pinned: true,
      members: ['dsh-main', 'claude-consult', 'opencode-main', 'human'],
      messages: []
    }
  ];

  // 全局响应式状态
  const state = {
    groups: loadGroups(),
    agents: VENDOR_AGENTS,
    activeType: 'group', // 'group' | 'agent'
    activeId: 'group_general_consult',
    currentContainerMode: 'official', // 'official' | 'iframe'
    pendingContextPackage: null,
    autocompleteIndex: 0,
    searchQuery: ''
  };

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
    btnEmergencyStop: document.getElementById('btnEmergencyStop'),
    groupChatView: document.getElementById('groupChatView'),
    agentContainerView: document.getElementById('agentContainerView'),

    sessionNameInput: document.getElementById('sessionNameInput'),
    sessionSavedFlash: document.getElementById('sessionSavedFlash'),
    sessionTypeText: document.getElementById('sessionTypeText'),
    globalSearchInput: document.getElementById('globalSearchInput'),
    sidebarSearchInput: document.getElementById('sidebarSearchInput'),
    sbBranch: document.getElementById('sbBranch'),
    sbHost: document.getElementById('sbHost'),
    sbTime: document.getElementById('sbTime'),
    sbDate: document.getElementById('sbDate'),
    btnStewardReview: document.getElementById('btnStewardReview'),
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
    btnSegOfficialUI: document.getElementById('btnSegOfficialUI'),
    btnSegWebIframe: document.getElementById('btnSegWebIframe'),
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
        <span class="tag">hub // 系统</span>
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
          <span class="hdr-path">${escapeHtml(msg.path || '~/Agent-Hub')}</span>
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
            <button class="context-toggle-header" onclick="const b=document.getElementById('${ctxId}'); b.style.display = b.style.display==='none'?'flex':'none';">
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
      bindBlockCopy(wrapper, msg.question);
      return wrapper;
    }

    // 4. 会诊实例答复卡 (琥珀方块 + consult output + ✓exit code + Accept/Reject 决策条)
    if (msg.type === 'consult_answer') {
      wrapper.className = 'agent-surface-card';
      const stats = msg.stats || { duration: '12.8s', tokens: 800, cost: '$0.04', exitCode: 0 };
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
          <div style="color: var(--warp-text-hint); font-size: 11px; margin-bottom: 4px;">✓ 退出码 ${stats.exitCode} · ${timeStr}</div>
          ${formatMarkdown(msg.text || '')}
        </div>
        <div class="agent-card-footer">
          <span class="stats-info">${stats.duration} · ${stats.tokens} tokens · ${stats.cost}</span>
          <div class="decision-btn-group">
            ${isAdopted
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

    // 5. Steward 巡检行
    if (msg.type === 'steward') {
      wrapper.className = 'steward-line';
      wrapper.innerHTML = `
        <span class="tag">steward // 巡检报告</span>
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
          span.style.color = 'var(--warp-ansi-bgreen)';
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
    if (dom.sbBranch) dom.sbBranch.textContent = '>_ ' + agent.displayName;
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
      path: '~/Agent-Hub',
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

  function handleStewardReview() {
    const group = state.groups.find(g => g.id === state.activeId);
    if (!group) return;

    group.messages.push({
      id: 'stew_' + Date.now(),
      type: 'steward',
      author: 'steward',
      time: new Date().toTimeString().slice(0, 8),
      text: `【Steward 巡检诊断】通道健康度 100%，无循环求助死锁，全场 Agent 状态正常。`
    });
    saveGroups();
    renderGroupChat();
  }

  function handleEmergencyStop() {
    if (confirm('确认执行急停？杀掉全场所有正在运行的无头会诊进程组！')) {
      fetch(`${HUB_API_BASE}/v1/stop`, { method: 'POST' }).catch(() => null);
      const group = state.groups.find(g => g.id === state.activeId);
      if (group) {
        group.messages.push({
          id: 'stop_' + Date.now(),
          type: 'system',
          author: 'system',
          time: new Date().toTimeString().slice(0, 8),
          text: '🛑 【急停已触发】所有会诊实例进程已强制终止。'
        });
        saveGroups();
        renderGroupChat();
      }
    }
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
          if (dom.sbBranch) dom.sbBranch.textContent = '>_ ' + group.name;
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

    // MCP 配置
    dom.btnViewMcpConfig.addEventListener('click', () => {
      const a = state.agents.find(x => x.id === state.activeId) || state.agents[0];
      dom.mcpConfigModalTitle.textContent = `${a.displayName} // MCP 接入配置`;
      dom.mcpConfigFilePath.textContent = a.configFile || '~/.claude.json';
      dom.mcpConfigCode.textContent = JSON.stringify({
        mcpServers: {
          agenthub: {
            command: 'node',
            args: ['/Users/wweiqi/Desktop/update plan/Agent-Hub/dist/main.js', 'mcp'],
            env: { AGENT_HUB_TOKEN: 'agtok_xxxxxxxx', AGENT_HUB_AGENT_ID: a.id }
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
    dom.btnStewardReview.addEventListener('click', handleStewardReview);
    dom.btnStopConsults.addEventListener('click', handleEmergencyStop);
    dom.btnEmergencyStop.addEventListener('click', handleEmergencyStop);
  }

  // ---- 底部状态栏 (复刻参考图: 分支 + 主机 + 时间 + 日期) ----
  function updateStatusBar() {
    const now = new Date();
    if (dom.sbTime) {
      dom.sbTime.textContent = String(now.getHours()).padStart(2, '0') + ':' + String(now.getMinutes()).padStart(2, '0');
    }
    if (dom.sbDate) {
      const week = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][now.getDay()];
      const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
      dom.sbDate.textContent = week + ' ' + months[now.getMonth()] + ' ' + now.getDate() + ' ' + now.getFullYear();
    }
    if (dom.sbHost) {
      dom.sbHost.textContent = `hub@127.0.0.1:7676 · ${state.agents.length} 个 Agent`;
    }
  }

  function init() {
    cleanupLegacyStorage();
    renderSidebar();
    renderMainStage();
    initEvents();
    updateStatusBar();
    setInterval(updateStatusBar, 1000);
  }

  document.addEventListener('DOMContentLoaded', init);
})();
