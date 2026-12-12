#!/usr/bin/env node
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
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

rmSync(home, { recursive: true, force: true });
console.log('session-output-test: all passed');
