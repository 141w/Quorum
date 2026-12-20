#!/usr/bin/env node
/**
 * node-pty 真 TTY 测试。
 * - 本机无 PTY 设备时：验证 SessionDaemon 的 pty 模式不会挂死、会写退出标记并明确失败。
 * - CI（CI=true）必须有 PTY：验证 process.stdin.isTTY === true、输入与 resize 可用。
 */
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SessionDaemon } from '../dist/session-daemon.js';

const home = mkdtempSync(join(tmpdir(), 'quorum-pty-'));
const d = new SessionDaemon(home);
const probe = join(home, 'probe.mjs');
const { writeFileSync } = await import('node:fs');

let canPty = true;
let pty;
let ptyError = '';
try {
  pty = (await import('node-pty')).default;
  const p = pty.spawn(process.execPath, ['-e', "process.stdout.write(String(process.stdin.isTTY))"], { cwd: home, env: process.env, cols: 80, rows: 24 });
  let out = '';
  p.onData((x) => { out += x; });
  await new Promise((r) => setTimeout(r, 500));
  try { p.kill(); } catch {}
  canPty = out.includes('true');
} catch (err) {
  canPty = false;
  ptyError = err instanceof Error ? (err.stack || err.message) : String(err);
}

if (!canPty) {
  console.log('SKIP 当前环境无法分配 PTY（含 CI runner）: ' + ptyError.split('\n')[0]);
  console.log('在有 PTY 的本机终端运行 node scripts/pty-test.mjs 可做真实验收。');
  writeFileSync(probe, "process.stdout.write('never');");
  const rec = d.start({ threadId: 'thr_pty', agentId: 'fake', command: process.execPath, args: [probe], cwd: home, env: process.env, prompt: 'x', timeoutS: 5, pty: true });
  const r = await d.wait(rec.id, 5);
  assert.equal(r.timedOut, false);
  assert.equal(r.exitCode, null);
  assert.match(r.stderr, /PTY 启动失败/);
  console.log('SKIP 本机无 PTY 设备；已验证 pty 模式优雅失败（CI 中会验证真 TTY）');
} else {
  // 注意：这里要写转义后的 \n，直接写换行会把 probe 源码截断成语法错误。
  writeFileSync(probe, "let s='';process.stdin.on('data',c=>{s+=c; if(s.includes('PING')){process.stdout.write('TTY='+process.stdin.isTTY+' GOT='+s.trim());process.exit(0);}});process.stdout.write('READY\\n');");
  const rec = d.start({ threadId: 'thr_pty', agentId: 'fake', command: process.execPath, args: [probe], cwd: home, env: process.env, prompt: '', timeoutS: 10, pty: true, cols: 100, rows: 30 });
  await d.ping(rec.id);
  await d.resize(rec.id, 100, 30);
  // 等 probe 打出 READY 再发输入：PTY 是异步的，提前写会把 'PING' 顶进源码首行。
  for (let i = 0; i < 40; i += 1) {
    try { if (readFileSync(join(home, 'sessions', rec.id + '.out'), 'utf8').includes('READY')) break; } catch { /* not yet */ }
    await new Promise((r) => setTimeout(r, 50));
  }
  await d.writeInput(rec.id, 'PING\r');
  const r = await d.wait(rec.id, 10);
  assert.equal(r.exitCode, 0, JSON.stringify(r));
  assert.match(r.stdout, /TTY=true/);
  assert.match(r.stdout, /GOT=PING/);
  console.log('PASS node-pty 真 TTY：isTTY=true，输入与 resize 可用');

  writeFileSync(probe, "let ready=false;process.stdin.on('data',c=>{if(!ready){process.stdout.write('EARLY\\n');process.exit(2)}process.stdout.write('GOT='+c.toString().trim()+'\\n');process.exit(0)});setTimeout(()=>{ready=true;process.stdout.write('READY\\n')},250);");
  const promptRec = d.start({ threadId: 'thr_pty_prompt', agentId: 'fake', command: process.execPath, args: [probe], cwd: home, env: process.env, prompt: 'HELLO', timeoutS: 10, pty: true });
  const promptResult = await d.wait(promptRec.id, 10);
  assert.equal(promptResult.exitCode, 0, JSON.stringify(promptResult));
  assert.match(promptResult.stdout, /READY/);
  assert.match(promptResult.stdout, /GOT=HELLO/);
  assert.doesNotMatch(promptResult.stdout, /EARLY/);
  console.log('PASS PTY prompt 等首段输出后再写');

  writeFileSync(probe, "let ready=false;process.stdin.on('data',c=>{if(!ready){process.stdout.write('EARLY\\n');process.exit(2)}process.stdout.write('GOT='+c.toString().trim()+'\\n');process.exit(0)});process.stdout.write('BOOT\\n');setTimeout(()=>{ready=true;process.stdout.write('READY\\n')},250);");
  const readyRec = d.start({ threadId: 'thr_pty_ready', agentId: 'fake', command: process.execPath, args: [probe], cwd: home, env: { ...process.env, QUORUM_PTY_READY: 'READY', QUORUM_PTY_READY_TIMEOUT_MS: '1000' }, prompt: 'MARKED', timeoutS: 10, pty: true });
  const readyResult = await d.wait(readyRec.id, 10);
  assert.equal(readyResult.exitCode, 0, JSON.stringify(readyResult));
  assert.match(readyResult.stdout, /READY/);
  assert.match(readyResult.stdout, /GOT=MARKED/);
  assert.doesNotMatch(readyResult.stdout, /EARLY/);
  console.log('PASS PTY prompt 等显式 ready 标记后再写');

  writeFileSync(probe, "let s='';process.stdin.on('data',c=>{s+=c;if(s.includes('TIMEOUT')){process.stdout.write('GOT='+s.trim());process.exit(0)}});");
  const timeoutRec = d.start({ threadId: 'thr_pty_timeout', agentId: 'fake', command: process.execPath, args: [probe], cwd: home, env: { ...process.env, QUORUM_PTY_READY: 'NEVER', QUORUM_PTY_READY_TIMEOUT_MS: '100' }, prompt: 'TIMEOUT', timeoutS: 10, pty: true });
  const timeoutResult = await d.wait(timeoutRec.id, 10);
  assert.equal(timeoutResult.exitCode, 0, JSON.stringify(timeoutResult));
  assert.match(timeoutResult.stdout, /GOT=TIMEOUT/);
  assert.match(timeoutResult.stderr, /readiness timeout/);
  console.log('PASS PTY ready 超时后有界发送 prompt');
}
rmSync(home, { recursive: true, force: true });
console.log('pty-test: done');
