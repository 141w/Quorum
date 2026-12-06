#!/usr/bin/env node
/**
 * plugin-index-smoke：远程索引 + 安装 + engines 兼容门禁。
 * 使用本机 HTTP 镜像，QUORUM_PLUGIN_INDEX_INSECURE=1 仅测试用。
 */
import { spawn, spawnSync } from 'node:child_process';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const cli = join(root, 'dist', 'main.js');
const { canonicalIndexPayload, resolveInstallPlan } = await import(join(root, 'dist', 'plugin-index.js'));
let failures = 0;
function check(name, cond, extra) {
  if (cond) console.log('  ok  ' + name);
  else { failures++; console.log('  FAIL ' + name + (extra !== undefined ? ' → ' + JSON.stringify(extra) : '')); }
}
function run(args, env) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [cli, ...args], { cwd: root, env: { ...process.env, ...env } });
    let out = '';
    child.stdout.on('data', (c) => { out += c; });
    child.stderr.on('data', (c) => { out += c; });
    const timer = setTimeout(() => { child.kill('SIGKILL'); }, 30000);
    child.on('exit', (code) => { clearTimeout(timer); resolve({ code, out }); });
  });
}
function freePort() { return new Promise((resolve) => { const s = createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); }); }); }

const work = mkdtempSync(join(tmpdir(), 'quorum-index-'));
const home = join(work, 'home');
const src = join(work, 'src');
mkdirSync(join(src, 'package'), { recursive: true });
mkdirSync(home, { recursive: true });
const plugin = {
  schemaVersion: 1, id: 'demo-index', runtime: 'demo-index', displayName: 'Demo Index',
  version: '0.1.0', capabilities: ['status'],
  probe: { kind: 'json', path: '~/.demo-index/session.json', fields: { state: '$.status' } },
  engines: { quorum: '>=0.2.0' },
  permissions: { fs: ['~/.demo-index'], process: [], network: false },
};
writeFileSync(join(src, 'package', 'plugin.json'), JSON.stringify(plugin, null, 2) + '\n');
const tarball = join(work, 'demo.tgz');
const tar = spawnSync('/usr/bin/tar', ['-czf', tarball, '-C', src, 'package']);
if (tar.status !== 0) { console.error('tar failed'); process.exit(1); }
const sha = createHash('sha256').update(readFileSync(tarball)).digest('hex');
const depSrc = join(work, 'dep-src');
mkdirSync(join(depSrc, 'package'), { recursive: true });
writeFileSync(join(depSrc, 'package', 'plugin.json'), JSON.stringify({ ...plugin, id: 'demo-dep', runtime: 'demo-dep', displayName: 'Demo Dep' }, null, 2) + '\n');
const depTarball = join(work, 'dep.tgz');
const depTar = spawnSync('/usr/bin/tar', ['-czf', depTarball, '-C', depSrc, 'package']);
if (depTar.status !== 0) { console.error('dep tar failed'); process.exit(1); }
const depSha = createHash('sha256').update(readFileSync(depTarball)).digest('hex');
const port = await freePort();
const base = 'http://127.0.0.1:' + port;
const targets = {
  'darwin-arm64': { tarball: base + '/demo.tgz', sha256: sha },
  'darwin-x64': { tarball: base + '/demo.tgz', sha256: sha },
  'linux-x64': { tarball: base + '/demo.tgz', sha256: sha },
};
const index = {
  schemaVersion: 1,
  plugins: [
    { id: 'demo-dep', version: '0.1.0', runtime: 'demo-dep', displayName: 'Demo Dep', targets: { 'darwin-arm64': { tarball: base + '/dep.tgz', sha256: depSha }, 'darwin-x64': { tarball: base + '/dep.tgz', sha256: depSha }, 'linux-x64': { tarball: base + '/dep.tgz', sha256: depSha } } },
    { id: 'demo-index', version: '0.1.0', runtime: 'demo-index', displayName: 'Demo Index', targets, dependencies: [{ id: 'demo-dep', version: '>=0.1.0' }], engines: { quorum: '>=0.2.0' } },
    { id: 'demo-old', version: '0.1.0', runtime: 'demo-old', targets, engines: { quorum: '>=9.0.0' } },
    { id: 'demo-revoked', version: '0.1.0', runtime: 'demo-revoked', targets },
  ],
  revoked: [{ id: 'demo-revoked', version: '0.1.0', reason: 'test revocation' }],
};
const { privateKey, publicKey } = generateKeyPairSync('ed25519');
const publicKeyPath = join(work, 'index-key.pem');
writeFileSync(publicKeyPath, publicKey.export({ format: 'pem', type: 'spki' }));
index.signature = { algorithm: 'ed25519', keyId: 'test-key', value: sign(null, Buffer.from(canonicalIndexPayload(index)), privateKey).toString('base64') };
let pushedAudit = null;
const server = createServer((req, res) => {
  if (req.url === '/v1/plugins/audit' && req.method === 'POST') {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => { try { pushedAudit = JSON.parse(raw); } catch { pushedAudit = null; } res.writeHead(200, { 'Content-Type': 'application/json' }); res.end('{"ok":true}'); });
    return;
  }
  if (req.url === '/index.json') { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(index)); return; }
  if (req.url === '/demo.tgz') { res.writeHead(200, { 'Content-Type': 'application/gzip' }); res.end(readFileSync(tarball)); return; }
  if (req.url === '/dep.tgz') { res.writeHead(200, { 'Content-Type': 'application/gzip' }); res.end(readFileSync(depTarball)); return; }
  res.writeHead(404); res.end();
});
await new Promise((r) => server.listen(port, '127.0.0.1', r));
const env = { QUORUM_PLUGIN_INDEX_INSECURE: '1', AGENT_HUB_HOME: home };
try {
  const unsigned = await run(['plugin', 'index', base + '/index.json', '--home', home], env);
  check('签名索引缺公钥被拒绝', unsigned.code !== 0 && (unsigned.out.includes('需要 --public-key') || unsigned.out.includes('不在信任库')), unsigned.out);
  const keyAdd = await run(['plugin', 'key', 'add', 'test-key', '--public-key', publicKeyPath, '--home', home], env);
  check('多公钥信任库添加', keyAdd.code === 0 && keyAdd.out.includes('test-key'), keyAdd.out);
  const idx = await run(['plugin', 'index', base + '/index.json', '--home', home], env);
  check('plugin index 用信任库验签', idx.code === 0 && idx.out.includes('签名已验证') && idx.out.includes('demo-index'), idx.out);
  check('索引缓存写入', readFileSync(join(home, 'plugins-index.json'), 'utf8').includes('demo-index'));
  const list = await run(['plugin', 'list', '--home', home], env);
  check('安装前未信任', list.out.includes('untrusted') || list.out.includes('还没有安装插件'), list.out);
  const install = await run(['plugin', 'install', 'demo-index', '--home', home], env);
  check('plugin install 安装 probe 插件', install.code === 0 && install.out.includes('已安装并信任'), install.out);
  check('插件文件已落盘', readFileSync(join(home, 'plugins', 'demo-index', 'plugin.json'), 'utf8').includes('demo-index'));
  check('依赖先安装', install.out.includes('安装计划: demo-dep@0.1.0 -> demo-index@0.1.0') && readFileSync(join(home, 'plugins', 'demo-dep', 'plugin.json'), 'utf8').includes('demo-dep'), install.out);
  const doctor = await run(['plugin', 'doctor', '--home', home], env);
  check('doctor 通过', doctor.code === 0, doctor.out);
  const conflictIndex = {
    schemaVersion: 1,
    plugins: [
      { id: 'dep', version: '1.0.0', runtime: 'dep', tarball: base + '/demo.tgz', sha256: sha },
      { id: 'dep', version: '2.0.0', runtime: 'dep', tarball: base + '/demo.tgz', sha256: sha },
      { id: 'left', version: '1.0.0', runtime: 'left', tarball: base + '/demo.tgz', sha256: sha, dependencies: [{ id: 'dep', version: '>=1.0.0 <2.0.0' }] },
      { id: 'right', version: '1.0.0', runtime: 'right', tarball: base + '/demo.tgz', sha256: sha, dependencies: [{ id: 'dep', version: '>=2.0.0' }] },
      { id: 'conflict-root', version: '1.0.0', runtime: 'conflict-root', tarball: base + '/demo.tgz', sha256: sha, dependencies: [{ id: 'left' }, { id: 'right' }] },
    ],
  };
  let conflict = '';
  try { resolveInstallPlan(conflictIndex, 'conflict-root', undefined, '0.2.0'); } catch (err) { conflict = err instanceof Error ? err.message : String(err); }
  check('依赖约束冲突被拒绝', conflict.includes('依赖冲突') && conflict.includes('left') && conflict.includes('right'), conflict);
  const multiPlan = resolveInstallPlan(conflictIndex, 'conflict-root', undefined, '0.2.0', undefined, { multiVersion: true });
  check('多版本共存计划保留两个版本', multiPlan.some((p) => p.entry.id === 'dep' && p.entry.version === '1.0.0') && multiPlan.some((p) => p.entry.id === 'dep' && p.entry.version === '2.0.0'), multiPlan.map((p) => p.entry.id + '@' + p.entry.version));

  const rotate = await run(['plugin', 'key', 'rotate', 'test-key', 'rotated-key', '--public-key', publicKeyPath, '--home', home], env);
  check('密钥轮换成功', rotate.code === 0 && rotate.out.includes('rotated-key'), rotate.out);
  const audit = await run(['plugin', 'key', 'audit', '--home', home], env);
  check('密钥审计日志包含轮换', audit.code === 0 && audit.out.includes('rotate') && audit.out.includes('rotated-key'), audit.out);
  const push = await run(['plugin', 'audit', 'push', base, '--token', 'test-token', '--home', home], env);
  check('审计日志远程推送', push.code === 0 && pushedAudit && pushedAudit.events.some((e) => e.event === 'rotate'), { push: push.out, pushedAudit });
  const expired = await run(['plugin', 'key', 'add', 'expired-key', '--public-key', publicKeyPath, '--expires', '2000-01-01T00:00:00Z', '--home', home], env);
  check('过期密钥可写入但标记到期', expired.code === 0 && expired.out.includes('到期'), expired.out);
  const keyList = await run(['plugin', 'key', 'list', '--home', home], env);
  check('密钥列表标记过期', keyList.out.includes('expired-key') && keyList.out.includes('blocked'), keyList.out);
  const revoke = await run(['plugin', 'key', 'revoke', 'rotated-key', '--reason', 'test rotation', '--home', home], env);
  check('密钥吊销成功', revoke.code === 0 && revoke.out.includes('rotated-key'), revoke.out);
  const bad = await run(['plugin', 'install', 'demo-old', '--home', home], env);
  check('engines 不兼容被拒绝', bad.code !== 0 && bad.out.includes('不兼容'), bad.out);
  const revoked = await run(['plugin', 'install', 'demo-revoked', '--home', home], env);
  check('撤回插件被拒绝', revoked.code !== 0 && revoked.out.includes('已撤回'), revoked.out);
  const home2 = join(work, 'home2');
  mkdirSync(home2, { recursive: true });
  const badHash = await run(['plugin', 'install', 'demo-index', '--home', home2], { ...env, AGENT_HUB_HOME: home2 });
  // 没有索引缓存时应提示先 index；不依赖网络
  check('无缓存时拒绝安装', badHash.code !== 0 && badHash.out.includes('索引缓存'), badHash.out);
} finally {
  server.close();
  rmSync(work, { recursive: true, force: true });
}
if (failures > 0) { console.log('plugin-index-smoke: ' + failures + ' 项失败'); process.exit(1); }
console.log('plugin-index-smoke: 全部通过');
