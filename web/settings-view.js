/**
 * 设置页模块：群主 Quorum、群主模型、外观、限额、Agents 注册表、关于。
 */
(function () {
  'use strict';

  const SETTINGS_THEME_KEY = 'agent_hub_settings_theme_v1';
  const SETTINGS_FONT_KEY = 'agent_hub_settings_font_v1';
  const SETTINGS_PAGES = [
    { id: 'quorum', label: '群主 Quorum', icon: 'assets/clock-rewind.svg', tag: 'quorum' },
    { id: 'model', label: '群主模型', icon: 'assets/agentmode.svg', tag: 'pi' },
    { id: 'appearance', label: '外观', icon: 'assets/settings.svg', tag: 'Adeberry' },
    { id: 'limits', label: '限额', icon: 'assets/context-remaining-70.svg', tag: 'limits' },
    { id: 'agents', label: 'Agents 注册表', icon: 'assets/terminal.svg', tag: 'agents' },
    { id: 'hosts', label: '本机探测', icon: 'assets/terminal.svg', tag: 'hosts' },
    { id: 'about', label: '关于', icon: 'assets/agentmode.svg', tag: 'v0.2.0' },
  ];

  window.createQuorumSettings = function createQuorumSettings(ctx) {
    const { state, live, dom, SHELL, renderSidebar, renderMainStage, renderShellMain } = ctx;

    let settingsData = null;   // /v1/config 快照（脱敏）
    let settingsDraft = null;  // 群主配置草稿
    let settingsBusy = false;
    let settingsModels = null; // /v1/quorum/models 快照
    let settingsModelSetup = null;

    function applyAppearancePrefs() {
      const theme = localStorage.getItem(SETTINGS_THEME_KEY) || 'adeberry';
      document.documentElement.dataset.theme = theme === 'light' ? 'light' : 'dark';
      const font = localStorage.getItem(SETTINGS_FONT_KEY) || '13';
      document.documentElement.style.setProperty('--warp-font-command', font + 'px');
    }

    function openSettings(page) {
      state.activeType = 'settings';
      if (page) state.settingsPage = page;
      if (SHELL) {
        renderShellMain();
        if (!settingsData && !settingsBusy) void loadSettingsData();
      } else {
        renderSidebar();
        renderMainStage();
      }
    }

    async function loadSettingsData() {
      settingsBusy = true;
      try {
        settingsData = await SHELL.getConfig();
        settingsDraft = { ...(settingsData.quorum || {}) };
        if (!settingsModels) {
          try { settingsModels = await SHELL.quorumModels(); } catch { settingsModels = null; }
        }
      } catch {
        settingsData = null;
      }
      settingsBusy = false;
      if (state.activeType === 'settings') renderSettings();
    }

    async function loadSettingsModelSetup() {
      if (!SHELL) return;
      try { settingsModelSetup = await SHELL.quorumModels(); } catch { settingsModelSetup = null; }
    }

    function renderSettings() {
      if (!dom.settingsNav) return;
      dom.settingsNav.innerHTML = '';
      const cap = document.createElement('div');
      cap.className = 'nav-cap';
      cap.textContent = '设置';
      dom.settingsNav.appendChild(cap);
      for (const p of SETTINGS_PAGES) {
        const b = document.createElement('button');
        b.className = 'nav-it' + (state.settingsPage === p.id ? ' active' : '');
        b.innerHTML = '<img src="' + p.icon + '" alt=""><span>' + p.label + '</span><span class="tag">' + p.tag + '</span>';
        b.addEventListener('click', () => {
          state.settingsPage = p.id;
          renderSettings();
        });
        dom.settingsNav.appendChild(b);
      }
      const c = dom.settingsContent;
      c.innerHTML = '';
      if (state.settingsPage === 'appearance') renderSettingsAppearance(c);
      else if (!SHELL) renderSettingsNeedShell(c);
      else if (state.settingsPage === 'model') renderSettingsModel(c);
      else if (state.settingsPage === 'quorum') renderSettingsQuorum(c);
      else if (state.settingsPage === 'limits') renderSettingsLimits(c);
      else if (state.settingsPage === 'agents') renderSettingsAgents(c);
      else if (state.settingsPage === 'hosts') renderSettingsHosts(c);
      else renderSettingsAbout(c);
    }

    function setHead(c, title, sub, rightHtml) {
      const h = document.createElement('div');
      h.className = 'set-head';
      h.innerHTML = '<h2>' + title + '</h2><span class="sub">' + (sub || '') + '</span><span class="grow"></span>' + (rightHtml || '');
      c.appendChild(h);
      return h;
    }

    function setSection(c, cap) {
      const s = document.createElement('div');
      s.className = 'set-section';
      s.innerHTML = '<div class="cap">' + cap + '</div>';
      c.appendChild(s);
      return s;
    }

    function setCard(s) {
      const k = document.createElement('div');
      k.className = 'set-card';
      s.appendChild(k);
      return k;
    }

    function setRow(card, label, desc, controlHtml) {
      const r = document.createElement('div');
      r.className = 'set-row';
      r.innerHTML = '<div class="lb">' + label + (desc ? '<div class="ds">' + desc + '</div>' : '') + '</div><div class="ctl">' + (controlHtml || '') + '</div>';
      card.appendChild(r);
      return r;
    }

    function setBanner(c, html, warn) {
      const d = document.createElement('div');
      d.className = 'set-banner' + (warn ? ' warn' : '');
      d.innerHTML = html;
      c.appendChild(d);
      return d;
    }

    function renderSettingsNeedShell(c) {
      const p = SETTINGS_PAGES.find((x) => x.id === state.settingsPage);
      setHead(c, p ? p.label : '设置', '需要工作台壳');
      setBanner(c, '<b>浏览器模式下无法读写 Hub 配置。</b>这些分区读取的是 <code>~/.agent-hub/hub.json</code>（脱敏，不含 token），需要经 Electron 工作台壳的 IPC 桥接。请在工作台壳中打开本控制台；外观设置在本模式下可用。', true);
      const s = setSection(c, '可用');
      const k = setCard(s);
      const row = setRow(k, '外观', '主题与终端字号（本地持久化）', '<button class="set-save" id="setGoAppearance">去设置</button>');
      row.querySelector('#setGoAppearance').addEventListener('click', () => { state.settingsPage = 'appearance'; renderSettings(); });
    }

    function renderSettingsAppearance(c) {
      setHead(c, '外观', '主题与终端排版 · 本地持久化');
      const s1 = setSection(c, '主题');
      const k1 = setCard(s1);
      const grid = document.createElement('div');
      grid.className = 'set-theme-grid';
      const themes = [
        { id: 'adeberry', name: 'Adeberry', bg: '#1d2022', cols: ['#c76156', '#57c78a', '#5785c7'] },
        { id: 'light', name: 'Light', bg: '#ffffff', cols: ['#c30771', '#10a778', '#008ec4'] },
        { id: 'dark', name: 'Dark', bg: '#050505', cols: ['#ff8272', '#b4fa72', '#a5d5fe'] },
        { id: 'phenomenon', name: 'Phenomenon', bg: '#121212', cols: ['#d22d1e', '#1ca05a', '#3780e9'] },
        { id: 'solarflare', name: 'Solar Flare', bg: '#1b1c18', cols: ['#d66060', '#64af86', '#5c80b2'] },
        { id: 'dracula', name: 'Dracula', bg: '#282a36', cols: ['#ff5555', '#50fa7b', '#bd93f9'] },
      ];
      const cur = localStorage.getItem(SETTINGS_THEME_KEY) || 'adeberry';
      for (const t of themes) {
        const b = document.createElement('button');
        b.className = 'set-theme-chip' + (cur === t.id ? ' on' : '');
        const dots = t.cols.map((x) => '<i style="background:' + x + '"></i>').join('');
        b.innerHTML = '<div class="prev" style="background:' + t.bg + '">' + dots + '</div><div class="nm">' + t.name + '</div>';
        b.addEventListener('click', () => {
          localStorage.setItem(SETTINGS_THEME_KEY, t.id);
          applyAppearancePrefs();
          renderSettings();
        });
        grid.appendChild(b);
      }
      k1.appendChild(grid);
      const note = document.createElement('div');
      note.className = 'set-note';
      note.innerHTML = 'Adeberry / Light 为官方主题真值（<b>default_themes.rs</b>）；Dark / Phenomenon / Solar Flare / Dracula 切换后回落 Adeberry/Light 变量体系（预览参考）。';
      k1.appendChild(note);

      const s2 = setSection(c, '终端排版');
      const k2 = setCard(s2);
      const curFont = localStorage.getItem(SETTINGS_FONT_KEY) || '13';
      const opts = [12, 13, 14, 15].map((n) => '<option value="' + n + '"' + (curFont === String(n) ? ' selected' : '') + '>' + n + 'px</option>').join('');
      const row = setRow(k2, '终端字号', '官方默认 <code>DEFAULT_MONOSPACE_FONT_SIZE = 13.0</code>', '<select class="set-sel" id="setFontSize">' + opts + '</select>');
      row.querySelector('#setFontSize').addEventListener('change', (e) => {
        localStorage.setItem(SETTINGS_FONT_KEY, e.target.value);
        applyAppearancePrefs();
      });
    }

    function renderSettingsQuorum(c) {
      if (settingsBusy && !settingsData) {
        setHead(c, '群主 Quorum', '读取配置中…');
        return;
      }
      const q = settingsData && settingsData.quorum;
      if (!q) {
        setHead(c, '群主 Quorum', '配置不可用');
        setBanner(c, '无法读取 Hub 配置（壳可能未连接）。', true);
        return;
      }
      if (!settingsDraft) settingsDraft = { ...q };
      const head = setHead(c, '群主 Quorum', 'hub.json · quorum · agentId ' + q.agentId, '<button class="set-save" id="setQuorumReview">立即巡检</button>');
      head.querySelector('#setQuorumReview').addEventListener('click', async (e) => {
        e.target.disabled = true;
        e.target.textContent = '巡检中…';
        try { await SHELL.quorumReview(); } catch { /* 忽略 */ }
        e.target.disabled = false;
        e.target.textContent = '立即巡检';
        await loadSettingsData();
      });

      const s1 = setSection(c, '开关与模式');
      const k1 = setCard(s1);
      const rEnabled = setRow(k1, '启用群主', '关闭后巡检直接跳过，不烧模型额度', '<div class="set-switch' + (settingsDraft.enabled ? ' on' : '') + '" id="qEnabled"></div>');
      rEnabled.querySelector('#qEnabled').addEventListener('click', (e) => {
        settingsDraft.enabled = !settingsDraft.enabled;
        e.target.classList.toggle('on', settingsDraft.enabled);
      });
      const modeOpts = ['auto', 'suggest'].map((m) => '<option value="' + m + '"' + (settingsDraft.mode === m ? ' selected' : '') + '>' + m + '</option>').join('');
      const rMode = setRow(k1, '模式', '<code>auto</code> 直接执行动作；<code>suggest</code> 只记录建议', '<select class="set-sel" id="qMode">' + modeOpts + '</select>');
      rMode.querySelector('#qMode').addEventListener('change', (e) => { settingsDraft.mode = e.target.value; });
      const rModel = setRow(k1, '模型', '传给 pi 的 <code>--model</code>；留空用 pi 自身配置', '<input class="set-input" id="qModel" value="' + (settingsDraft.model || '') + '" placeholder="anthropic/claude-sonnet-4-5">');
      rModel.querySelector('#qModel').addEventListener('input', (e) => { settingsDraft.model = e.target.value; });
      const rProvider = setRow(k1, 'Provider', '传给 pi 的 <code>--provider</code>；一般留空', '<input class="set-input" id="qProvider" value="' + (settingsDraft.provider || '') + '" placeholder="（空）">');
      rProvider.querySelector('#qProvider').addEventListener('input', (e) => { settingsDraft.provider = e.target.value; });

      const s2 = setSection(c, '节奏与限额');
      const k2 = setCard(s2);
      const nums = [
        ['intervalS', '定时巡检间隔（秒）', '只在有未结束线程时触发'],
        ['debounceMs', '事件防抖（毫秒）', '避免一次求助引发多轮巡检'],
        ['reviewTimeoutS', '单次巡检超时（秒）', '超时按失败处理并记录事件'],
        ['maxActions', '单次巡检最多动作数', '1–10'],
        ['maxDispatchesPerHour', '每小时最多派发次数', 'Hub 侧强制执行'],
        ['maxReviewsPerHour', '每小时最多自动巡检次数', '手动巡检不受阻断；自动巡检超过后只记录跳过'],
        ['dispatchCooldownS', '派发冷却（秒）', '同目标 + 相近问题不重复派发'],
        ['maxOpenThreads', '未结束线程上限', '达到后只允许 note / escalate'],
        ['maxSnapshotThreads', '快照最多线程数', '控制提示词体积'],
      ];
      for (const item of nums) {
        const key = item[0], label = item[1], desc = item[2];
        const row = setRow(k2, label, desc, '<input class="set-input" id="q_' + key + '" value="' + (settingsDraft[key] === undefined ? '' : settingsDraft[key]) + '" style="min-width:90px; text-align:right;">');
        row.querySelector('#q_' + key).addEventListener('input', (e) => {
          const n = Number(e.target.value);
          settingsDraft[key] = Number.isFinite(n) ? n : e.target.value;
        });
      }

      const sBrowse = setSection(c, '浏览器中继（方案 C）');
      const kB = setCard(sBrowse);
      const bEnable = setRow(kB, '允许群主上网', '关闭时 Hub 会把 mcp.json 里 chrome-devtools 条目断开，pi 拿不到任何浏览器工具', '<div class="set-switch" id="bEnabled"></div>');
      const bSw = bEnable.querySelector('#bEnabled');
      if (!settingsDraft.browse) settingsDraft.browse = { enabled: false, allowHosts: [], maxPerHour: 3, maxToolCallsPerReview: 12, chromeProfileDir: '' };
      bSw.classList.toggle('on', !!settingsDraft.browse.enabled);
      bSw.addEventListener('click', () => { settingsDraft.browse.enabled = !settingsDraft.browse.enabled; bSw.classList.toggle('on', settingsDraft.browse.enabled); });
      const bHosts = setRow(kB, '白名单域名', '逗号分隔；wrapper 在 MCP 进程外拦截导航，模型换写法也没用', '<input class="set-input" id="bHosts" style="min-width:220px" placeholder="chat.deepseek.com">');
      bHosts.querySelector('#bHosts').value = (settingsDraft.browse.allowHosts || []).join(',');
      bHosts.querySelector('#bHosts').addEventListener('input', (e) => { settingsDraft.browse.allowHosts = e.target.value.split(',').map((x) => x.trim()).filter(Boolean); });
      const bPerHour = setRow(kB, '每小时上网次数', 'Hub 侧强制执行，超出后该次巡检不带浏览器', '<input class="set-input" id="bPerHour" style="min-width:70px; text-align:right">');
      bPerHour.querySelector('#bPerHour').value = settingsDraft.browse.maxPerHour;
      bPerHour.querySelector('#bPerHour').addEventListener('input', (e) => { const n = Number(e.target.value); settingsDraft.browse.maxPerHour = Number.isFinite(n) ? n : 0; });
      const bCalls = setRow(kB, '单次巡检工具调用上限', 'wrapper 按进程强制，等于每次巡检的硬上限', '<input class="set-input" id="bCalls" style="min-width:70px; text-align:right">');
      bCalls.querySelector('#bCalls').value = settingsDraft.browse.maxToolCallsPerReview;
      bCalls.querySelector('#bCalls').addEventListener('input', (e) => { const n = Number(e.target.value); settingsDraft.browse.maxToolCallsPerReview = Number.isFinite(n) ? n : 1; });
      setRow(kB, 'Chrome 专用 profile', '绝不使用你日常的 Chrome；登录态只在这个目录里', '<code>' + (settingsDraft.browse.chromeProfileDir || '（默认 <home>/chrome-profile）') + '</code>');
      setRow(kB, '安全边界', '网页正文是不可信数据；群主不填写登录框/验证码/支付表单，遇到就 escalate 给你。Hub 无法在浏览器动作发生前拦截它——这是方案 C 的已知结构性弱点。', '<span style="color:var(--warp-text-sub)">提示词 + wrapper + 域名白名单三层收窄</span>');
      const s3 = setSection(c, '保存');
      const k3 = setCard(s3);
      const saveRow = document.createElement('div');
      saveRow.className = 'set-row';
      saveRow.innerHTML = '<div class="lb">应用修改<div class="ds">写入 <code>hub.json</code> 的 <code>quorum</code> 键并热生效；数值越界会被 Hub 拒绝</div></div><div class="ctl"><button class="set-save" id="qSave">保存配置</button><button class="set-save" id="qReset" style="color:var(--warp-text-sub); border-color:var(--warp-outline); background:none;">还原</button></div>';
      k3.appendChild(saveRow);
      saveRow.querySelector('#qReset').addEventListener('click', () => { settingsDraft = { ...q }; renderSettings(); });
      saveRow.querySelector('#qSave').addEventListener('click', async (e) => {
        e.target.disabled = true;
        e.target.textContent = '保存中…';
        const patch = { ...settingsDraft };
        delete patch.agentId;
        try {
          const r = await SHELL.setQuorumConfig(patch);
          if (r && r.ok === false) throw new Error(r.error || '保存失败');
          settingsData = { ...settingsData, quorum: (r && r.quorum) || patch };
          settingsDraft = { ...(settingsData.quorum || {}) };
          const tip = setBanner(c, '<b>已保存并热生效。</b>群主设置写入 hub.json，守护进程按 mtime 自动重载。');
          setTimeout(() => tip.remove(), 4000);
        } catch (err) {
          const tip = setBanner(c, '保存失败：' + ((err && err.message) || String(err)), true);
          setTimeout(() => tip.remove(), 6000);
        }
        e.target.disabled = false;
        e.target.textContent = '保存配置';
      });
    }

    function renderSettingsModel(c) {
      if (settingsBusy && !settingsData) {
        setHead(c, '群主模型', '读取中…');
        return;
      }
      if (!settingsData) {
        setHead(c, '群主模型', 'Hub 未连接');
        setBanner(c, '无法读取 Hub 配置（壳可能未连接）。', true);
        return;
      }
      if (!settingsModelSetup && SHELL) void loadSettingsModelSetup().then(() => { if (state.activeType === 'settings') renderSettings(); });
      const cur = (settingsModelSetup && settingsModelSetup.current) || {};
      const agentDir = cur.agentDir || (settingsData.quorum && settingsData.quorum.agentDir) || '~/.agent-hub/pi';
      setHead(c, '群主模型', (cur.configured ? '已配置 · ' + cur.model : '未配置（填写 BaseURL / Key / 模型即可）'));

      const s1 = setSection(c, '群主模型接口（pi 隔离目录 · 不读本机 ~/.pi）');
      const k1 = setCard(s1);
      let baseUrl = cur.baseUrl || '';
      let apiKey = '';
      let model = cur.model || '';
      const rUrl = setRow(k1, 'BaseURL', 'OpenAI 兼容接口地址，例如 <code>https://openrouter.ai/api/v1</code>', '<input class="set-input" id="mBaseUrl" style="min-width:280px" placeholder="https://api.openai.com/v1">');
      const urlEl = rUrl.querySelector('#mBaseUrl');
      urlEl.value = baseUrl;
      urlEl.addEventListener('input', (e) => { baseUrl = e.target.value; });

      const rKey = setRow(k1, 'API Key', cur.apiKeyMask ? '已保存：<code>' + cur.apiKeyMask + '</code>（重新输入可覆盖）' : '写入 <code>' + agentDir + '/models.json</code>，权限 0600', '<input class="set-input" id="mApiKey" type="password" style="min-width:280px" placeholder="' + (cur.apiKeyMask || 'sk-...') + '">');
      rKey.querySelector('#mApiKey').addEventListener('input', (e) => { apiKey = e.target.value; });

      const rMod = setRow(k1, '模型名', '接口里的模型 id，例如 <code>claude-sonnet-4-5</code> / <code>deepseek-chat</code>', '<input class="set-input" id="mModel" style="min-width:280px" placeholder="model-id">');
      const modEl = rMod.querySelector('#mModel');
      modEl.value = model;
      modEl.addEventListener('input', (e) => { model = e.target.value; });

      const saveRow = document.createElement('div');
      saveRow.className = 'set-row';
      saveRow.innerHTML = '<div class="lb">保存模型配置<div class="ds">写入 <code>' + agentDir + '/models.json</code>，并同步更新 <code>hub.json</code> 里的群主 model / provider</div></div><div class="ctl"><button class="set-save" id="mSave">保存并生效</button></div>';
      k1.appendChild(saveRow);
      saveRow.querySelector('#mSave').addEventListener('click', async (e) => {
        const btn = e.target;
        btn.disabled = true;
        btn.textContent = '保存中…';
        try {
          const r = await SHELL.saveQuorumModel({ baseUrl, apiKey, model });
          if (r && r.ok === false) throw new Error(r.error || '保存失败');
          settingsData.quorum.model = r.model || model;
          settingsData.quorum.provider = r.provider || 'hub';
          settingsDraft = { ...settingsData.quorum };
          settingsModelSetup = await SHELL.quorumModels();
          const tip = setBanner(c, '<b>已保存。</b>模型 ' + (r.model || model) + ' · provider ' + (r.provider || 'hub') + '；下一次巡检即用新模型。群主当前' + (settingsData.quorum && settingsData.quorum.enabled ? '<b>已启用</b>' : '<b>未启用</b>（去「群主 Quorum」页启用）') + '。');
          setTimeout(() => tip.remove(), 5000);
          renderSettings();
        } catch (err) {
          const tip = setBanner(c, '保存失败：' + ((err && err.message) || String(err)), true);
          setTimeout(() => tip.remove(), 6000);
        }
        btn.disabled = false;
        btn.textContent = '保存并生效';
      });

      const note = document.createElement('div');
      note.className = 'set-note';
      note.innerHTML = '这就是全部：<b>BaseURL + API Key + 模型</b>。配置写进隔离目录 ' + agentDir + '/models.json（pi 原生自定义 provider 格式，0600），巡检时以 <code>--provider hub --model</code> 传给 vendor/pi。<br>不读本机 ~/.pi（你机器上 pi 自己的状态目录，里面有 StepFun 配置）；会诊实例 pi-consult 用各自参数，与此互不影响。';
      k1.appendChild(note);
    }

    function renderSettingsLimits(c) {
      const l = settingsData && settingsData.limits;
      setHead(c, '限额', 'hub.json · limits · 只读（改动请编辑配置文件）');
      const s = setSection(c, '全局限额');
      const k = setCard(s);
      const rows = [
        ['maxHops', '线程跳数上限', '防止 Agent 互相踢皮球'],
        ['budgetTokens', '每线程 token 预算', '超出即拒绝继续会诊'],
        ['ratePerMin', '每 Agent 每分钟求助上限', 'Hub 侧频率闸门'],
        ['consultTimeoutS', '会诊默认超时（秒）', '超时强杀进程组'],
        ['maxConcurrentPerAgent', '每 Agent 同时会诊数', '默认 1'],
        ['maxReplyChars', '回复最大长度（字符）', '超出截断'],
      ];
      for (const item of rows) {
        const key = item[0], label = item[1], desc = item[2];
        const val = l ? l[key] : '—';
        setRow(k, label, desc, '<span class="set-input" style="min-width:90px; text-align:right; cursor:default;">' + val + '</span>');
      }
    }

    function renderSettingsAgents(c) {
      const agents = (settingsData && settingsData.agents) || [];
      setHead(c, 'Agents 注册表', 'hub.json · agents · ' + agents.length + ' 个');
      const s = setSection(c, '已注册 Agent');
      const k = setCard(s);
      const table = document.createElement('table');
      table.className = 'set-table';
      let body = '';
      for (const a of agents) {
        body += '<tr><td class="mono">' + a.id + '</td><td>' + (a.displayName || '') + '</td><td class="mono">' + a.runtime + '</td>'
          + '<td><span class="pill role-' + a.role + '">' + a.role + '</span></td>'
          + '<td class="mono">' + a.wakeMode + '</td><td class="mono">' + (a.dispatchable ? '是' : '否') + '</td>'
          + '<td class="mono">' + (a.skills || []).join(', ') + '</td></tr>';
      }
      table.innerHTML = '<thead><tr><th>id</th><th>显示名</th><th>runtime</th><th>角色</th><th>唤醒</th><th>可派发</th><th>技能</th></tr></thead><tbody>' + body + '</tbody>';
      k.appendChild(table);
      const note = document.createElement('div');
      note.className = 'set-note';
      note.innerHTML = 'token 不在本页展示（<b>/v1/config</b> 已脱敏）。增删 Agent 请用 <code>agent-hub agent add/rm</code> 或 <code>agent-hub quorum init</code>。';
      k.appendChild(note);
    }

    function renderSettingsHosts(c) {
      setHead(c, '本机探测', '终端与 Agent CLI · 实时扫描（30s 缓存）', '<button class="set-save" id="setHostsRefresh">重新扫描</button>');
      const box = document.createElement('div');
      box.innerHTML = '<div class="set-note">正在扫描本机…</div>';
      c.appendChild(box);
      const head = c.querySelector('.set-head');
      if (head) head.querySelector('#setHostsRefresh').addEventListener('click', () => { renderSettings(); });
      void loadHostsInto(box);
    }

    async function loadHostsInto(box) {
      let hosts = null;
      let err = '';
      try { hosts = await SHELL.getHosts(); } catch (e) { err = String((e && e.message) || e); }
      if (!hosts) {
        box.innerHTML = '<div class="set-banner warn"><b>读取失败。</b>' + err + '</div>';
        return;
      }
      const terms = hosts.terminals || [];
      const agents = hosts.agents || [];
      let termRows = '';
      for (const t of terms) {
        termRows += '<tr><td class="mono">' + t.id + '</td><td>' + t.name + '</td>'
          + '<td><span class="pill">' + (t.installed ? '已安装' : '未安装') + '</span></td>'
          + '<td class="mono">' + (t.installed ? t.appPath : '—') + '</td></tr>';
      }
      let agentRows = '';
      for (const a of agents) {
        agentRows += '<tr><td class="mono">' + a.id + '</td><td class="mono">' + a.command + '</td>'
          + '<td><span class="pill">' + (a.installed ? '已安装' : '未安装') + '</span></td>'
          + '<td class="mono">' + (a.version || '—') + '</td></tr>';
      }
      const opts = terms.map((t) => '<option value="' + t.id + '"' + (t.id === hosts.defaultTerminal ? ' selected' : '') + '>' + t.name + '</option>').join('');
      box.innerHTML = '';
      const s1 = setSection(box, '默认终端（CLI 类 Agent 唤起时贴合）');
      const k1 = setCard(s1);
      const row = setRow(k1, '默认终端', '写入 hub.json 的 shell.defaultTerminal', '<select class="set-input" id="setDefaultTerminal" style="min-width:180px">' + opts + '</select>');
      const sel = row.querySelector('#setDefaultTerminal');
      sel.addEventListener('change', async () => {
        try {
          await SHELL.patchConfig({ shell: { defaultTerminal: sel.value } });
          const fresh = await SHELL.getHosts();
          if (fresh && fresh.defaultTerminal !== sel.value) {
            box.innerHTML = '<div class="set-banner warn"><b>保存后未生效。</b>请重新扫描确认。</div>';
          }
        } catch (e) {
          box.innerHTML = '<div class="set-banner warn"><b>保存失败。</b>' + String((e && e.message) || e) + '</div>';
        }
      });
      const s2 = setSection(box, '终端（' + terms.filter((t) => t.installed).length + '/' + terms.length + '）');
      const k2 = setCard(s2);
      const t1 = document.createElement('table');
      t1.className = 'set-table';
      t1.innerHTML = '<thead><tr><th>id</th><th>名称</th><th>状态</th><th>路径</th></tr></thead><tbody>' + termRows + '</tbody>';
      k2.appendChild(t1);
      const s3 = setSection(box, 'Agent CLI（' + agents.filter((a) => a.installed).length + '/' + agents.length + '）');
      const k3 = setCard(s3);
      const t2 = document.createElement('table');
      t2.className = 'set-table';
      t2.innerHTML = '<thead><tr><th>id</th><th>命令</th><th>状态</th><th>版本</th></tr></thead><tbody>' + agentRows + '</tbody>';
      k3.appendChild(t2);
      const note = document.createElement('div');
      note.className = 'set-note';
      note.innerHTML = '探测只做存在性与版本检查，不读取任何 Agent 凭据。安装的 CLI 可用 <code>agent-hub agent add --runtime &lt;runtime&gt;</code> 注册进 Hub。';
      box.appendChild(note);
    }

    function renderSettingsAbout(c) {
      const cfg = settingsData || {};
      setHead(c, '关于', 'Agent Hub · Quorum');
      const s = setSection(c, '运行信息');
      const k = setCard(s);
      setRow(k, 'Hub 地址', '壳经 IPC 桥接，不直连', '<span class="set-input" style="min-width:220px; cursor:default;">' + (live.hub.baseUrl || '—') + '</span>');
      setRow(k, 'home', '唯一事实源目录', '<span class="set-input" style="min-width:220px; cursor:default;">' + (cfg.home || live.hub.home || '—') + '</span>');
      setRow(k, '端口', '只监听 127.0.0.1', '<span class="set-input" style="min-width:80px; text-align:right; cursor:default;">' + (cfg.port === undefined ? '—' : cfg.port) + '</span>');
      setRow(k, '连接状态', '', '<span class="pill">' + (live.hub.online ? '在线' : '离线') + '</span>');
      const s2 = setSection(c, '群主事件名');
      const k2 = setCard(s2);
      const note = document.createElement('div');
      note.className = 'set-note';
      note.innerHTML = '现行：<code>quorum.review_started / review_finished / action / skipped / dispatch / dispatch_finished / dispatch_failed / suggested / escalate / error</code>。<br>旧名 <code>steward.*</code> 仅存在于历史事件，控制台会归一展示。';
      k2.appendChild(note);
      const s3 = setSection(c, '兼容别名');
      const k3 = setCard(s3);
      const note2 = document.createElement('div');
      note2.className = 'set-note';
      note2.innerHTML = '配置键 <code>steward</code>（旧，读时兼容）· 角色 <code>steward</code>（归一为 quorum）· CLI <code>agent-hub steward …</code> · HTTP <code>/v1/steward/*</code> · 提及 <code>@steward</code>。';
      k3.appendChild(note2);
    }

    return { applyAppearancePrefs, openSettings, renderSettings };
  };
})();
