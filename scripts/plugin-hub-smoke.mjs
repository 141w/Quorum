#!/usr/bin/env node
/**
 * plugin-hub-smoke：Hub 侧插件元数据冒烟。
 * 覆盖 /v1/plugins 输出、detect 候选合并、wake 模板注入、篡改拒载。
 */
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { generateKeyPairSync } from 'node:crypto';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'dist');
let failures = 0;
function check(name, cond, extra) {
  if (cond) console.log('  ok  ' + name);
  else { failures++; console.log('  FAIL ' + name + (extra !== undefined ? ' → ' + JSON.stringify(extra) : '')); }
}
const sha = (p) => createHash('sha256').update(readFileSync(p)).digest('hex');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function freePort() {
  return new Promise((resolve, reject) => {
    const s = createServer();
    s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
    s.on('error', reject);
  });
}

if (!existsSync(join(dist, 'plugins.js'))) {
  console.log('[plugin-hub-smoke] 缺少 dist/plugins.js，先 npm run build；跳过');
  process.exit(0);
}
const { activatePlugin, addPlugin, loadTrustedPlugins, pluginWakeFor } = await import(join(dist, 'plugins.js'));
const { signAuditBatch, withAuditIds } = await import(join(dist, 'audit.js'));
const { verifyRevocations } = await import(join(dist, 'revocations.js'));
const { verifyMerkleProof } = await import(join(dist, 'audit-merkle.js'));
const { scanHostsBase, scanHostsAsync, probeAgentCommandAsync } = await import(join(dist, 'host-discovery.js'));

const home = mkdtempSync(join(tmpdir(), 'quorum-hub-'));
const slowCli = join(home, 'slow-cli');
writeFileSync(slowCli, '#!/bin/sh\nsleep 0.4\nprintf "slow-v1\\n"\n', { mode: 0o755 });
chmodSync(slowCli, 0o755);
let probeSettled = false;
const pendingProbe = probeAgentCommandAsync(slowCli).then((result) => { probeSettled = true; return result; });
await new Promise((resolve) => setImmediate(resolve));
const settledBeforeTick = probeSettled;
const slowProbe = await pendingProbe;
check('异步 CLI 探测不阻塞事件循环', !settledBeforeTick && slowProbe.installed && slowProbe.version === 'slow-v1', { settledBeforeTick, slowProbe });
const dir = join(home, 'plugins', 'demo-hub');
mkdirSync(dir, { recursive: true });
const manifest = {
  schemaVersion: 1, id: 'demo-hub', runtime: 'demo-hub', displayName: 'Demo Hub',
  version: '0.1.0', capabilities: ['status', 'native', 'ui'],
  entry: { runtime: 'binary', command: './adapter' },
  ui: { aliases: ['demohub'], color: '#abcdef', mark: 'H' },
  native: { terminal: { command: 'demo-hub' } },
  detect: { cli: 'demo-hub-cli-does-not-exist' },
  wake: { command: 'demo-hub', args: ['--headless'], stdinPrompt: true, parse: 'raw' },
  permissions: { fs: ['~/.demo-hub'], process: ['list'], network: false },
};
writeFileSync(join(dir, 'plugin.json'), JSON.stringify(manifest, null, 2) + '\n');
writeFileSync(join(dir, 'adapter'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
chmodSync(join(dir, 'adapter'), 0o755);
const lock = {
  version: 1,
  plugins: [{
    id: 'demo-hub', version: '0.1.0',
    manifestSha256: sha(join(dir, 'plugin.json')),
    entrySha256: sha(join(dir, 'adapter')),
    permissions: manifest.permissions,
    order: 0,
  }],
};
writeFileSync(join(home, 'plugins-lock.json'), JSON.stringify(lock, null, 2) + '\n', { mode: 0o600 });
chmodSync(join(home, 'plugins-lock.json'), 0o600);

const plugins = loadTrustedPlugins(home);
check('Hub 读取已信任插件', plugins.length === 1 && plugins[0].manifest.id === 'demo-hub', plugins.map((p) => p.manifest.id));
check('detect 字段可见', plugins[0]?.manifest.detect?.cli === 'demo-hub-cli-does-not-exist');
check('wake 模板可见', plugins[0]?.manifest.wake?.command === 'demo-hub');

const wake = pluginWakeFor(home, 'demo-hub');
check('wake 模板可用于注册', wake && wake.command === 'demo-hub' && wake.args[0] === '--headless' && wake.stdinPrompt === true, wake);
check('未知 runtime 无 wake', pluginWakeFor(home, 'nope') === undefined);

const [scan, concurrentScan] = await Promise.all([
  scanHostsAsync('warp', home),
  scanHostsAsync('warp', home),
]);
const candidate = (scan.candidates || []).find((c) => c.id === 'demo-hub');
check('detect 进入候选列表', Boolean(candidate), scan.candidates.map((c) => c.id));
check('未安装候选带 runtime', candidate && candidate.runtime === 'demo-hub' && candidate.installed === false, candidate);
check('并发异步扫描复用进行中的探测', scan.agents === concurrentScan.agents && scan.candidates === concurrentScan.candidates);
const syncScan = scanHostsBase(home);
check('同步包装复用异步缓存', JSON.stringify(syncScan) === JSON.stringify({ ...scan, defaultTerminal: undefined }));

// ---- HTTP 端到端 ----
const revocationKeypair = generateKeyPairSync('ed25519');
const revocationPrivatePath = join(home, 'revocation-private.pem');
writeFileSync(revocationPrivatePath, revocationKeypair.privateKey.export({ format: 'pem', type: 'pkcs8' }), { mode: 0o600 });
const port = await freePort();
const serve = spawn(process.execPath, [join(root, 'dist', 'main.js'), 'serve', '--port', String(port)], {
  cwd: root, env: { ...process.env, AGENT_HUB_HOME: home, QUORUM_REVOCATION_PRIVATE_KEY: revocationPrivatePath }, stdio: ['ignore', 'pipe', 'pipe'],
});
serve.stderr.on('data', () => {});
try {
  const base = 'http://127.0.0.1:' + port;
  for (let i = 0; i < 60; i++) {
    try { if ((await fetch(base + '/v1/health')).ok) break; } catch { /* retry */ }
    await sleep(250);
  }
  const hubJson = JSON.parse(readFileSync(join(home, 'hub.json'), 'utf8'));
  const token = hubJson.agents.find((a) => a.id === 'human').token;
  const headers = { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token };

  const res = await fetch(base + '/v1/plugins', { headers });
  const body = await res.json();
  check('GET /v1/plugins 返回 200', res.status === 200, res.status);
  check('/v1/plugins 含已信任插件', Array.isArray(body.plugins) && body.plugins.some((p) => p.id === 'demo-hub'), body);
  const entry = (body.plugins || []).find((p) => p.id === 'demo-hub');
  check('/v1/plugins 含 detect/wake/ui', entry && entry.detect?.cli === 'demo-hub-cli-does-not-exist' && entry.wake?.command === 'demo-hub' && entry.ui?.color === '#abcdef', entry);

  const hostsRes = await fetch(base + '/v1/hosts', { headers });
  const hosts = await hostsRes.json();
  check('/v1/hosts 合并 detect 候选', (hosts.candidates || []).some((c) => c.id === 'demo-hub' && c.runtime === 'demo-hub'), hosts.candidates);

  const auditPost = await fetch(base + '/v1/plugins/audit', {
    method: 'POST', headers,
    body: JSON.stringify({ events: [{ event: 'add', keyId: 'remote-key', fingerprint: 'abc' }] }),
  });
  check('POST /v1/plugins/audit 接收', auditPost.status === 200, auditPost.status);
  const keypair = generateKeyPairSync('ed25519');
  const auditEvents = withAuditIds([{ at: new Date().toISOString(), event: 'add', keyId: 'signed-key', fingerprint: 'def' }]);
  const auditSig = signAuditBatch(auditEvents, keypair.privateKey.export({ format: 'pem', type: 'pkcs8' }).toString());
  const auditKeyDer = keypair.publicKey.export({ format: 'der', type: 'spki' }).toString('base64');
  const signedPost = await fetch(base + '/v1/plugins/audit', {
    method: 'POST',
    headers: { ...headers, 'X-Quorum-Audit-Key': auditKeyDer },
    body: JSON.stringify({ events: auditEvents, signature: auditSig }),
  });
  check('签名审计接收', signedPost.status === 200, signedPost.status);
  const dupPost = await fetch(base + '/v1/plugins/audit', {
    method: 'POST', headers: { ...headers, 'X-Quorum-Audit-Key': auditKeyDer },
    body: JSON.stringify({ events: auditEvents, signature: auditSig }),
  });
  const dupBody = await dupPost.json();
  check('审计去重', dupPost.status === 200 && dupBody.received === 0 && dupBody.duplicates === 1, dupBody);
  const auditGet = await fetch(base + '/v1/plugins/audit', { headers });
  const auditBody = await auditGet.json();
  check('GET /v1/plugins/audit 聚合', auditGet.status === 200 && auditBody.events.some((e) => e.event?.keyId === 'remote-key'), auditBody);
  const chain = await (await fetch(base + '/v1/plugins/audit/verify', { headers })).json();
  check('审计 Merkle 链校验', chain.ok === true && chain.events >= 2, chain);
  const revocations = await (await fetch(base + '/v1/plugins/revocations', { headers })).json();
  const revPublic = revocationKeypair.publicKey.export({ format: 'pem', type: 'spki' }).toString();
  check('吊销列表远程签名', Boolean(revocations.signature) && verifyRevocations(revocations, revocations.signature, revPublic), revocations);
  const auditRows = await (await fetch(base + '/v1/plugins/audit', { headers })).json();
  const sample = auditRows.events.find((row) => row.batchId && row.id);
  const proof = await (await fetch(base + '/v1/plugins/audit/proof?batchId=' + encodeURIComponent(sample.batchId) + '&eventId=' + encodeURIComponent(sample.id), { headers })).json();
  check('Merkle 证明独立导出', proof.ok === true && verifyMerkleProof(proof.leaf, proof.root, proof.proof), proof);
  const exported = await (await fetch(base + '/v1/plugins/audit/export', { headers })).json();
  check('审计全量导出', Array.isArray(exported.events) && exported.events.length >= 1, exported);
  const imported = await (await fetch(base + '/v1/plugins/audit/import', {
    method: 'POST', headers,
    body: JSON.stringify({ source: 'peer-hub', rows: exported.events }),
  })).json();
  check('跨 Hub 导入去重', imported.ok === true && imported.received === 0, imported);
  const peerEvent = withAuditIds([{ at: new Date().toISOString(), event: 'add', keyId: 'peer-only' }])[0];
  const peerImport = await (await fetch(base + '/v1/plugins/audit/import', {
    method: 'POST', headers,
    body: JSON.stringify({ source: 'peer-hub', rows: [{ id: peerEvent.id, batchId: 'peer-batch', batchRoot: 'peer-root', chainHash: 'peer-chain', origin: 'peer-hub', event: peerEvent }] }),
  })).json();
  check('跨 Hub 新事件导入', peerImport.ok === true && peerImport.received === 1, peerImport);
  const peerProof = await (await fetch(base + '/v1/plugins/audit/proof?batchId=peer-batch&eventId=' + encodeURIComponent(peerEvent.id), { headers })).json();
  check('跨 Hub 证明保留来源链', peerProof.ok === true && peerProof.source?.hub === 'peer-hub' && peerProof.source?.chainHash === 'peer-chain', peerProof);
  const conflictImport = await (await fetch(base + '/v1/plugins/audit/import', {
    method: 'POST', headers,
    body: JSON.stringify({ source: 'peer-hub', rows: [{ id: peerEvent.id, batchId: 'peer-batch-2', event: { ...peerEvent, keyId: 'different' } }] }),
  })).json();
  check('跨 Hub 内容冲突被识别', conflictImport.ok === true && conflictImport.conflicts === 1, conflictImport);


  const ratingPost = await fetch(base + '/v1/plugins/ratings', {
    method: 'POST', headers,
    body: JSON.stringify({ pluginId: 'demo-hub', rating: 5, comment: 'great' }),
  });
  const ratingBody = await ratingPost.json();
  check('评分提交进入审核', ratingPost.status === 201 && ratingBody.rating?.status === 'pending', ratingBody);
  const beforeReview = await (await fetch(base + '/v1/plugins/ratings?pluginId=demo-hub', { headers })).json();
  check('未审核评分不计入聚合', beforeReview.count === 0, beforeReview);
  const reviewPost = await fetch(base + '/v1/plugins/ratings/review', {
    method: 'POST', headers,
    body: JSON.stringify({ ratingId: ratingBody.rating.ratingId, decision: 'approved' }),
  });
  check('评分审核通过', reviewPost.status === 200, reviewPost.status);
  const afterReview = await (await fetch(base + '/v1/plugins/ratings?pluginId=demo-hub', { headers })).json();
  check('审核后计入聚合', afterReview.count === 1 && afterReview.average === 5, afterReview);
  const editRating = await fetch(base + '/v1/plugins/ratings/' + encodeURIComponent(ratingBody.rating.ratingId), {
    method: 'PATCH', headers,
    body: JSON.stringify({ rating: 4, comment: 'edited' }),
  });
  const editBody = await editRating.json();
  check('评分编辑回到待审核', editRating.status === 200 && editBody.rating?.status === 'pending' && editBody.rating?.rating === 4, editBody);
  const afterEdit = await (await fetch(base + '/v1/plugins/ratings?pluginId=demo-hub', { headers })).json();
  check('编辑后旧评分不计入', afterEdit.count === 0, afterEdit);
  await fetch(base + '/v1/plugins/ratings/review', { method: 'POST', headers, body: JSON.stringify({ ratingId: ratingBody.rating.ratingId, decision: 'approved' }) });
  const delRating = await fetch(base + '/v1/plugins/ratings/' + encodeURIComponent(ratingBody.rating.ratingId), { method: 'DELETE', headers });
  check('评分删除成功', delRating.status === 200, delRating.status);
  const afterDelete = await (await fetch(base + '/v1/plugins/ratings?pluginId=demo-hub', { headers })).json();
  check('删除后不计入聚合', afterDelete.count === 0, afterDelete);

  const addRes = await fetch(base + '/v1/agents', {
    method: 'POST', headers,
    body: JSON.stringify({ id: 'demo-hub-main', runtime: 'demo-hub', display_name: 'Demo Hub' }),
  });
  check('POST /v1/agents 成功', addRes.status === 201, addRes.status);
  const saved = JSON.parse(readFileSync(join(home, 'hub.json'), 'utf8')).agents.find((a) => a.id === 'demo-hub-main');
  check('注册使用插件 wake 模板', saved && saved.wake && saved.wake.command === 'demo-hub' && saved.wake.args[0] === '--headless', saved && saved.wake);
} finally {
  serve.kill('SIGTERM');
  await sleep(500);
  rmSync(home, { recursive: true, force: true });
}

// 篡改后必须消失（重新建一个最小 home，避免已杀进程影响）
const home2 = mkdtempSync(join(tmpdir(), 'quorum-hub2-'));
mkdirSync(join(home2, 'plugins', 'demo-hub'), { recursive: true });
writeFileSync(join(home2, 'plugins', 'demo-hub', 'plugin.json'), JSON.stringify({ ...manifest, version: '0.1.0' }, null, 2) + '\n');
writeFileSync(join(home2, 'plugins', 'demo-hub', 'adapter'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
writeFileSync(join(home2, 'plugins-lock.json'), JSON.stringify(lock, null, 2) + '\n', { mode: 0o600 });
rmSync(join(home2, 'plugins', 'demo-hub', 'adapter'));
check('entry 缺失后拒载', loadTrustedPlugins(home2).length === 0);
rmSync(home2, { recursive: true, force: true });

// plugin add 复制安装 + 自动信任
const addHome = mkdtempSync(join(tmpdir(), 'quorum-add-'));
const added = addPlugin(addHome, join(root, 'examples', 'plugin-demo'));
check('plugin add 安装并信任', added.id === 'demo-agent' && loadTrustedPlugins(addHome).length === 1, added);
rmSync(addHome, { recursive: true, force: true });

// Tier 1 probe-only 插件也能安装并信任（不需要 entry）
const probeHome = mkdtempSync(join(tmpdir(), 'quorum-probe-add-'));
const probeAdded = addPlugin(probeHome, join(root, 'examples', 'plugin-probe'));
check('probe-only 插件可安装并信任', probeAdded.id === 'probe-demo' && probeAdded.entrySha256 === '' && loadTrustedPlugins(probeHome).length === 1, probeAdded);
rmSync(probeHome, { recursive: true, force: true });
// 版本化安装目录（多版本共存布局）
const versionedHome = mkdtempSync(join(tmpdir(), 'quorum-versioned-'));
const versioned = addPlugin(versionedHome, join(root, 'examples', 'plugin-probe'), { installId: 'probe-demo@0.1.0' });
check('versioned installId 落盘', versioned.installId === 'probe-demo@0.1.0' && loadTrustedPlugins(versionedHome).length === 1, versioned);
const version2Dir = join(versionedHome, 'src-v2');
cpSync(join(root, 'examples', 'plugin-probe'), version2Dir, { recursive: true });
const v2Manifest = JSON.parse(readFileSync(join(version2Dir, 'plugin.json'), 'utf8'));
v2Manifest.version = '0.1.1';
writeFileSync(join(version2Dir, 'plugin.json'), JSON.stringify(v2Manifest, null, 2) + '\n');
addPlugin(versionedHome, version2Dir, { installId: 'probe-demo@0.1.1' });
activatePlugin(versionedHome, 'probe-demo@0.1.1');
const activePlugins = loadTrustedPlugins(versionedHome);
check('多版本 active 选择', activePlugins.length === 1 && activePlugins[0].lock.installId === 'probe-demo@0.1.1', activePlugins.map((p) => p.lock.installId));


rmSync(versionedHome, { recursive: true, force: true });


if (failures > 0) { console.log('plugin-hub-smoke: ' + failures + ' 项失败'); process.exit(1); }
console.log('plugin-hub-smoke: 全部通过');
