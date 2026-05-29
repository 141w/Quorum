/* ============================================================
   Quorum Desktop — Home View
   Matches test/desktop-home.html style exactly
   ============================================================ */

window.ViewHome = {
  _selectedAgents: ['architect', 'security_expert', 'summarizer'],
  _decisionMode: 'threshold',
  _projectPath: '',

  init() { this.render(); },
  destroy() {},

  async render() {
    const el = document.getElementById('view-content');
    if (!el) return;

    const agents = App.state.agents;

    el.innerHTML = `
      <!-- Titlebar -->
      <div class="titlebar">
        <div class="titlebar-left">
          <span class="titlebar-title">New Session</span>
          <span class="titlebar-badge">desktop v0.1</span>
        </div>
        <div class="titlebar-right">
          <button class="titlebar-btn" onclick="Router.navigate('/history')">?K History</button>
        </div>
      </div>

      <!-- Content -->
      <div style="flex: 1; overflow-y: auto; padding: 32px 40px;">
        <div style="max-width: 640px; margin: 0 auto;">
          <div class="text-display" style="margin-bottom: 8px;">What do you want to build?</div>
          <div style="color: var(--mute); font-size: 13px; margin-bottom: 32px;">Describe your requirement. Agents will collaborate, debate, and execute.</div>

          <!-- Project Picker -->
          <div class="picker-card">
            <div class="picker-label">[+] Project Directory</div>
            <div class="picker-row">
              <input id="project-path" class="picker-input" placeholder="/path/to/your/project" value="${this._projectPath}" />
              <button class="picker-btn" id="btn-browse">Browse</button>
            </div>
            <div id="project-bound" class="project-bound" style="display: ${this._projectPath ? 'flex' : 'none'}">
              <span style="color:var(--accent)">?</span>
              <span class="path" id="bound-path">${this._projectPath}</span>
              <span class="type" id="bound-type"></span>
              <span class="clear" id="btn-clear-path">×</span>
            </div>
          </div>

          <!-- Requirement -->
          <div class="req-card">
            <div class="picker-label">[x] Requirement</div>
            <textarea id="requirement" class="req-textarea" placeholder="Describe what you want to build..."></textarea>
            <div class="req-footer">
              <span class="req-hint">Tip: be specific about tech stack, constraints, and acceptance criteria</span>
            </div>
          </div>

          <!-- Agent Team -->
          <div class="agents-card">
            <div class="picker-label">[x] Agent Team</div>
            <div class="agent-grid" id="agent-grid">
              ${agents.map(a => `
                <div class="agent-chip ${this._selectedAgents.includes(a.role_key) ? 'selected' : ''}" data-role="${a.role_key}">
                  <span class="dot" style="background:${a.color_hex || App.getAgentColor(a.role_key)}"></span>
                  ${App.escapeHtml(a.name)}
                </div>
              `).join('')}
            </div>
          </div>

          <!-- Decision Mode -->
          <div class="agents-card">
            <div class="picker-label">[x] Decision Mode</div>
            <div class="mode-grid" id="mode-grid">
              <div class="mode-card ${this._decisionMode === 'threshold' ? 'selected' : ''}" data-mode="threshold">
                <div class="name">threshold</div>
                <div class="desc">Auto-advance at 85%+ confidence</div>
              </div>
              <div class="mode-card ${this._decisionMode === 'weighted_vote' ? 'selected' : ''}" data-mode="weighted_vote">
                <div class="name">weighted_vote</div>
                <div class="desc">Weighted voting after discussion</div>
              </div>
              <div class="mode-card ${this._decisionMode === 'debate' ? 'selected' : ''}" data-mode="debate">
                <div class="name">debate</div>
                <div class="desc">Structured debate for critical items</div>
              </div>
            </div>
          </div>

          <button class="start-btn" id="btn-start">? Start Collaboration</button>
          <div id="error-msg" style="color: var(--danger); font-size: 12px; margin-top: 8px; display: none;"></div>

          <!-- Recent Sessions -->
          <div class="recent-card">
            <div class="picker-label">Recent Sessions</div>
            <div id="recent-list"></div>
          </div>
        </div>
      </div>
    `;

    this._bindEvents();
    this._loadRecent();
  },

  _bindEvents() {
    document.getElementById('btn-browse')?.addEventListener('click', async () => {
      const q = window.quorum;
      if (q?.isDesktop && q?.selectFolder) {
        const folder = await q.selectFolder();
        if (folder) this._setProject(folder);
      } else {
        const path = document.getElementById('project-path')?.value?.trim();
        if (path) this._setProject(path);
      }
    });

    document.getElementById('btn-clear-path')?.addEventListener('click', () => {
      this._projectPath = '';
      document.getElementById('project-path').value = '';
      document.getElementById('project-bound').style.display = 'none';
    });

    document.getElementById('agent-grid')?.addEventListener('click', (e) => {
      const chip = e.target.closest('.agent-chip');
      if (!chip) return;
      const role = chip.dataset.role;
      const idx = this._selectedAgents.indexOf(role);
      if (idx === -1) this._selectedAgents.push(role);
      else this._selectedAgents.splice(idx, 1);
      chip.classList.toggle('selected');
    });

    document.getElementById('mode-grid')?.addEventListener('click', (e) => {
      const card = e.target.closest('.mode-card');
      if (!card) return;
      this._decisionMode = card.dataset.mode;
      document.querySelectorAll('.mode-card').forEach(c => c.classList.remove('selected'));
      card.classList.add('selected');
    });

    document.getElementById('btn-start')?.addEventListener('click', () => this._startSession());
  },

  _setProject(path) {
    this._projectPath = path;
    document.getElementById('project-path').value = path;
    document.getElementById('project-bound').style.display = 'flex';
    document.getElementById('bound-path').textContent = path;
    API.project.open(path).catch(() => {});
  },

  async _startSession() {
    const req = document.getElementById('requirement')?.value?.trim();
    const errEl = document.getElementById('error-msg');
    if (!req) { if (errEl) { errEl.textContent = I18n.t('home.error.empty'); errEl.style.display = 'block'; } return; }
    if (this._selectedAgents.length === 0) { if (errEl) { errEl.textContent = I18n.t('home.error.agents'); errEl.style.display = 'block'; } return; }

    const btn = document.getElementById('btn-start');
    if (btn) { btn.disabled = true; btn.textContent = I18n.t('home.starting'); }
    if (errEl) errEl.style.display = 'none';

    try {
      const resp = await API.sessions.create({
        requirement: req, agent_roles: this._selectedAgents,
        scenario: 'software_dev', decision_mode: this._decisionMode,
        workspace_path: this._projectPath || undefined,
      });
      await API.sessions.start(resp.session_uuid);
      Router.navigate(`/session/${resp.session_uuid}`);
    } catch (e) {
      if (errEl) { errEl.textContent = e.message; errEl.style.display = 'block'; }
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = '? Start Collaboration'; }
    }
  },

  async _loadRecent() {
    const el = document.getElementById('recent-list');
    if (!el) return;
    try {
      const sessions = await API.sessions.list(0, 5);
      if (!sessions.length) { el.innerHTML = '<div style="color:var(--ash);font-size:12px;padding:8px 0;">No sessions yet.</div>'; return; }
      el.innerHTML = sessions.map(s => {
        const conf = s.confidence_score ? Math.round(s.confidence_score) + '%' : '';
        const statusColor = s.status === 'completed' ? 'var(--success)' : s.status === 'running' ? 'var(--accent)' : 'var(--warning)';
        return `<div class="recent-item" data-uuid="${s.session_uuid}">
          <span class="status" style="background:${statusColor}"></span>
          <span class="title">${App.escapeHtml(s.title)}</span>
          <span class="time">${App.timeAgo(s.created_at)}${conf ? ' · ' + conf : ''}</span>
        </div>`;
      }).join('');
      el.querySelectorAll('.recent-item').forEach(row => {
        row.addEventListener('click', () => Router.navigate(`/session/${row.dataset.uuid}`));
      });
    } catch { el.innerHTML = '<div style="color:var(--danger);font-size:12px;">Failed to load</div>'; }
  },
};


