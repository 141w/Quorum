/* ============================================================
   Quorum Desktop — Token Stats View
   ============================================================ */

window.ViewStats = {
  init() { this.render(); },
  destroy() {},

  async render() {
    const el = document.getElementById('view-content');
    if (!el) return;

    el.innerHTML = `
      <div class="titlebar">
        <div class="titlebar-left">
          <span class="titlebar-title">Token Statistics</span>
        </div>
        <div class="titlebar-right"></div>
      </div>
      <div style="flex: 1; overflow-y: auto; padding: 32px 40px;">
        <div style="max-width: 960px; margin: 0 auto;">
          <div id="stats-table"></div>
        </div>
      </div>
    `;

    try {
      const data = await API.tokens.stats();
      const table = document.getElementById('stats-table');

      if (!data.stats || data.stats.length === 0) {
        table.innerHTML = '<div style="color: var(--ash); font-size: 13px;">No token data yet. Run a session first.</div>';
        return;
      }

      let html = `
        <div style="display: flex; padding: 8px 0; border-bottom: 1px solid var(--hairline-strong); font-size: 11px; color: var(--ash); text-transform: uppercase; letter-spacing: 0.5px;">
          <span style="width: 100px;">Session</span>
          <span style="width: 100px;">Agent</span>
          <span style="width: 60px; text-align: right;">Msgs</span>
          <span style="width: 80px; text-align: right;">Prompt</span>
          <span style="width: 80px; text-align: right;">Compl.</span>
          <span style="flex: 1; text-align: right;">Total</span>
          <span style="width: 120px; text-align: right;">Model</span>
        </div>
      `;

      for (const a of data.stats) {
        const color = App.getAgentColor(a.agent);
        html += `
          <div class="list-row" style="font-size: 12px;">
            <span style="width: 100px; color: var(--ash); overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${(a.session_uuid || '').slice(0, 8)}</span>
            <span style="width: 100px; color: ${color}; font-weight: 500;">${a.agent || '?'}</span>
            <span style="width: 60px; text-align: right;">${a.messages || 0}</span>
            <span style="width: 80px; text-align: right;">${(a.prompt_tokens || 0).toLocaleString()}</span>
            <span style="width: 80px; text-align: right;">${(a.completion_tokens || 0).toLocaleString()}</span>
            <span style="flex: 1; text-align: right; font-weight: 500;">${(a.total_tokens || 0).toLocaleString()}</span>
            <span style="width: 120px; text-align: right; color: var(--ash); font-size: 11px;">${a.model_name || ''}</span>
          </div>
        `;
      }

      table.innerHTML = html;
    } catch (e) {
      document.getElementById('stats-table').innerHTML = `<div style="color: var(--danger);">Failed to load: ${App.escapeHtml(e.message)}</div>`;
    }
  },
};

