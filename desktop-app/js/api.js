/* ============================================================
   Quorum Desktop — API Communication Layer
   REST + WebSocket client for Quorum backend
   ============================================================ */

const API_BASE = (() => {
  const q = window.quorum;
  if (q?.apiBase) return q.apiBase;
  return window.location.origin;
})();

const WS_BASE = API_BASE.replace(/^http/, 'ws');

function getApiKey() {
  return localStorage.getItem('quorum_api_key') || '';
}

function headers() {
  const h = { 'Content-Type': 'application/json' };
  const key = getApiKey();
  if (key) h['X-API-Key'] = key;
  return h;
}

/* ── REST API ── */
const API = {
  async get(path) {
    const res = await fetch(`${API_BASE}${path}`, { headers: headers() });
    if (!res.ok) throw new Error(`GET ${path}: ${res.status}`);
    return res.json();
  },

  async post(path, body) {
    const res = await fetch(`${API_BASE}${path}`, {
      method: 'POST',
      headers: headers(),
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({ detail: res.statusText }));
      throw new Error(err.detail || `POST ${path}: ${res.status}`);
    }
    return res.json();
  },

  async patch(path, body) {
    const res = await fetch(`${API_BASE}${path}`, {
      method: 'PATCH',
      headers: headers(),
      body: JSON.stringify(body),
    });
    if (!res.ok) throw new Error(`PATCH ${path}: ${res.status}`);
    return res.json();
  },

  async del(path) {
    const res = await fetch(`${API_BASE}${path}`, {
      method: 'DELETE',
      headers: headers(),
    });
    if (!res.ok && res.status !== 204) throw new Error(`DELETE ${path}: ${res.status}`);
    return res.status === 204 ? null : res.json();
  },

  /* ── Convenience Methods ── */
  sessions: {
    list: (skip = 0, limit = 20) => API.get(`/api/sessions?skip=${skip}&limit=${limit}`),
    get: (uuid) => API.get(`/api/sessions/${uuid}`),
    create: (data) => API.post('/api/sessions', data),
    start: (uuid) => API.post(`/api/sessions/${uuid}/start`),
    pause: (uuid) => API.patch(`/api/sessions/${uuid}/status`, { status: 'paused' }),
    resume: (uuid) => API.post(`/api/sessions/${uuid}/resume`),
    advance: (uuid) => API.post(`/api/sessions/${uuid}/advance`),
    chat: (uuid, content, target) => API.post(`/api/sessions/${uuid}/chat`, { content, target_agent: target }),
    intervene: (uuid, content, target) => API.post(`/api/sessions/${uuid}/intervene`, { content, target_agent: target }),
    delete: (uuid) => API.del(`/api/sessions/${uuid}`),
  },

  agents: {
    list: () => API.get('/api/agents'),
    get: (key) => API.get(`/api/agents/${key}`),
    create: (data) => API.post('/api/agents', data),
    update: (key, data) => API.patch(`/api/agents/${key}`, data),
  },

  tokens: {
    stats: (uuid) => API.get(`/api/tokens${uuid ? `?session_uuid=${uuid}` : ''}`),
  },

  project: {
    open: (path) => API.post('/api/project/open', { path }),
    browse: (path) => API.get(`/api/project/browse?path=${encodeURIComponent(path || '')}`),
    file: (path) => API.get(`/api/project/file?path=${encodeURIComponent(path)}`),
    tree: () => API.get('/api/project/tree'),
  },

  health: {
    check: () => API.get('/health'),
    models: () => API.get('/health/models'),
  },
};

/* ── WebSocket Client ── */
class WsClient {
  constructor() {
    this.ws = null;
    this.reconnectAttempts = 0;
    this.maxAttempts = 5;
    this.reconnectTimer = null;
    this.intentionalClose = false;
    this.sessionUuid = null;
    this.onEvent = null;
  }

  connect(sessionUuid, onEvent) {
    this.sessionUuid = sessionUuid;
    this.onEvent = onEvent;
    this.intentionalClose = false;
    this.reconnectAttempts = 0;
    this._connect();
  }

  _connect() {
    const key = getApiKey();
    let url = `${WS_BASE}/ws/${this.sessionUuid}`;
    if (key) url += `?api_key=${encodeURIComponent(key)}`;

    this.ws = new WebSocket(url);

    this.ws.onopen = () => {
      this.reconnectAttempts = 0;
    };

    this.ws.onmessage = (event) => {
      try {
        const data = JSON.parse(event.data);
        if (this.onEvent) this.onEvent(data);
      } catch (e) {
        console.error('WS parse error:', e);
      }
    };

    this.ws.onclose = () => {
      if (this.intentionalClose) return;
      this._reconnect();
    };

    this.ws.onerror = () => {
      // onclose will fire after this
    };
  }

  _reconnect() {
    if (this.reconnectAttempts >= this.maxAttempts) {
      // Long retry every 30s
      this.reconnectTimer = setTimeout(() => {
        this.reconnectAttempts = 0;
        this._connect();
      }, 30000);
      return;
    }
    const delay = Math.min(1000 * Math.pow(2, this.reconnectAttempts), 16000);
    this.reconnectAttempts++;
    this.reconnectTimer = setTimeout(() => this._connect(), delay);
  }

  close() {
    this.intentionalClose = true;
    clearTimeout(this.reconnectTimer);
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
  }
}

// Export globally
window.API = API;
window.WsClient = WsClient;