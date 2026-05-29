/* ============================================================
   Quorum Desktop — Agents View
   Agent list with color dots and details
   ============================================================ */

window.ViewAgents = {
  init() { this.render(); },
  destroy() {},

  async render() {
    const el = document.getElementById('view-content');
    if (!el) return;

    el.innerHTML = `
      <div class="titlebar">
        <div class="titlebar-left">
          <span class="titlebar-title">Agent Team</span>
        </div>
        <div class="titlebar-right"></div>
      </div>
      <div style="flex: 1; overflow-y: auto; padding: 32px 40px;">
        <div style="max-width: 640px; margin: 0 auto;">
          <div id="agents-list"></div>
        </div>
      </div>
    `;

    try {
      const agents = await API.agents.list();
      const list = document.getElementById('agents-list');

      list.innerHTML = agents.map(a => `
        <div style="padding: 16px 0; border-bottom: 1px solid var(--hairline); display: flex; align-items: flex-start; gap: 12px;">
          <div style="width: 28px; height: 28px; border-radius: 50%; background: ${a.color_hex || App.getAgentColor(a.role_key)}; display: flex; align-items: center; justify-content: center; color: white; font-size: 11px; font-weight: 700; flex-shrink: 0;">${a.name?.[0] || '?'}</div>
          <div style="flex: 1; min-width: 0;">
            <div style="font-weight: 600; font-size: 13px; margin-bottom: 2px;">${App.escapeHtml(a.name)} <span style="color: var(--ash); font-size: 11px;">${a.role_key}</span></div>
            <div style="font-size: 12px; color: var(--body); margin-bottom: 2px;">${App.escapeHtml(a.description || '')}</div>
            <div style="font-size: 11px; color: var(--mute);">Authority: ${a.authority_score} · ${a.is_builtin ? I18n.t('agents.builtin') : I18n.t('agents.custom')}</div>
          </div>
        </div>
      `).join('');
    } catch (e) {
      document.getElementById('agents-list').innerHTML = `<div style="color: var(--danger);">Failed to load: ${App.escapeHtml(e.message)}</div>`;
    }
  },
};

