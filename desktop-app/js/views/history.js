/* ============================================================
   Quorum Desktop — History View
   List of all sessions with status and confidence
   ============================================================ */

window.ViewHistory = {
  init() { this.render(); },
  destroy() {},

  async render() {
    const el = document.getElementById('view-content');
    if (!el) return;

    el.innerHTML = `
      <div class="titlebar">
        <div class="titlebar-left">
          <span class="titlebar-title">Session History</span>
        </div>
        <div class="titlebar-right"></div>
      </div>
      <div style="flex: 1; overflow-y: auto; padding: 32px 40px;">
        <div style="max-width: 960px; margin: 0 auto;">
          <div id="history-list"></div>
        </div>
      </div>
    `;

    try {
      const sessions = await API.sessions.list(0, 50);
      const list = document.getElementById('history-list');

      if (!sessions.length) {
        list.innerHTML = '<div style="color: var(--ash); font-size: 13px;">No sessions found.</div>';
        return;
      }

      list.innerHTML = `
        <div style="display: flex; padding: 8px 0; border-bottom: 1px solid var(--hairline-strong); font-size: 11px; color: var(--ash); text-transform: uppercase; letter-spacing: 0.5px;">
          <span style="width: 80px;">UUID</span>
          <span style="flex: 1;">Title</span>
          <span style="width: 80px;">Status</span>
          <span style="width: 60px; text-align: right;">Conf</span>
          <span style="width: 100px; text-align: right;">Created</span>
        </div>
        ${sessions.map(s => `
          <div class="list-row" data-uuid="${s.session_uuid}" style="font-size: 12px;">
            <span style="width: 80px; color: var(--ash);">${s.session_uuid.slice(0, 8)}</span>
            <span style="flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${App.escapeHtml(s.title)}</span>
            <span style="width: 80px; display: flex; align-items: center; gap: 6px;">
              <span class="status-dot status-${s.status}"></span>
              ${s.status}
            </span>
            <span style="width: 60px; text-align: right; color: ${App.getConfidenceColor(s.confidence_score || 0)};">${s.confidence_score ? Math.round(s.confidence_score) + '%' : '—'}</span>
            <span style="width: 100px; text-align: right; color: var(--ash);">${App.timeAgo(s.created_at)}</span>
          </div>
        `).join('')}
      `;

      list.querySelectorAll('.list-row').forEach(row => {
        row.addEventListener('click', () => Router.navigate(`/session/${row.dataset.uuid}`));
      });
    } catch (e) {
      document.getElementById('history-list').innerHTML = `<div style="color: var(--danger);">Failed to load: ${App.escapeHtml(e.message)}</div>`;
    }
  },
};

