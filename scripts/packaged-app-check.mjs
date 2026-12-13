#!/usr/bin/env node
/**
 * 打包产物验收：不依赖仓库源码，直接启动 .app 内自带的 Hub（Electron run-as-node），
 * 验证「用户安装后，配好 Agent 就能用」的链路。
 *
 * 用法: node scripts/packaged-app-check.mjs --app "shell/dist-app/Quorum-darwin-arm64/Quorum.app"
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const EXPECTED_VERSION = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
const args = process.argv.slice(2);
const appArgIdx = args.indexOf('--app');
function defaultApp() {
  const root = resolve('shell/dist-app');
  const dirs = existsSync(root) ? readdirSync(root).filter((d) => d.startsWith('Quorum-')) : [];
  return dirs.length ? join(root, dirs[0], 'Quorum.app') : resolve('shell/dist-app/Quorum-darwin-arm64/Quorum.app');
}
const APP = resolve(appArgIdx >= 0 ? args[appArgIdx + 1] : defaultApp());
const RES = join(APP, 'Contents', 'Resources');
const ELECTRON = join(APP, 'Contents', 'MacOS', 'Quorum');
const HUB = join(RES, 'hub', 'main.js');

let failures = 0;
const check = (n, c, extra = '') => { console.log((c ? '  PASS ' : '  FAIL ') + n + (c || !extra ? '' : ' — ' + String(extra).slice(0, 240))); if (!c) failures++; };

check('应用可执行文件存在', existsSync(ELECTRON), ELECTRON);
check('包内 Hub 入口存在', existsSync(HUB), HUB);
check('包内 status 二进制存在', existsSync(join(RES, 'app.asar.unpacked', 'bin', 'quorum-status')));
check('渲染层 app.asar 存在', existsSync(join(RES, 'app.asar')));
if (failures) { console.error('包结构不完整'); process.exit(1); }

const HOME = mkdtempSync(join(tmpdir(), 'quorum-packaged-'));
mkdirSync(HOME, { recursive: true });
const PORT = 7841;
const BASE = 'http://127.0.0.1:' + PORT;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
writeFileSync(join(HOME, 'worker.mjs'), "let s='';for await (const c of process.stdin) s+=c;process.stdout.write('packaged-ok');");
const now = new Date().toISOString();
const human = { id: 'human', runtime: 'human', displayName: 'human', cwd: HOME, skills: [], wakeMode: 'manual', wake: { command: '', args: [], stdinPrompt: true, parse: 'raw' }, role: 'human', dispatchable: false, token: 'tok-human', createdAt: now };
const worker = { id: 'worker', runtime: 'generic', displayName: 'worker', cwd: HOME, skills: [], wakeMode: 'consult', wake: { command: process.execPath, args: [join(HOME, 'worker.mjs')], stdinPrompt: true, parse: 'raw' }, role: 'member', dispatchable: true, token: 'tok-worker', createdAt: now };
writeFileSync(join(HOME, 'hub.json'), JSON.stringify({ port: PORT, host: '127.0.0.1', agents: [human, worker] }, null, 2));

const hub = spawn(ELECTRON, [HUB, 'serve', '--home', HOME], { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
let logs = '';
hub.stdout.on('data', (d) => { logs += d; });
hub.stderr.on('data', (d) => { logs += d; });
const H = { 'Content-Type': 'application/json', Authorization: 'Bearer tok-human' };

try {
  let ready = false;
  for (let i = 0; i < 120; i++) { try { const r = await fetch(BASE + '/v1/health'); if (r.ok) { const j = await r.json(); check('包内 Hub 健康检查 v' + EXPECTED_VERSION, j.ok && j.version === EXPECTED_VERSION, JSON.stringify(j)); ready = true; break; } } catch {} await sleep(200); }
  if (!ready) throw new Error('包内 Hub 未启动: ' + logs.slice(-800));

  const d = await fetch(BASE + '/v1/delegate', { method: 'POST', headers: H, body: JSON.stringify({ to: 'worker', task: 'packaged check', mode: 'async', timeout_s: 20 }) });
  const dj = await d.json();
  check('包内 Hub 接受委派', d.status === 200 && dj.taskId, JSON.stringify(dj));
  let thread = null;
  for (let i = 0; i < 120; i++) {
    const r = await fetch(BASE + '/v1/threads/' + dj.childThreadId, { headers: H });
    if (r.ok) { thread = await r.json(); if (thread.thread?.status === 'completed' || thread.thread?.status === 'failed') break; }
    await sleep(150);
  }
  const answers = (thread?.messages ?? []).filter((m) => m.type === 'answer');
  check('包内 Hub 完成委派并返回答复', thread?.thread?.status === 'completed' && String(answers.at(-1)?.text ?? '').includes('packaged-ok'), JSON.stringify(thread?.thread));
  const list = await (await fetch(BASE + '/v1/sessions?limit=10', { headers: H })).json();
  const sess = (list.sessions ?? []).find((s) => s.threadId === dj.childThreadId);
  check('包内 Hub 记录持久会话', Boolean(sess), JSON.stringify(list.sessions));
  if (sess) {
    const out = await (await fetch(BASE + '/v1/sessions/' + sess.id + '/output?offset=0&limit=4096', { headers: H })).json();
    check('包内 Hub 输出可回放', out.text === 'packaged-ok', JSON.stringify(out));
  }
} finally {
  hub.kill('SIGTERM');
  await sleep(500);
  try { hub.kill('SIGKILL'); } catch {}
}

if (failures) { console.error(failures + ' 项失败'); console.error(logs.slice(-1500)); process.exit(1); }
rmSync(HOME, { recursive: true, force: true });
console.log('packaged-app-check: 可用（安装包内自带的 Hub 独立跑通）');
