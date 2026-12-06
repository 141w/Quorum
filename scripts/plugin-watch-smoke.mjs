#!/usr/bin/env node
/**
 * plugin-watch-smoke：SSE 撤回推送 → plugins-index.json 实时更新。
 * 本地 HTTP 镜像 + Ed25519 签名索引，仅测试用 insecure 逃生口。
 */
import { spawn } from 'node:child_process';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { createServer } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const cli = join(root, 'dist', 'main.js');
const { canonicalIndexPayload } = await import(join(root, 'dist', 'plugin-index.js'));
let failures = 0;
const check = (name, cond, extra) => { if (cond) console.log('  ok  ' + name); else { failures++; console.log('  FAIL ' + name + (extra ? ' → ' + JSON.stringify(extra) : '')); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const freePort = () => new Promise((resolve) => { const s = createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); }); });

const work = mkdtempSync(join(tmpdir(), 'quorum-watch-'));
const home = join(work, 'home');
mkdirSync(home, { recursive: true });
const { privateKey, publicKey } = generateKeyPairSync('ed25519');
const keyPath = join(work, 'index-key.pem');
writeFileSync(keyPath, publicKey.export({ format: 'pem', type: 'spki' }));
const port = await freePort();
const base = 'http://127.0.0.1:' + port;
const makeIndex = (revoked) => {
  const index = { schemaVersion: 1, plugins: [], revoked, revocationFeed: base + '/feed' };
  index.signature = { algorithm: 'ed25519', keyId: 'watch-key', value: sign(null, Buffer.from(canonicalIndexPayload(index)), privateKey).toString('base64') };
  return index;
};
const initial = makeIndex([]);
const updated = makeIndex([{ id: 'demo-watch', version: '0.1.0', reason: 'live revocation' }]);
let feedRes = null;
let feedCount = 0;
const server = createServer((req, res) => {
  if (req.url === '/index.json') { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(initial)); return; }
  if (req.url === '/feed') {
    feedCount++;
    // 第一次连接立即断开，验证 watch 的指数退避重连。
    if (feedCount === 1) { res.writeHead(204); res.end(); return; }
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
    res.write('event: index\ndata: ' + JSON.stringify(updated) + '\n\n');
    feedRes = res;
    return;
  }
  res.writeHead(404); res.end();
});
await new Promise((r) => server.listen(port, '127.0.0.1', r));
const env = { ...process.env, QUORUM_PLUGIN_INDEX_INSECURE: '1', HOME: home, AGENT_HUB_HOME: home };
const keyAdd = spawn(process.execPath, [cli, 'plugin', 'key', 'add', 'watch-key', '--public-key', keyPath, '--home', home], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
let keyOut = ''; keyAdd.stdout.on('data', (c) => { keyOut += c; }); keyAdd.stderr.on('data', (c) => { keyOut += c; });
await new Promise((r) => keyAdd.on('exit', r));
check('信任库写入 watch-key', keyOut.includes('watch-key'), keyOut);
const child = spawn(process.execPath, [cli, 'plugin', 'watch', base + '/index.json', '--home', home], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
let out = ''; child.stdout.on('data', (c) => { out += c; }); child.stderr.on('data', (c) => { out += c; });
let cached = null;
for (let i = 0; i < 80; i++) {
  const path = join(home, 'plugins-index.json');
  if (existsSync(path)) {
    try { cached = JSON.parse(readFileSync(path, 'utf8')); if (cached.index?.revoked?.length) break; } catch {}
  }
  await sleep(100);
}
check('撤回快照实时落盘', Boolean(cached && cached.index.revoked.some((r) => r.id === 'demo-watch')), cached);
check('缓存标记验签', cached?.verified === true, cached);
child.kill('SIGTERM');
await new Promise((r) => child.on('exit', r));
feedRes?.end();
server.close();
rmSync(work, { recursive: true, force: true });
if (failures > 0) { console.log('plugin-watch-smoke: ' + failures + ' 项失败'); process.exit(1); }
console.log('plugin-watch-smoke: 全部通过');
