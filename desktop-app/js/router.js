/* ============================================================
   Quorum Desktop — Simple Hash Router
   ============================================================ */

const Router = {
  routes: {},
  currentView: null,
  currentParams: {},

  register(path, handler) { this.routes[path] = handler; },

  navigate(hash) { window.location.hash = hash; },

  _parse() {
    const hash = window.location.hash.slice(1) || '/';
    const parts = hash.split('/').filter(Boolean);
    if (parts.length === 0) return { path: '/', params: {} };
    if (parts[0] === 'session' && parts[1]) return { path: '/session', params: { uuid: parts[1] } };
    return { path: '/' + parts[0], params: {} };
  },

  async _handle() {
    const { path, params } = this._parse();
    this.currentParams = params;

    const handler = this.routes[path];
    if (handler) {
      if (this.currentView && this.currentView.destroy) this.currentView.destroy();
      this.currentView = await handler(params);
      if (this.currentView && this.currentView.init) this.currentView.init();
    } else {
      this.navigate('/');
    }

    // Update sidebar nav
    if (typeof App !== 'undefined') App.updateSidebarNav(path);
  },

  start() {
    window.addEventListener('hashchange', () => this._handle());
    this._handle();
  },
};

window.Router = Router;