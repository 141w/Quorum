#!/usr/bin/env node
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = process.cwd();
const HOME = join(ROOT, '.outbox-home');
const PORT = 7846;
const BASE = 'http://127.0.0.1:' + PORT;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
rmSync(HOME, { recursive: true, force: true });
mkdirSync(HOME, { recursive: true });
writeFileSync(join(HOME, 'worker.mjs'), "let s='';for await (const c of process.stdin) s+=c;process.stdout.write('ok');");
const now = new Date().toISOString();
const mk = (id, runtime, role, wakeMode, wake, token) => ({ id, runtime, displayName: id, cwd: HOME, skills: [], wakeMode, wake, role, dispatchable: role === 'member', token, createdAt: now });
writeFileSync(join(HOME, 'hub.json'), JSON.stringify({ port: PORT, host: '127.0.0.1', agents: [
  mk('human','human','human','manual',{command:'',args:[],stdinPrompt:true,parse:'raw'},'tok-human'),
  mk('w','generic','member','consult',{command:process.execPath,args:[join(HOME,'worker.mjs')],stdinPrompt:true,parse:'raw'},'tok-w'),
]}, null, 2));

const hub = spawn(process.execPath, [join(ROOT,'dist/main.js'),'serve'], { env: { ...process.env, AGENT_HUB_HOME: HOME }, stdio: ['ignore','pipe','pipe'] });
let logs=''; hub.stdout.on('data',d=>logs+=d); hub.stderr.on('data',d=>logs+=d);
const H = { 'Content-Type':'application/json', Authorization:'Bearer tok-human' };
try {
  let ok=false;
  for (let i=0;i<100;i++){ try{ if((await fetch(BASE+'/v1/health')).ok){ok=true;break;} }catch{} await sleep(150); }
  assert.ok(ok, 'Hub 未启动: ' + logs.slice(-400));
  const d = await fetch(BASE+'/v1/delegate',{method:'POST',headers:H,body:JSON.stringify({to:'w',task:'outbox',mode:'async',timeout_s:20})});
  const dj = await d.json();
  for(let i=0;i<100;i++){ const r=await fetch(BASE+'/v1/threads/'+dj.childThreadId,{headers:H}); if(r.ok){const t=await r.json(); if(['completed','failed'].includes(t.thread?.status)) break;} await sleep(150); }
} finally { hub.kill('SIGTERM'); await sleep(400); try{hub.kill('SIGKILL');}catch{} }

const { Store } = await import('file://' + join(ROOT,'dist/store.js'));
const { EventSink } = await import('file://' + join(ROOT,'dist/event-sink.js'));
const store = new Store(join(HOME,'hub.db'));
const sink = new EventSink(store);
const rows = store.db.prepare('SELECT COUNT(*) AS n FROM effect_outbox').get();
assert.ok(Number(rows.n) >= 1, '委派必须写 outbox 副作用，实际 ' + rows.n);
assert.equal(sink.listPendingEffects(100).length, 0, '回合已起跑，wake.run 应标记完成');
console.log('PASS 委派写入 wake.run 副作用并在起跑后标记完成');
store.close();
rmSync(HOME,{recursive:true,force:true});
console.log('outbox-test: all passed');
