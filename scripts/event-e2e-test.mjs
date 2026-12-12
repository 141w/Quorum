#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = process.cwd();
const HOME = join(ROOT, '.event-e2e-home');
const PORT = 7831;
const BASE = 'http://127.0.0.1:' + PORT;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const check = (n, c, extra = '') => { console.log((c ? '  PASS ' : '  FAIL ') + n + (c || !extra ? '' : ' — ' + String(extra).slice(0, 300))); if (!c) failures++; };

rmSync(HOME, { recursive: true, force: true });
mkdirSync(HOME, { recursive: true });
writeFileSync(join(HOME, 'echo.mjs'), "let s='';for await (const c of process.stdin) s+=c;process.stdout.write('echo:'+s.trim().slice(0,40));");
const token = 'tok-' + Date.now();
const human = { id: 'human', runtime: 'human', displayName: '人', cwd: ROOT, skills: [], wakeMode: 'manual', wake: { command: '', args: [], stdinPrompt: true, parse: 'raw' }, role: 'human', dispatchable: false, token, createdAt: new Date().toISOString() };
writeFileSync(join(HOME, 'hub.json'), JSON.stringify({ port: PORT, host: '127.0.0.1', agents: [human] }, null, 2));

const hub = spawn(process.execPath, [join(ROOT, 'dist/main.js'), 'serve'], { env: { ...process.env, AGENT_HUB_HOME: HOME }, stdio: ['ignore', 'pipe', 'pipe'] });
let out = '';
hub.stdout.on('data', (d) => { out += d; });
hub.stderr.on('data', (d) => { out += d; });
const H = { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' };
const api = async (p, init = {}) => {
  const r = await fetch(BASE + p, { ...init, headers: { ...H, ...(init.headers ?? {}) } });
  const t = await r.text();
  let j = null; try { j = JSON.parse(t); } catch {}
  return { status: r.status, json: j, text: t };
};

try {
  let ready = false;
  for (let i = 0; i < 80; i++) { try { if ((await fetch(BASE + '/v1/health')).ok) { ready = true; break; } } catch {} await sleep(200); }
  if (!ready) throw new Error('hub not ready: ' + out.slice(-800));

  const reg = await api('/v1/agents', { method: 'POST', body: JSON.stringify({
    id: 'echo', runtime: 'generic', wake_mode: 'consult', cwd: ROOT,
    wake: { command: process.execPath, args: [join(HOME, 'echo.mjs')], stdinPrompt: true, parse: 'raw' },
  }) });
  check('注册 worker', reg.status === 201, reg.text);

  const d = await api('/v1/delegate', { method: 'POST', body: JSON.stringify({ to: 'echo', task: 'event-e2e', mode: 'wait', timeout_s: 30 }) });
  const taskId = d.json?.taskId;
  check('委派成功', d.status === 200 && typeof taskId === 'string', d.text);
  await sleep(600);

  hub.kill('SIGTERM');
  await sleep(700);
  try { hub.kill('SIGKILL'); } catch {}

  const { Store } = await import('file://' + join(ROOT, 'dist/store.js'));
  const { EventSink } = await import('file://' + join(ROOT, 'dist/event-sink.js'));
  const { rebuildProjections } = await import('file://' + join(ROOT, 'dist/projection.js'));
  const store = new Store(join(HOME, 'hub.db'));
  const sink = new EventSink(store);
  const allEvents = sink.listDecisionEvents();
  const kinds = allEvents.map((e) => e.kind);
  check('决策事件已落库（created）', kinds.includes('delegate.created'), JSON.stringify(kinds));
  check('决策事件已落库（completed/failed）', kinds.some((k) => k === 'delegate.completed' || k === 'delegate.failed'), JSON.stringify(kinds));
  const msgEvents = allEvents.filter((e) => e.kind === 'thread.message');
  check('thread.message 事件已落库', msgEvents.length > 0, String(msgEvents.length));
  const msgTypes = msgEvents.map((e) => String(e.payload.type));
  check('thread.message 覆盖 question 与 answer', msgTypes.includes('question') && msgTypes.includes('answer'), JSON.stringify(msgTypes));
  const childThreadId = d.json?.childThreadId;
  const msgsBefore = store.listMessages(childThreadId).length;
  check('线程消息可读', msgsBefore >= 2, String(msgsBefore));
  const before = store.getDelegation(taskId);
  store.db.exec('DELETE FROM delegations; DELETE FROM threads; DELETE FROM messages;');
  rebuildProjections(store, sink, { reset: false });
  const after = store.getDelegation(taskId);
  check('删除投影后可重建出同一任务', after !== null && after.status === before.status, JSON.stringify({ before: before?.status, after: after?.status }));
  const msgsAfter = store.listMessages(childThreadId).length;
  check('删除投影后可重建出线程消息', msgsAfter === msgsBefore, JSON.stringify({ before: msgsBefore, after: msgsAfter }));
  store.close();
} finally {
  try { hub.kill('SIGKILL'); } catch {}
}

if (failures) { console.error(failures + ' 项失败'); console.error(out.slice(-1200)); process.exit(1); }
rmSync(HOME, { recursive: true, force: true });
console.log('event-e2e-test: 全部通过');
