/* ============================================================
   Quorum Desktop — Settings View
   Environment config display + model test + API key
   ============================================================ */

window.ViewSettings = {
  init() { this.render(); },
  destroy() {},

  async render() {
    const el = document.getElementById('view-content');
    if (!el) return;

    el.innerHTML = `
      <div class="titlebar">
        <div class="titlebar-left">
          <span class="titlebar-title">Settings</span>
        </div>
        <div class="titlebar-right"></div>
      </div>
      <div style="flex: 1; overflow-y: auto; padding: 32px 40px;">
        <div style="max-width: 640px; margin: 0 auto;">

          <!-- Model Test -->
          <div class="section-label">[x] Model Test</div>
          <div style="margin-bottom: 48px;">
            <button class="btn-secondary" id="btn-test-models" style="margin-bottom: 16px;">Test LLM Connection</button>
            <div id="model-results"></div>
          </div>

          <!-- API Key -->
          <div class="section-label">[x] API Key</div>
          <div style="margin-bottom: 48px;">
            <div style="display: flex; gap: 8px;">
              <input id="api-key-input" class="text-input" type="password" placeholder="Enter API key for authentication" value="${localStorage.getItem('quorum_api_key') || ''}" />
              <button class="btn-secondary" id="btn-save-key">Save</button>
            </div>
            <div id="key-status" style="font-size: 11px; margin-top: 8px; color: var(--ash);"></div>
          </div>

          <!-- About -->
          <div class="section-label">[x] About</div>
          <div style="padding: 16px 0; border-top: 1px solid var(--hairline); font-size: 12px; color: var(--body); line-height: 1.8;">
            Quorum — multi-agent consensus engine<br>
            Desktop v0.1 · Backend: <span id="backend-status">checking...</span>
          </div>

        </div>
      </div>
    `;

    // Check backend health
    API.health.check()
      .then(() => {
        const el = document.getElementById('backend-status');
        if (el) { el.textContent = I18n.t('settings.backend.connected'); el.style.color = 'var(--success)'; }
      })
      .catch(() => {
        const el = document.getElementById('backend-status');
        if (el) { el.textContent = I18n.t('settings.backend.disconnected'); el.style.color = 'var(--danger)'; }
      });

    // Model test
    document.getElementById('btn-test-models')?.addEventListener('click', async () => {
      const btn = document.getElementById('btn-test-models');
      const results = document.getElementById('model-results');
      btn.disabled = true; btn.textContent = I18n.t('settings.testing');
      results.innerHTML = '';

      try {
        const data = await API.health.models();
        results.innerHTML = (data.models || []).map(m => {
          const status = m.ok ? '?' : '?';
          const color = m.ok ? 'var(--success)' : 'var(--danger)';
          const ms = m.ms ? `${m.ms}ms` : '';
          const err = m.error ? ` — ${App.escapeHtml(m.error.slice(0, 100))}` : '';
          return `
            <div style="display: flex; align-items: center; gap: 8px; padding: 6px 0; border-bottom: 1px solid var(--hairline); font-size: 12px;">
              <span style="color: ${color}; width: 16px;">${status}</span>
              <span style="font-weight: 500; width: 80px;">${m.label}</span>
              <span style="flex: 1;">${m.model || 'not configured'}</span>
              <span style="color: var(--ash);">${ms}</span>
              ${err ? `<span style="color: var(--danger); font-size: 11px;">${err}</span>` : ''}
            </div>
          `;
        }).join('');
      } catch (e) {
        results.innerHTML = `<div style="color: var(--danger); font-size: 12px;">Test failed: ${App.escapeHtml(e.message)}</div>`;
      } finally {
        btn.disabled = false; btn.textContent = I18n.t('settings.test_btn');
      }
    });

    // API key save
    document.getElementById('btn-save-key')?.addEventListener('click', () => {
      const key = document.getElementById('api-key-input')?.value?.trim() || '';
      if (key) localStorage.setItem('quorum_api_key', key);
      else localStorage.removeItem('quorum_api_key');
      const status = document.getElementById('key-status');
      if (status) { status.textContent = I18n.t('settings.api_key.saved'); status.style.color = 'var(--success)'; }
    });
  },
};

