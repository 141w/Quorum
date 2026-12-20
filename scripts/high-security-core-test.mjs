#!/usr/bin/env node
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { Store } from '../dist/store.js';
import { CONNECTOR_SKEW_S, signConnectorBody, verifyConnectorRequest } from '../dist/connectors.js';
import { bindReplyRef, enqueueExistingReplies, getReplyRef } from '../dist/connector-outbound.js';
import { wakeDisablesTools } from '../dist/prompt.js';
import { addIndexKey, keyUsable } from '../dist/index-keys.js';
import { requiredToolCap, scopeTaskGraph, taskInThreadScope, toolByName } from '../dist/mcp-tools.js';
import { downloadPluginTarball, resolvePinnedTarget, validateTarball } from '../dist/plugin-index.js';
import { addPlugin, loadTrustedPlugins, pluginRoot, removePlugin, trustPlugin } from '../dist/plugins.js';
import { deleteRating, submitRating, updateRating } from '../dist/plugin-ratings.js';

let passed = 0;
const check = async (name, fn) => { await fn(); passed++; console.log('  PASS ' + name); };
const work = mkdtempSync(join(tmpdir(), 'quorum-high-security-'));
const store = new Store(':memory:');

function octal(value, length) {
  return value.toString(8).padStart(length - 1, '0') + '\0';
}

function tarGzip(entries) {
  const chunks = [];
  for (const entry of entries) {
    const body = entry.body ? Buffer.from(entry.body) : Buffer.alloc(0);
    const header = Buffer.alloc(512);
    header.write(entry.name, 0, 100, 'utf8');
    header.write(octal(entry.mode ?? 0o644, 8), 100, 8, 'ascii');
    header.write(octal(0, 8), 108, 8, 'ascii');
    header.write(octal(0, 8), 116, 8, 'ascii');
    header.write(octal(body.length, 12), 124, 12, 'ascii');
    header.write(octal(Math.floor(Date.now() / 1000), 12), 136, 12, 'ascii');
    header.fill(0x20, 148, 156);
    header[156] = (entry.type ?? '0').charCodeAt(0);
    header.write(entry.linkname ?? '', 157, 100, 'utf8');
    header.write('ustar\0', 257, 6, 'ascii');
    header.write('00', 263, 2, 'ascii');
    const sum = header.reduce((acc, byte) => acc + byte, 0);
    header.write(sum.toString(8).padStart(6, '0') + '\0 ', 148, 8, 'ascii');
    chunks.push(header, body, Buffer.alloc((512 - (body.length % 512)) % 512));
  }
  chunks.push(Buffer.alloc(1024));
  return gzipSync(Buffer.concat(chunks));
}

function writePlugin(dir, patch = {}) {
  mkdirSync(dir, { recursive: true });
  const manifest = {
    schemaVersion: 1, id: 'demo', runtime: 'demo', displayName: 'Demo', version: '1.0.0',
    capabilities: ['status'], entry: { runtime: 'binary', command: './adapter' },
    permissions: { process: [], network: false }, ...patch,
  };
  writeFileSync(join(dir, 'plugin.json'), JSON.stringify(manifest, null, 2) + '\n');
  if (!existsSync(join(dir, 'adapter'))) writeFileSync(join(dir, 'adapter'), 'adapter');
  return manifest;
}

try {
  await check('H06 replay retention covers future-dated signature window', () => {
    const ts = Math.floor(Date.now() / 1000) + CONNECTOR_SKEW_S;
    const raw = '{"action":"ask"}';
    const headers = signConnectorBody('secret', raw, ts * 1000);
    const entries = new Map();
    const guard = { has: (key, now) => entries.has(key) && entries.get(key) > now, add: (key, exp) => entries.set(key, exp) };
    const firstAt = ts * 1000 - CONNECTOR_SKEW_S * 1000 + 1000;
    assert.equal(verifyConnectorRequest({ id: 'c', secret: 'secret' }, headers, raw, firstAt, guard).ok, true);
    assert.equal(verifyConnectorRequest({ id: 'c', secret: 'secret' }, headers, raw, ts * 1000 + 1000, guard).status, 409);
  });

  await check('H07 reply_ref is immutable and historical answers are not replayed', () => {
    const message = (id, createdAt) => ({ id, threadId: 'thr', from: 'a', to: ['b'], type: 'answer', text: id, context: null, hop: 1, status: 'answered', createdAt });
    store.insertMessage(message('old', '2026-01-01T00:00:00.000Z'));
    const since = '2026-01-02T00:00:00.000Z';
    assert.equal(bindReplyRef(store, 'thr', 'c1', 'ref-1', since), true);
    assert.equal(enqueueExistingReplies(store, [{ id: 'c1', secret: 's', replyUrl: 'http://127.0.0.1' }], 'thr'), 0);
    store.insertMessage(message('new', since));
    assert.equal(enqueueExistingReplies(store, [{ id: 'c1', secret: 's', replyUrl: 'http://127.0.0.1' }], 'thr'), 1);
    assert.equal(bindReplyRef(store, 'thr', 'c1', 'ref-2', since), false);
    assert.equal(getReplyRef(store, 'thr').replyRef, 'ref-1');
    assert.throws(() => bindReplyRef(store, 'thr', 'c2', 'ref-3', since), /另一个连接器/);
  });

  await check('H27 Pi -t/--tools comma-only values disable tools', () => {
    assert.equal(wakeDisablesTools({ wake: { args: ['-t', ' , '] } }), true);
    assert.equal(wakeDisablesTools({ wake: { args: ['--tools', ''] } }), true);
    assert.equal(wakeDisablesTools({ wake: { args: ['-t', 'read,grep'] } }), false);
  });

  await check('H35 malformed expiresAt fails closed', () => {
    assert.equal(keyUsable({ keyId: 'k', publicKey: 'x', fingerprint: 'x', addedAt: '', expiresAt: 'not-a-date' }), false);
    const publicKey = generateKeyPairSync('ed25519').publicKey.export({ format: 'pem', type: 'spki' }).toString();
    assert.throws(() => addIndexKey(work, 'bad-date', publicKey, { expiresAt: 'not-a-date' }), /expiresAt/);
  });

  await check('H37 pending_request respond requires submit', () => {
    const tool = toolByName('pending_request');
    assert.equal(requiredToolCap(tool, { action: 'read' }), 'read');
    assert.equal(requiredToolCap(tool, { action: 'respond' }), 'submit');
  });

  await check('H41 tar traversal and link members are rejected', async () => {
    const previous = process.env.QUORUM_PLUGIN_INDEX_INSECURE;
    process.env.QUORUM_PLUGIN_INDEX_INSECURE = '1';
    let served = Buffer.alloc(0);
    const server = createServer((req, res) => {
      if (req.url === '/redirect') { res.writeHead(302, { Location: '/evil.tgz' }); res.end(); return; }
      if (req.url === '/redirect-private') { res.writeHead(302, { Location: 'http://10.0.0.1/evil.tgz' }); res.end(); return; }
      if (req.url === '/evil.tgz') { res.writeHead(200, { 'Content-Type': 'application/gzip' }); res.end(served); return; }
      res.writeHead(404); res.end();
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = server.address().port;
    try {
      for (const entries of [
        [{ name: '../quorum-high-security-escape-' + process.pid, body: 'escape' }],
        [{ name: 'package/link', type: 'l', linkname: '/etc/passwd' }],
      ]) {
        const archive = tarGzip(entries);
        served = archive;
        await assert.rejects(downloadPluginTarball(
          { id: 'evil', version: '1.0.0', runtime: 'evil' },
          { tarball: 'http://127.0.0.1:' + port + '/redirect', sha256: createHash('sha256').update(archive).digest('hex') },
        ), /tar|越界|链接/);
      }
      await assert.rejects(downloadPluginTarball(
        { id: 'evil', version: '1.0.0', runtime: 'evil' },
        { tarball: 'http://127.0.0.1:' + port + '/redirect-private', sha256: createHash('sha256').update(served).digest('hex') },
      ), /不是公网|https/);
      await assert.rejects(resolvePinnedTarget('https://127.0.0.1/'), /不是公网/);
      const archivePath = join(work, 'limited.tgz');
      const extractDir = join(work, 'limited-extract');
      mkdirSync(extractDir, { recursive: true });
      writeFileSync(archivePath, tarGzip([{ name: 'a', body: 'a' }, { name: 'b', body: 'b' }]));
      assert.throws(() => validateTarball(archivePath, extractDir, { maxMembers: 1 }), /成员数/);
      assert.throws(() => validateTarball(archivePath, extractDir, { maxExtractBytes: 128 }), /length|size|large|超/i);
    } finally {
      await new Promise((resolve) => server.close(resolve));
      if (previous === undefined) delete process.env.QUORUM_PLUGIN_INDEX_INSECURE;
      else process.env.QUORUM_PLUGIN_INDEX_INSECURE = previous;
    }
  });

  await check('H42/H45 invalid forced plugin cannot replace a valid install', () => {
    const home = join(work, 'plugins-home');
    const source = join(work, 'plugin-src');
    writePlugin(source);
    addPlugin(home, source);
    const target = join(pluginRoot(home), 'demo');
    const before = readFileSync(join(target, 'plugin.json'), 'utf8');
    writePlugin(source, { version: '2.0.0', entry: { runtime: 'binary', command: '../../hub.json' } });
    assert.throws(() => addPlugin(home, source, { force: true }), /entry/);
    assert.equal(readFileSync(join(target, 'plugin.json'), 'utf8'), before);
    writePlugin(source, { version: '2.0.0' });
    addPlugin(home, source, { force: true });
    assert.equal(JSON.parse(readFileSync(join(target, 'plugin.json'), 'utf8')).version, '2.0.0');
    const outside = join(work, 'outside-adapter');
    writeFileSync(outside, 'outside');
    rmSync(join(source, 'adapter'));
    symlinkSync(outside, join(source, 'adapter'));
    assert.throws(() => addPlugin(home, source, { force: true }), /entry/);
    assert.equal(JSON.parse(readFileSync(join(target, 'plugin.json'), 'utf8')).version, '2.0.0');
  });

  await check('H43 installId and lock-supplied removal paths are confined', () => {
    const home = join(work, 'plugins-home');
    assert.throws(() => trustPlugin(home, 'demo', { installId: '../outside' }), /installId/);
    const outside = join(work, 'keep-me');
    writeFileSync(outside, 'keep');
    writeFileSync(join(home, 'plugins-lock.json'), JSON.stringify({ version: 1, plugins: [{ id: 'demo', installId: '../keep-me', version: '1.0.0', manifestSha256: '', entrySha256: '', permissions: {} }] }));
    assert.throws(() => removePlugin(home, 'demo'), /installId/);
    assert.equal(readFileSync(outside, 'utf8'), 'keep');
  });

  await check('H44 only verified index caches can revoke trusted plugins', () => {
    const home = join(work, 'plugins-home');
    rmSync(join(home, 'plugins-lock.json'), { force: true });
    trustPlugin(home, 'demo');
    writeFileSync(join(home, 'plugins-index.json'), JSON.stringify({ verified: false, index: { revoked: [{ id: 'demo' }] } }));
    assert.equal(loadTrustedPlugins(home).length, 1);
    writeFileSync(join(home, 'plugins-index.json'), JSON.stringify({ verified: true, index: { revoked: [{ id: 'demo' }] } }));
    assert.equal(loadTrustedPlugins(home).length, 0);
  });

  await check('disabled trusted plugins are skipped', () => {
    const home = join(work, 'plugins-home');
    rmSync(join(home, 'plugins-index.json'), { force: true });
    trustPlugin(home, 'demo');
    const lockPath = join(home, 'plugins-lock.json');
    const lock = JSON.parse(readFileSync(lockPath, 'utf8'));
    lock.plugins[0].disabled = true;
    writeFileSync(lockPath, JSON.stringify(lock));
    assert.equal(loadTrustedPlugins(home).length, 0);
    lock.plugins[0].disabled = false;
    writeFileSync(lockPath, JSON.stringify(lock));
    assert.equal(loadTrustedPlugins(home).length, 1);
  });

  await check('H46 rating update and delete enforce owner', () => {
    const home = join(work, 'ratings-home');
    const rating = submitRating(home, { pluginId: 'demo', rating: 5, agentId: 'alice' });
    assert.throws(() => updateRating(home, rating.ratingId, 'bob', { rating: 1 }), /无权/);
    assert.throws(() => deleteRating(home, rating.ratingId, 'bob'), /无权/);
    assert.equal(updateRating(home, rating.ratingId, 'alice', { rating: 4 }).rating, 4);
    assert.equal(deleteRating(home, rating.ratingId, 'alice').deleted, true);
  });

  await check('H54 task scope includes bound thread and descendants only', () => {
    const now = new Date().toISOString();
    const delegation = (id, childThreadId, parentThreadId) => ({ id, threadId: id, childThreadId, parentThreadId, fromAgent: 'a', toAgent: 'b', role: 'general', isolation: 'shared', status: 'completed', clientRequestId: null, sessionId: null, outputJson: null, outputError: null, worktreePath: null, pendingQuestionJson: null, createdAt: now, updatedAt: now });
    store.insertDelegation(delegation('task_parent', 'thr_parent', null));
    store.insertDelegation(delegation('task_child', 'thr_child', 'thr_parent'));
    store.insertDelegation(delegation('task_other', 'thr_other', 'thr_else'));
    assert.equal(taskInThreadScope(store, 'task_parent', 'thr_parent'), true);
    assert.equal(taskInThreadScope(store, 'task_child', 'thr_parent'), true);
    assert.equal(taskInThreadScope(store, 'task_other', 'thr_parent'), false);
    const graph = scopeTaskGraph(store, { tasks: [{ taskId: 'task_parent' }, { taskId: 'task_child' }, { taskId: 'task_other' }], edges: [] }, 'thr_parent');
    assert.deepEqual(graph.tasks.map((task) => task.taskId), ['task_parent', 'task_child']);
  });
} finally {
  store.db.close();
  rmSync(work, { recursive: true, force: true });
}

console.log('high-security-core-test: ' + passed + ' 项全部通过');
