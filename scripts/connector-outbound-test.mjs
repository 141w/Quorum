#!/usr/bin/env node
/**
 * 连接器出站回帖验收：起一个本地接收端，验证
 *  1) 入站带 reply_ref 的 ask → 线程答复被签名 POST 回来
 *  2) 接收端能用同一 secret 验签
 *  3) 不带 reply_ref 的线程不外发
 */
import { spawn } from 'node:child_process';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { signConnectorBody } from '../dist/connectors.js';

const ROOT = process.cwd();
const HOME = join(ROOT, '.connector-out-home');
const PORT = 7847;
const REPLY_PORT = 7848;
const BASE = 'http://127.0.0.1:' + PORT;
const SECRET = 'test-connector-secret-0123456789';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const check = (n, c, extra = '') => { console.log((c ? '  PASS ' : '  FAIL ') + n + (c || !extra ? '' : ' — ' + String(extra).slice(0, 240))); if (!c) failures++; };

const received = [];
const replyServer = createServer((req, res) => {
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', () => {
    const ts = String(req.headers['x-quorum-timestamp'] ?? '');
    const sig = String(req.headers['x-quorum-signature'] ?? '');
    const expect = 'sha256=' + createHmac('sha256', SECRET).update(ts + '.' + body).digest('hex');
    const ok = sig.length === expect.length && timingSafeEqual(Buffer.from(sig), Buffer.from(expect));
    received.push({ ok, event: req.headers['x-quorum-event'], payload: (() => { try { return JSON.parse(body); } catch { return null; } })() });
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end('{"ok":true}');
  });
});
await new Promise((r) => replyServer.listen(REPLY_PORT, '127.0.0.1', r));

rmSync(HOME, { recursive: true, force: true });
mkdirSync(HOME, { recursive: true });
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
    { id: 'noreply', kind: 'webhook', agentId: 'bot', secret: SECRET },
  ],
}, null, 2));

const hub = spawn(process.execPath, [join(ROOT,'dist/main.js'),'serve'], { env: { ...process.env, AGENT_HUB_HOME: HOME }, stdio: ['ignore','pipe','pipe'] });
let logs=''; hub.stdout.on('data',d=>logs+=d); hub.stderr.on('data',d=>logs+=d);

const post = async (id, body) => {
  const raw = JSON.stringify(body);
  const r = await fetch(BASE + '/v1/connectors/' + id + '/events', {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...signConnectorBody(SECRET, raw) }, body: raw,
  });
  const t = await r.text(); let j = null; try { j = JSON.parse(t); } catch {}
  return { status: r.status, json: j, text: t };
};

try {
  let ready = false;
  for (let i=0;i<100;i++){ try{ if((await fetch(BASE+'/v1/health')).ok){ready=true;break;} }catch{} await sleep(150); }
  if(!ready) throw new Error('hub not ready: ' + logs.slice(-600));

  const r1 = await post('chat', { action: 'ask', to: 'w', question: 'outbound?', reply_ref: 'msg-42' });
  check('入站带 reply_ref 被接受', r1.status === 200 && r1.json?.reply_bound === true, r1.text);

  for (let i=0;i<120 && received.length===0;i++) await sleep(200);
  check('线程答复已回帖到接收端', received.length >= 1, JSON.stringify(received));
  const first = received[0];
  check('回帖签名可被接收方校验', first?.ok === true, JSON.stringify(first));
  check('回帖带 reply_ref 与答复文本', first?.payload?.replyRef === 'msg-42' && String(first?.payload?.text).includes('outbound-answer'), JSON.stringify(first?.payload));
  check('回帖事件头正确', first?.event === 'connector.reply', String(first?.event));

  const before = received.length;
  const r2 = await post('noreply', { action: 'ask', to: 'w', question: 'silent?' });
  check('未配 replyUrl 的连接器 reply_bound=false', r2.status === 200 && r2.json?.reply_bound === false, r2.text);
  await sleep(2500);
  check('未绑定线程不外发', received.length === before, String(received.length - before));
} finally {
  hub.kill('SIGTERM'); await sleep(400); try{hub.kill('SIGKILL');}catch{}
  replyServer.close();
}

if (failures) { console.error(failures + ' 项失败'); console.error(logs.slice(-1200)); process.exit(1); }
rmSync(HOME, { recursive: true, force: true });
console.log('connector-outbound-test: 全部通过');
