#!/usr/bin/env node
import assert from 'node:assert/strict';
import fs, { mkdtempSync, rmSync, existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SessionDaemon } from '../dist/session-daemon.js';

const home = mkdtempSync(join(tmpdir(), 'quorum-session-out-'));
const worker = join(process.cwd(), 'scripts/fixtures/chunk-worker.mjs');
const d = new SessionDaemon(home);
const rec = d.start({ threadId: 'thr_out', agentId: 'fake', command: process.execPath, args: [worker], cwd: process.cwd(), env: process.env, prompt: 'go', timeoutS: 20 });

let first = d.output(rec.id, 0, 2);
for (let i = 0; i < 40 && first.size < 2; i++) { await new Promise((r) => setTimeout(r, 50)); first = d.output(rec.id, 0, 2); }
assert.equal(first.text.length, 2, JSON.stringify(first));
assert.equal(first.nextOffset, 2);
assert.equal(first.eof, false);
console.log('PASS 按偏移分页读取，首段不完整');

let all = first.text;
let offset = first.nextOffset;
let guard = 0;
while (guard++ < 200) {
  const r = d.output(rec.id, offset, 4);
  all += r.text;
  offset = r.nextOffset;
  if (r.eof) break;
  await new Promise((res) => setTimeout(res, 50));
}
assert.equal(all, 'AAABBBCCC', JSON.stringify(all));
const last = d.output(rec.id, offset, 4);
assert.equal(last.eof, true);
assert.equal(last.status, 'exited');
console.log('PASS 续读拼接后内容完整且不重复');

const list = d.list(10);
const mine = list.find((s) => s.id === rec.id);
assert.equal(mine.runtimeStatus, 'exited');
assert.ok(mine.outputBytes >= 9);
console.log('PASS 列表包含已完成会话与输出大小');

d.finalize(rec.id);
assert.equal(existsSync(join(home, 'sessions', rec.id + '.prompt')), false, 'prompt 应删除');
assert.equal(d.output(rec.id, 0).text, 'AAABBBCCC', 'finalize 后输出仍可回放');
console.log('PASS finalize 保留输出、删除 prompt');

assert.throws(() => d.output('sess_nope', 0), /会话不存在/);
console.log('PASS 未知会话报错');

const utfId = 'sess_utf';
const utfRec = {
  ...rec, id: utfId, supervisorPid: 99999999,
  outPath: join(home, 'sessions', utfId + '.out'),
  errPath: join(home, 'sessions', utfId + '.err'),
  exitPath: join(home, 'sessions', utfId + '.exit.json'),
  promptPath: join(home, 'sessions', utfId + '.prompt'),
  metaPath: join(home, 'sessions', utfId + '.json'),
};
writeFileSync(utfRec.metaPath, JSON.stringify(utfRec));
writeFileSync(utfRec.outPath, 'A中😀B');
writeFileSync(utfRec.errPath, '');
writeFileSync(utfRec.exitPath, JSON.stringify({ code: 0, endedAt: Date.now() }));
let utfOffset = 0;
let utfText = '';
for (let i = 0; i < 20; i++) {
  const page = d.output(utfId, utfOffset, 1);
  assert.equal(page.text.includes('\ufffd'), false, JSON.stringify(page));
  utfText += page.text;
  utfOffset = page.nextOffset;
  if (page.eof) break;
}
assert.equal(utfText, 'A中😀B');
console.log('PASS UTF-8 完整码点分页');

const supervisorPath = join(home, 'sessions', 'supervisor.mjs');
const oldInode = statSync(supervisorPath).ino;
writeFileSync(supervisorPath, 'broken');
new SessionDaemon(home);
assert.match(readFileSync(supervisorPath, 'utf8'), /stream\/promises/);
assert.notEqual(statSync(supervisorPath).ino, oldInode);
assert.equal(readdirSync(join(home, 'sessions')).some((name) => name.endsWith('.tmp')), false);
console.log('PASS supervisor.mjs 原子替换且清理临时文件');

const rangeId = 'sess_range';
const rangeRec = {
  ...rec, id: rangeId, supervisorPid: process.pid,
  outPath: join(home, 'sessions', rangeId + '.out'),
  errPath: join(home, 'sessions', rangeId + '.err'),
  exitPath: join(home, 'sessions', rangeId + '.exit.json'),
  promptPath: join(home, 'sessions', rangeId + '.prompt'),
  metaPath: join(home, 'sessions', rangeId + '.json'),
};
writeFileSync(rangeRec.metaPath, JSON.stringify(rangeRec));
const rangeSize = 128 * 1024 * 1024;
const rangeFd = fs.openSync(rangeRec.outPath, 'w');
fs.ftruncateSync(rangeFd, rangeSize);
fs.writeSync(rangeFd, Buffer.from('HEAD'), 0, 4, 0);
fs.writeSync(rangeFd, Buffer.from('TAIL'), 0, 4, rangeSize - 4);
fs.closeSync(rangeFd);
const originalReadFileSync = fs.readFileSync;
try {
  fs.readFileSync = function (path, ...args) {
    if (String(path) === rangeRec.outPath) throw new Error('full-file read forbidden');
    return originalReadFileSync.call(this, path, ...args);
  };
  syncBuiltinESMExports();
  assert.equal(d.output(rangeId, 0, 4).text, 'HEAD');
  assert.equal(d.output(rangeId, rangeSize - 4, 4).text, 'TAIL');
} finally {
  fs.readFileSync = originalReadFileSync;
  syncBuiltinESMExports();
}
console.log('PASS 128MiB 输出按 fd 区间读取');

writeFileSync(rangeRec.outPath, Buffer.from([0xe2, 0x82]));
assert.deepEqual(d.output(rangeId, 0, 8), { status: 'running', text: '', nextOffset: 0, size: 2, eof: false });
writeFileSync(rangeRec.outPath, Buffer.from('😀', 'utf8'));
assert.equal(d.output(rangeId, 0, 8).text, '😀');
console.log('PASS 尾部半码点等待剩余字节');

rmSync(home, { recursive: true, force: true });
console.log('session-output-test: all passed');
