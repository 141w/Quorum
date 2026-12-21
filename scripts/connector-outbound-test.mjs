#!/usr/bin/env node
/**
 * 连接器出站回帖验收：起一个本地接收端，验证
 *  1) 入站带 reply_ref 的 ask → 线程答复被签名 POST 回来
 *  2) 接收端能用同一 secret 验签
 *  3) 不带 reply_ref 的线程不外发
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer as createNetServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { signConnectorBody } from '../dist/connectors.js';
import { Store } from '../dist/store.js';
import { MAX_OUTBOUND_ATTEMPTS, bindReplyRef, enqueueMessageReply, flushOutbound } from '../dist/connector-outbound.js';

const ROOT = process.cwd();
const HOME = mkdtempSync(join(tmpdir(), 'quorum-connector-out-'));
const PORT = await freePort();
const BASE = 'http://127.0.0.1:' + PORT;
const SECRET = 'test-connector-secret-0123456789';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function freePort() {
  return new Promise((resolve, reject) => {
    const server = createNetServer();
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      server.close(() => resolve(port));
    });
    server.on('error', reject);
  });
}
let failures = 0;
const check = (n, c, extra = '') => { console.log((c ? '  PASS ' : '  FAIL ') + n + (c || !extra ? '' : ' — ' + String(extra).slice(0, 240))); if (!c) failures++; };

const received = [];
const unexpected = [];
const replyServer = createServer((req, res) => {
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', () => {
    if (req.method !== 'POST' || req.url !== '/reply') {
      unexpected.push({ method: req.method, url: req.url });
      res.writeHead(404);
      res.end();
      return;
    }
    const ts = String(req.headers['x-quorum-timestamp'] ?? '');
    const sig = String(req.headers['x-quorum-signature'] ?? '');
    const expect = 'sha256=' + createHmac('sha256', SECRET).update(ts + '.' + body).digest('hex');
    const ok = sig.length === expect.length && timingSafeEqual(Buffer.from(sig), Buffer.from(expect));
    received.push({ ok, event: req.headers['x-quorum-event'], payload: (() => { try { return JSON.parse(body); } catch { return null; } })() });
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end('{"ok":true}');
  });
});
await new Promise((r) => replyServer.listen(0, '127.0.0.1', r));
const REPLY_PORT = replyServer.address().port;

writeFileSync(join(HOME, 'worker.mjs'), "let s='';for await (const c of process.stdin) s+=c;process.stdout.write('outbound-answer');");
const now = new Date().toISOString();
const mk = (id, runtime, role, wakeMode, wake, token) => ({ id, runtime, displayName: id, cwd: HOME, skills: [], wakeMode, wake, role, dispatchable: role === 'member', token, createdAt: now });
writeFileSync(join(HOME, 'hub.json'), JSON.stringify({
  port: PORT, host: '127.0.0.1',
  agents: [
    mk('human','human','human','manual',{command:'',args:[],stdinPrompt:true,parse:'raw'},'tok-human'),
    mk('bot','generic','member','manual',{command:'',args:[],stdinPrompt:true,parse:'raw'},'tok-bot'),
    mk('w','generic','member','consult',{command:process.execPath,args:[join(HOME,'worker.mjs')],stdinPrompt:true,parse:'raw'},'tok-w'),
  ],
  connectors: [
    { id: 'chat', kind: 'webhook', agentId: 'bot', secret: SECRET, replyUrl: 'http://127.0.0.1:' + REPLY_PORT + '/reply' },
  ],
}, null, 2));

const hub = spawn(process.execPath, [join(ROOT,'dist/main.js'),'serve'], { env: { ...process.env, AGENT_HUB_HOME: HOME }, stdio: ['ignore','pipe','pipe'] });
let logs=''; hub.stdout.on('data',d=>logs+=d); hub.stderr.on('data',d=>logs+=d);

const post = async (id, body) => {
  const raw = JSON.stringify(body);
  const r = await fetch(BASE + '/v1/connectors/' + id + '/events', {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...signConnectorBody(SECRET, raw) }, body: raw,
    signal: AbortSignal.timeout(5000),
  });
  const t = await r.text(); let j = null; try { j = JSON.parse(t); } catch {}
  return { status: r.status, json: j, text: t };
};

try {
  let ready = false;
  for (let i=0;i<100;i++){ if(hub.exitCode !== null || hub.signalCode !== null) break; try{ if((await fetch(BASE+'/v1/health', { signal: AbortSignal.timeout(2000) })).ok){ready=true;break;} }catch{} await sleep(150); }
  if(!ready) throw new Error('hub not ready: ' + logs.slice(-600));

  const r1 = await post('chat', { action: 'ask', to: 'w', question: 'outbound?', reply_ref: 'msg-42' });
  check('入站带 reply_ref 被接受', r1.status === 200 && r1.json?.reply_bound === true, r1.text);

  for (let i=0;i<120 && received.length===0;i++) await sleep(200);
  check('线程答复已回帖到接收端', received.length >= 1, JSON.stringify(received));
  const first = received[0];
  check('回帖签名可被接收方校验', first?.ok === true, JSON.stringify(first));
  check('回帖带 reply_ref 与答复文本', first?.payload?.replyRef === 'msg-42' && String(first?.payload?.text).includes('outbound-answer'), JSON.stringify(first?.payload));
  check('回帖事件头正确', first?.event === 'connector.reply', String(first?.event));
  check('回帖使用预期 POST /reply', unexpected.length === 0, JSON.stringify(unexpected));

  const before = received.length;
  const r2 = await post('chat', { action: 'ask', to: 'w', question: 'silent?' });
  check('带 replyUrl 但未带 reply_ref 时 reply_bound=false', r2.status === 200 && r2.json?.reply_bound === false, r2.text);
  // 生产 flush 间隔为 3000ms；等两个完整窗口，避免把"下一 tick 才发"误判为不外发。
  await sleep(6500);
  check('未绑定线程不外发', received.length === before, String(received.length - before));
} finally {
  const exited = () => hub.exitCode !== null || hub.signalCode !== null;
  const waitExit = (timeoutMs) => {
    if (exited()) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { hub.off('exit', onExit); reject(new Error('Hub 退出超时')); }, timeoutMs);
      const onExit = () => { clearTimeout(timer); resolve(); };
      hub.once('exit', onExit);
    });
  };
  if (!exited()) hub.kill('SIGTERM');
  try { await waitExit(3000); }
  catch { try { hub.kill('SIGKILL'); } catch {} await waitExit(2000); }
  await closeReplyServer();
  rmSync(HOME, { recursive: true, force: true });
}

// replyServer.close() 只等空闲连接；keep-alive 或半开连接会让它无限等待，
// 清理阶段必须给上限并强制断开残留 socket。
async function closeReplyServer(timeoutMs = 2000) {
  const closed = new Promise((resolve) => replyServer.close(() => resolve()));
  replyServer.closeIdleConnections?.();
  let timer;
  const timedOut = new Promise((resolve) => { timer = setTimeout(resolve, timeoutMs); });
  await Promise.race([closed, timedOut]);
  clearTimeout(timer);
  replyServer.closeAllConnections?.();
  await Promise.race([closed, new Promise((resolve) => setTimeout(resolve, 1000))]);
}

const outboundConnectors = [{ id: 'chat', secret: SECRET, replyUrl: 'http://example.invalid/reply' }];
const outboundMessage = (id) => ({ id, threadId: 'outbox-thread', from: 'bot', to: ['human'], type: 'answer', text: 'secret-' + id, context: null, hop: 1, status: 'answered', createdAt: new Date().toISOString() });
const outboxCheck = async (name, fn) => {
  try { await fn(); console.log('  PASS ' + name); }
  catch (err) { console.log('  FAIL ' + name + ' — ' + String(err instanceof Error ? err.message : err).slice(0, 240)); failures++; }
};
const originalFetch = globalThis.fetch;
const outboxStore = new Store(':memory:');
try {
  assert.equal(bindReplyRef(outboxStore, 'outbox-thread', 'chat', 'msg-42'), true);
  await outboxCheck('outbox 同一消息重复入队被幂等去重', async () => {
    assert.equal(enqueueMessageReply(outboxStore, outboundConnectors, outboundMessage('m1')), true);
    assert.equal(enqueueMessageReply(outboxStore, outboundConnectors, outboundMessage('m1')), false);
    assert.equal(outboxStore.db.prepare('SELECT COUNT(*) AS n FROM connector_outbox').get().n, 1);
  });

  const calls = [];
  globalThis.fetch = async (_url, init) => { calls.push(init); await sleep(20); return new Response('{}', { status: 200 }); };
  await outboxCheck('outbox 并发 flush 共享 drain 并发送稳定 Idempotency-Key', async () => {
    const first = flushOutbound(outboxStore, outboundConnectors);
    const second = flushOutbound(outboxStore, outboundConnectors);
    assert.strictEqual(first, second);
    assert.deepEqual(await first, { attempted: 1, delivered: 1, failed: 0 });
    assert.equal(calls.length, 1);
    const rowId = outboxStore.db.prepare('SELECT id FROM connector_outbox').get().id;
    assert.equal(calls[0].headers['Idempotency-Key'], rowId);
  });

  for (let i = 2; i <= 7; i++) assert.equal(enqueueMessageReply(outboxStore, outboundConnectors, outboundMessage('m' + i)), true);
  await outboxCheck('outbox 批量投递有界并发', async () => {
    let active = 0;
    let maxActive = 0;
    globalThis.fetch = async () => {
      active++;
      maxActive = Math.max(maxActive, active);
      await sleep(20);
      active--;
      return new Response('{}', { status: 200 });
    };
    assert.deepEqual(await flushOutbound(outboxStore, outboundConnectors), { attempted: 6, delivered: 6, failed: 0 });
    assert.ok(maxActive > 1 && maxActive <= 4, 'maxActive=' + maxActive);
  });

  assert.equal(enqueueMessageReply(outboxStore, outboundConnectors, outboundMessage('dead')), true);
  globalThis.fetch = async () => { throw new Error('boom'); };
  await outboxCheck('outbox 异常不逃逸且耗尽后死信抹掉载荷', async () => {
    for (let i = 1; i <= MAX_OUTBOUND_ATTEMPTS; i++) {
      assert.deepEqual(await flushOutbound(outboxStore, outboundConnectors), { attempted: 1, delivered: 0, failed: 1 });
    }
    const dead = outboxStore.db.prepare('SELECT * FROM connector_outbox WHERE dead_lettered_at IS NOT NULL').get();
    assert.equal(dead.attempts, MAX_OUTBOUND_ATTEMPTS);
    assert.equal(dead.payload_json, '');
    assert.ok(dead.done_at);
  });

  await outboxCheck('outbox 非 2xx 视为失败并重试，Idempotency-Key 保持稳定', async () => {
    assert.equal(enqueueMessageReply(outboxStore, outboundConnectors, outboundMessage('http500')), true);
    const keys = [];
    globalThis.fetch = async (_url, init) => {
      keys.push(init.headers['Idempotency-Key']);
      return new Response('{"error":"boom"}', { status: keys.length === 1 ? 500 : 200 });
    };
    assert.deepEqual(await flushOutbound(outboxStore, outboundConnectors), { attempted: 1, delivered: 0, failed: 1 });
    const row = outboxStore.db.prepare("SELECT attempts, done_at FROM connector_outbox WHERE payload_json LIKE '%http500%'").get();
    assert.equal(row.attempts, 1);
    assert.equal(row.done_at, null);
    assert.deepEqual(await flushOutbound(outboxStore, outboundConnectors), { attempted: 1, delivered: 1, failed: 0 });
    assert.equal(keys.length, 2);
    assert.ok(keys[0]);
    assert.equal(keys[1], keys[0]);
  });

  await outboxCheck('outbox 终态行按 retention 清理', async () => {
    outboxStore.db.prepare('UPDATE connector_outbox SET done_at = ? WHERE dead_lettered_at IS NOT NULL').run('2000-01-01T00:00:00.000Z');
    await flushOutbound(outboxStore, outboundConnectors);
    assert.equal(outboxStore.db.prepare('SELECT COUNT(*) AS n FROM connector_outbox WHERE dead_lettered_at IS NOT NULL').get().n, 0);
  });
} finally {
  globalThis.fetch = originalFetch;
  outboxStore.close();
}

const claimHome = mkdtempSync(join(tmpdir(), 'quorum-outbox-claim-'));
try {
  const db = join(claimHome, 'hub.db');
  const seedStore = new Store(db);
  try {
    assert.equal(bindReplyRef(seedStore, 'outbox-thread', 'chat', 'msg-42'), true);
    assert.equal(enqueueMessageReply(seedStore, outboundConnectors, outboundMessage('cross')), true);
  } finally { seedStore.close(); }
  const workerFile = join(claimHome, 'claim-worker.mjs');
  const cfgFile = join(claimHome, 'claim-config.json');
  writeFileSync(workerFile, [
    "import { readFileSync } from 'node:fs';",
    "const cfg = JSON.parse(readFileSync(process.argv[2], 'utf8'));",
    "const { Store } = await import(cfg.storeUrl);",
    "const { flushOutbound } = await import(cfg.outboundUrl);",
    "const store = new Store(cfg.db);",
    "let fetches = 0;",
    "globalThis.fetch = async () => { fetches++; await new Promise((r) => setTimeout(r, 40)); return new Response('{}', { status: 200 }); };",
    "process.once('message', async () => {",
    "  try { const result = await flushOutbound(store, [{ id: 'chat', secret: cfg.secret, replyUrl: 'http://127.0.0.1:1/reply' }]); process.send({ result, fetches }); }",
    "  catch (err) { process.send({ error: String(err) }); }",
    "  store.close();",
    "});",
    "process.send('ready');",
  ].join('\n'));
  writeFileSync(cfgFile, JSON.stringify({
    db, secret: SECRET,
    storeUrl: pathToFileURL(join(ROOT, 'dist', 'store.js')).href,
    outboundUrl: pathToFileURL(join(ROOT, 'dist', 'connector-outbound.js')).href,
  }));
  const workers = [0, 1].map(() => spawn(process.execPath, [workerFile, cfgFile], { stdio: ['ignore', 'ignore', 'inherit', 'ipc'] }));
  await outboxCheck('outbox 跨进程并发 claim 只投递一次', async () => {
    try {
      await Promise.all(workers.map((w) => new Promise((resolve, reject) => { w.once('message', resolve); w.once('error', reject); })));
      for (const w of workers) w.send('go');
      const results = await Promise.all(workers.map((w) => new Promise((resolve, reject) => {
        w.once('message', resolve);
        w.once('error', reject);
        w.once('exit', () => reject(new Error('claim worker 提前退出')));
      })));
      assert.equal(results.reduce((n, r) => n + (r.fetches ?? 0), 0), 1, '两个进程只能发起一次投递');
      assert.equal(results.reduce((n, r) => n + (r.result?.delivered ?? 0), 0), 1);
    } finally {
      for (const w of workers) {
        if (w.exitCode === null && w.signalCode === null) {
          w.kill('SIGKILL');
          await new Promise((r) => w.once('exit', r));
        }
      }
    }
  });
} finally {
  globalThis.fetch = originalFetch;
  rmSync(claimHome, { recursive: true, force: true });
}

if (failures) { console.error(failures + ' 项失败'); console.error(logs.slice(-1200)); process.exit(1); }
console.log('connector-outbound-test: 全部通过');
