export const data = () => window.__ombData;
export const shell = () => window.shell;

export async function loadAgents() {
  const api = data();
  if (typeof api?.loadAgents !== 'function') return window.shell ? null : [];
  return api.loadAgents();
}

export async function loadGroup() {
  const api = data();
  if (typeof api?.loadMessages !== 'function') return window.shell ? null : [];
  return api.loadMessages();
}

export async function loadThread(id) {
  const api = data();
  if (typeof api?.loadThreadMessages !== 'function') return window.shell ? null : [];
  return api.loadThreadMessages(id);
}

export async function loadThreads() {
  const api = data();
  if (typeof api?.loadThreads !== 'function') return window.shell ? null : [];
  return api.loadThreads();
}

export async function sendGroup(text) {
  try { return await data()?.send(text); } catch { return false; }
}

export async function replyThread(id, text) {
  try {
    const s = shell();
    if (!s?.replyThread) return false;
    await s.replyThread(id, text);
    return true;
  } catch { return false; }
}

export async function attachAgentSession(input) {
  try { return await data()?.attachAgentSession?.(input) ?? {mode: 'detail', reason: 'shell 不支持会话接力'}; }
  catch (err) { return {mode: 'detail', reason: String(err?.message || err)}; }
}

export async function syncThreadTurn(threadId) {
  try { return await data()?.syncThreadTurn?.(threadId) ?? {ok: false, inserted: 0}; }
  catch { return {ok: false, inserted: 0}; }
}

export async function openNative(agent) {
  try { return await data()?.openAgentNative(agent); } catch (err) { return {mode:'detail', reason:String(err?.message || err)}; }
}

export async function closeNative() {
  try { await data()?.closeNative(); } catch { /* ignore */ }
}

export function subscribe(cb) {
  try { return data()?.subscribe(cb) || (() => {}); } catch { return () => {}; }
}

export function brandSrc(runtime) {
  // 剥掉常见后缀：dsh-desktop 要落到 dsh 的图标，否则会显示成 Quorum 默认 logo。
  const raw = String(runtime || 'generic');
  const key = raw
    .replace(/-(consult|main|web|cli|agent|desktop)$/, '')
    .replace(/^dsh-desktop$/, 'dsh');
  const pluginIcons = (typeof window !== 'undefined' && window.__quorumPluginIcons) || {};
  const plugin = pluginIcons[key];
  if (plugin) {
    const dark = typeof document !== 'undefined' && document.documentElement.dataset.skin === 'midnight';
    const icon = (dark && plugin.iconDarkDataUrl) || plugin.iconDataUrl;
    if (icon) return icon;
  }
  const map = {
    claude: 'assets/claude.png',
    deepseek: 'assets/deepseek.png',
    dsh: 'assets/deepseek.png',
    opencode: 'assets/opencode.png',
    pi: 'assets/pi.png',
    chatgpt: 'assets/chatgpt.png',
    codex: 'assets/chatgpt.png',
    qwen: 'assets/deepseek.png',
    qoder: 'assets/qoder-app.png',
    quorum: 'assets/quorum-logo-256.png',
  };
  return map[key] || 'assets/quorum-logo-256.png';
}

export function stateLabel(state) {
  return ({ busy: '忙碌', waiting: '等待你', done: '完成', failed: '失败', idle: '空闲' })[state] || '空闲';
}

export function relTime(seconds) {
  if (seconds == null) return '';
  if (seconds < 60) return seconds + ' 秒前';
  if (seconds < 3600) return Math.floor(seconds / 60) + ' 分钟前';
  if (seconds < 86400) return Math.floor(seconds / 3600) + ' 小时前';
  return Math.floor(seconds / 86400) + ' 天前';
}
