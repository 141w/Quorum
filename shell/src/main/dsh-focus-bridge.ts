/**
 * DSH Cordis focus bridge：向 DeepSeek Harness desktop profile 写一个轻量插件，
 * 让 Quorum 可以依照 sessionId 精确切换桌面端会话。纯文件生成，不改 app.asar。
 */
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync, unlinkSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
const SAFE_SESSION_RE = /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/;

const PLUGIN_ID = 'dsh-quorum-focus';

function dshHome(): string { return String(process.env.DSH_HOME || '').trim() || join(homedir(), '.dsh'); }
function profileRoot(): string { return join(dshHome(), 'profiles', 'desktop'); }
function focusDir(): string { return join(dshHome(), 'quorum-focus'); }
function pluginDir(): string { return join(profileRoot(), 'node_modules', PLUGIN_ID); }
function bridgeTokenPath(): string { return join(focusDir(), 'bridge-token'); }
function ensureBridgeToken(): string {
  const p = bridgeTokenPath();
  try { const cur = readFileSync(p, 'utf8').trim(); if (/^[a-f0-9]{64}$/.test(cur)) { try { chmodSync(p, 0o600); } catch { /* ignore */ } return cur; } } catch { /* 首次 */ }
  const token = randomBytes(32).toString('hex');
  mkdirSync(focusDir(), { recursive: true });
  writeFileSync(p, token + '\n', { encoding: 'utf8', mode: 0o600 });
  return token;
}

function writeFile(path: string, content: string, mode = 0o644): boolean {
  mkdirSync(dirname(path), { recursive: true });
  try { if (readFileSync(path, 'utf8') === content) { try { chmodSync(path, mode); } catch { /* ignore */ } return false; } } catch { /* 新文件 */ }
  writeFileSync(path, content, { encoding: 'utf8', mode });
  try { chmodSync(path, mode); } catch { /* ignore */ }
  return true;
}

/** 幂等安装/更新 bridge 插件文件；不自动重启 DSH，profile 热加载失败时由用户重启。 */
export function ensureDshFocusBridge(): { ok: boolean; pluginDir: string; reason?: string; installedNow?: boolean } {
  const dir = pluginDir();
  const installedBefore = existsSync(join(dir, 'client.js'));
  try {
    mkdirSync(dir, { recursive: true });
    const token = ensureBridgeToken();
    let changed = false;
    changed = writeFile(join(dir, 'package.json'), JSON.stringify({
      name: PLUGIN_ID, version: '0.1.0', private: true, type: 'module',
      main: 'host.js', exports: {'.': './host.js', './client': './client.js', './cordis.patch.yml': './cordis.patch.yml', './package.json': './package.json'},
      dsh: { bundle: { patch: './cordis.patch.yml' }, client: { platform: 'web', immediately: true, inject: ['uiWorkspace', 'sessions'] } },
    }, null, 2) + '\n') || changed;
    changed = writeFile(join(dir, 'cordis.patch.yml'), "- insert:\n    - id: dsh-quorum-focus\n      name: 'dsh-quorum-focus'\n") || changed;
    changed = writeFile(join(dir, 'host.js'), [
      "import { watchFile, unwatchFile, readFileSync } from 'node:fs';",
      "import { randomBytes } from 'node:crypto';",
      "export const name = 'dsh-quorum-focus';",
      "export const inject = ['webServer', 'sessions'];",
      "export function apply(ctx) {",
      "  const file = " + JSON.stringify(join(focusDir(), 'focus.json')) + ";",
      "  const sessions = new Set();",
      "  let last = 0; const queue = [];",
      "  ctx.effect(() => ctx.webServer.register({ kind: 'prefix', path: '/quorum-focus', auth: 'anonymous', handler: async (req, res) => {",
      "    const u = new URL(req.url || '/', 'http://localhost');",
      "    if (u.pathname.endsWith('/bootstrap') && req.method === 'POST') {",
      "      const site = String(req.headers?.['sec-fetch-site'] || '');",
      "      if (site && site !== 'same-origin') { res.writeHead(403); res.end('{}'); return; }",
      "      const sid = randomBytes(32).toString('hex'); sessions.add(sid);",
      "      res.writeHead(200, {'content-type':'application/json','set-cookie':'quorum_focus=' + sid + '; HttpOnly; SameSite=Strict; Path=/quorum-focus'});",
      "      res.end('{}'); return;",
      "    }",
      "    const cookieParts = String(req.headers?.cookie || '').split(';').map((x) => x.trim());",
      "    const cm = cookieParts.find((x) => x.startsWith('quorum_focus='));",
      "    const sid = cm ? cm.slice('quorum_focus='.length) : '';",
      "    if (!sid || !sessions.has(sid)) { res.writeHead(403); res.end('{}'); return; }",
      "    if (u.pathname.endsWith('/next')) { const after = Number(u.searchParams.get('after') || 0) || 0; res.writeHead(200, {'content-type':'application/json'}); res.end(JSON.stringify(queue.filter(x => x.seq > after).slice(-20))); return; }",
      "    if (u.pathname.endsWith('/ack')) { const id = u.searchParams.get('requestId'); const i = queue.findIndex(x => x.requestId === id); if (i >= 0) queue.splice(i, 1); res.writeHead(200); res.end('{}'); return; }",
      "    res.writeHead(404); res.end('{}');",
      "  }}), 'quorum-focus: route');",
      "  const read = () => { try { const o = JSON.parse(readFileSync(file, 'utf8')); if (o && o.version === 1 && Number(o.seq) > last && typeof o.sessionId === 'string') { last = Number(o.seq); const age = Date.now() - Date.parse(o.createdAt || 0); if (age <= 60000) { queue.push(o); if (queue.length > 128) queue.shift(); } } } catch {} };",
      "  read();",
      "  ctx.effect(() => { watchFile(file, { interval: 500 }, read); return () => { unwatchFile(file, read); }; }, 'quorum-focus: watcher');",
      "}",
].join('\n') + '\n') || changed;
    changed = writeFile(join(dir, 'client.js'), [
      "window.__dshLoadedIds = window.__dshLoadedIds || new Set();",
      "if (!window.__dshLoadedIds.has('dsh-quorum-focus')) {",
      "  window.__dshLoadedIds.add('dsh-quorum-focus');",
      "  window.__ModuleLoader__.load({ id: 'dsh-quorum-focus', factory: (require) => {",
      "    const module = { exports: {} }; const exports = module.exports;",
      "    exports.isPlugin = true;",
      "    exports.inject = ['uiWorkspace', 'sessions'];",
      "    exports.apply = (ctx) => { let last = 0; let busy = false; const misses = new Map(); const f = async (url, opts) => { let r = await fetch(url, { ...(opts || {}), credentials: 'same-origin', cache: 'no-store' }); if (r.status === 403) { try { await fetch('/quorum-focus/bootstrap', { method: 'POST', credentials: 'same-origin' }); } catch {} r = await fetch(url, { ...(opts || {}), credentials: 'same-origin', cache: 'no-store' }); } return r; }; const timer = setInterval(async () => { if (busy) return; busy = true;",
      "      try { const r = await f('/quorum-focus/next?after=' + last); if (!r.ok) return; const items = await r.json();",
      "        for (const item of items) { const ids = (ctx.sessions?.list?.getSnapshot?.().ids) || []; if (!ids.includes(item.sessionId)) { const k = String(item.requestId || ''); const n = (misses.get(k) || 0) + 1; misses.set(k, n); if (n < 10) break; misses.delete(k); last = Math.max(last, item.seq || 0); f('/quorum-focus/ack?requestId=' + encodeURIComponent(item.requestId), { method: 'POST' }).catch(() => {}); continue; }",
      "          try { ctx.uiWorkspace.openSession(item.sessionId); last = Math.max(last, item.seq || 0); f('/quorum-focus/ack?requestId=' + encodeURIComponent(item.requestId), { method: 'POST' }).catch(() => {}); } catch { const k = String(item.requestId || ''); const n = (misses.get(k) || 0) + 1; misses.set(k, n); if (n < 10) break; misses.delete(k); last = Math.max(last, item.seq || 0); f('/quorum-focus/ack?requestId=' + encodeURIComponent(item.requestId), { method: 'POST' }).catch(() => {}); } }",
      "      } catch {} finally { busy = false; } }, 1000); const stop = () => clearInterval(timer); if (typeof ctx.on === 'function') ctx.on('dispose', stop); else if (typeof ctx.effect === 'function') ctx.effect(() => stop); else window.addEventListener('pagehide', stop); };",
      "    return module.exports;",
      "  }});",
      "}"
].join('\n') + '\n', 0o600) || changed;

    const patch = join(profileRoot(), 'cordis.patch.yml');
    if (!existsSync(patch)) writeFileSync(patch, '', 'utf8');
    const text = readFileSync(patch, 'utf8');
    const topLevelSeq = /^\s*-\s/m.test(text) || /^\s*$/.test(text);
    if (topLevelSeq && !text.includes(PLUGIN_ID)) {
      const backup = patch + '.bak.' + Date.now();
      try { copyFileSync(patch, backup); } catch { /* 备份失败不阻塞 */ }
      const block = "\n# --- Quorum session focus bridge ---\n- insert:\n    - id: dsh-quorum-focus\n      name: 'dsh-quorum-focus'\n";
      const nextText = text.replace(/\s*$/, '') + block + '\n';
      const tmpPatch = patch + '.tmp.' + randomUUID();
      writeFileSync(tmpPatch, nextText, 'utf8');
      renameSync(tmpPatch, patch);
      changed = true;
    }
    return { ok: true, pluginDir: dir, installedNow: !installedBefore || changed };
  } catch (err) {
    return { ok: false, pluginDir: dir, reason: String(err instanceof Error ? err.message : err) };
  }
}

/** 原子写一个 focus 请求；sessionId 必须安全，seq 用毫秒时间戳避免手工状态。 */
export function writeDshFocus(input: {sessionId: string; threadId?: string; cwd?: string}): {ok: boolean; reason?: string; installedNow?: boolean} {
  if (!SAFE_SESSION_RE.test(input.sessionId)) return {ok: false, reason: '非法 sessionId'};
  const installed = ensureDshFocusBridge();
  if (!installed.ok) return installed;
  const dir = focusDir();
  const target = join(dir, 'focus.json');
  const tmp = join(dir, 'focus.json.tmp.' + randomUUID());
  let prevSeq = 0;
  try { const old = JSON.parse(readFileSync(target, 'utf8')) as {seq?: unknown}; if (Number.isFinite(Number(old?.seq))) prevSeq = Number(old.seq); } catch { /* 无旧 focus */ }
  const payload = {
    version: 1,
    seq: Math.max(Date.now(), prevSeq + 1),
    requestId: randomUUID(),
    sessionId: input.sessionId,
    threadId: input.threadId || '',
    cwd: input.cwd || '',
    createdAt: new Date().toISOString(),
    source: 'quorum',
  };
  try {
    mkdirSync(dir, { recursive: true });
    writeFile(tmp, JSON.stringify(payload, null, 2) + '\n');
    renameSync(tmp, target);
    return {ok: true, installedNow: installed.installedNow === true};
  } catch (err) {
    try { unlinkSync(tmp); } catch { /* 无临时文件 */ }
    return {ok: false, reason: String(err instanceof Error ? err.message : err)};
  }
}