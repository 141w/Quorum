/* ============================================================
   Quorum Desktop — Global State & Initialization
   ============================================================ */

const App = {
  state: {
    agents: [],
    currentSession: null,
  },

  async init() {
    // Load agents
    try {
      this.state.agents = await API.agents.list();
    } catch (e) {
      console.warn('Failed to load agents:', e);
    }

    // Lang toggle
    document.getElementById('lang-toggle')?.addEventListener('click', () => {
      I18n.toggle();
      this.updateSidebarI18n();
      // Re-render current view
      if (Router.currentView) {
        if (Router.currentView.destroy) Router.currentView.destroy();
        Router.currentView.init();
      }
    });

    // Sidebar nav clicks
    document.querySelectorAll('.sidebar [data-nav]').forEach(el => {
      el.addEventListener('click', () => Router.navigate(el.getAttribute('data-nav')));
    });

    // Register routes
    Router.register('/', () => window.ViewHome);
    Router.register('/session', (p) => window.ViewSession(p));
    Router.register('/history', () => window.ViewHistory);
    Router.register('/agents', () => window.ViewAgents);
    Router.register('/stats', () => window.ViewStats);
    Router.register('/settings', () => window.ViewSettings);

    // Start router
    Router.start();

    // Load recent sessions in sidebar
    this.loadSidebarRecent();
    this.updateSidebarI18n();
  },

  updateSidebarNav(path) {
$insertCode
    document.querySelectorAll('.sidebar [data-nav]').forEach(el => {
      el.classList.toggle('active', el.getAttribute('data-nav') === path);
    });
  },

  async loadSidebarRecent() {
    const el = document.getElementById('sidebar-recent');
    if (!el) return;
    try {
      const sessions = await API.sessions.list(0, 3);
      el.innerHTML = sessions.map(s => {
        const title = s.title.length > 25 ? s.title.slice(0, 25) + '...' : s.title;
        return `<div class="sidebar-recent" onclick="Router.navigate('/session/${s.session_uuid}')">${this.escapeHtml(title)}</div>`;
      }).join('');
    } catch { /* ignore */ }
  },

  getAgentColor(roleKey) {
    const agent = this.state.agents.find(a => a.role_key === roleKey);
    if (agent?.color_hex) return agent.color_hex;
    const map = {
      architect: '#4F6BFF', security_expert: '#F59E0B', frontend_dev: '#10B981',
      performance_expert: '#8B5CF6', code_reviewer: '#EF4444', summarizer: '#6B7280',
      human: '#06B6D4',
    };
    return map[roleKey] || '#6B7280';
  },

  getAgentName(roleKey) {
    const agent = this.state.agents.find(a => a.role_key === roleKey);
    return agent?.name || roleKey.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
  },

  getMsgTypeClass(type) {
    const map = {
      PROPOSE: 'type-PROPOSE', CHALLENGE: 'type-CHALLENGE', SUPPORT: 'type-SUPPORT',
      QUESTION: 'type-QUESTION', RESPOND: 'type-RESPOND', CONCLUDE: 'type-CONCLUDE',
      HUMAN: 'type-PROPOSE', SYSTEM: '',
    };
    return map[type] || '';
  },

  getConfidenceColor(score) {
    if (score >= 85) return 'var(--success)';
    if (score >= 50) return 'var(--warning)';
    return 'var(--danger)';
  },

  escapeHtml(s) {
    if (!s) return '';
    return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  },

  renderMarkdown(text) {
    if (!text) return '';
    let html = this.escapeHtml(text);
    html = html.replace(/`([^`]+)`/g, '<code>$1</code>');
    html = html.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    html = html.replace(/\n/g, '<br>');
    return html;
  },

  timeAgo(dateStr) {
    if (!dateStr) return '';
    const diff = Date.now() - new Date(dateStr).getTime();
    if (diff < 60000) return 'just now';
    if (diff < 3600000) return Math.floor(diff / 60000) + 'm ago';
    if (diff < 86400000) return Math.floor(diff / 3600000) + 'h ago';
    return Math.floor(diff / 86400000) + 'd ago';
  },
};

window.App = App;
document.addEventListener('DOMContentLoaded', () => App.init());
