import assert from 'node:assert/strict';
import test from 'node:test';
import { spawn } from 'node:child_process';
import { handleMessage } from '../dist/index.js';

const def = {
  runtime: 'demo',
  async status(params) {
    if (params.agents.some((a) => a.id === 'busy')) return { state: 'busy', since: '2026-12-06T05:00:00Z', pid: 42 };
    return null;
  },
};

test('initialize returns protocol/runtime/capabilities', async () => {
  const res = await handleMessage(def, { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocol: 1, runtime: 'demo' } });
  assert.equal(res.result.protocol, 1);
  assert.equal(res.result.runtime, 'demo');
  assert.deepEqual(res.result.capabilities, ['status']);
});

test('initialize rejects wrong protocol', async () => {
  const res = await handleMessage(def, { jsonrpc: '2.0', id: 2, method: 'initialize', params: { protocol: 2 } });
  assert.equal(res.error.code, -32602);
});

test('status busy with agents', async () => {
  const res = await handleMessage(def, { jsonrpc: '2.0', id: 3, method: 'status', params: { now: '2026-12-06T05:00:00Z', agents: [{ id: 'busy' }] } });
  assert.deepEqual(res.result, { state: 'busy', since: '2026-12-06T05:00:00Z', pid: 42 });
});

test('status null when unknown', async () => {
  const res = await handleMessage(def, { jsonrpc: '2.0', id: 4, method: 'status', params: { now: '2026-12-06T05:00:00Z', agents: [] } });
  assert.equal(res.result, null);
});

test('status rejects failed/done', async () => {
  const bad = { runtime: 'demo', status: async () => ({ state: 'failed' }) };
  const res = await handleMessage(bad, { jsonrpc: '2.0', id: 5, method: 'status', params: { now: '2026-12-06T05:00:00Z', agents: [] } });
  assert.equal(res.error.code, -32000);
});

test('status rejects malformed since/pid/cwd', async () => {
  const cases = [
    { since: 'yesterday' },
    { since: '2026-12-06' },
    { since: 1700000000 },
    { pid: 1.5 },
    { pid: 2 ** 53 },
    { pid: -1 },
    { cwd: 42 },
  ];
  for (const extra of cases) {
    const bad = { runtime: 'demo', status: async () => ({ state: 'busy', ...extra }) };
    const res = await handleMessage(bad, { jsonrpc: '2.0', id: 8, method: 'status', params: { now: '2026-12-06T05:00:00Z', agents: [] } });
    assert.equal(res.error?.code, -32000, JSON.stringify(extra));
  }
});

test('status accepts RFC3339 with offset and safe pid', async () => {
  const ok = { runtime: 'demo', status: async () => ({ state: 'waiting', since: '2026-12-06T13:00:00.500+08:00', pid: 2 ** 31 }) };
  const res = await handleMessage(ok, { jsonrpc: '2.0', id: 9, method: 'status', params: { now: '2026-12-06T05:00:00Z', agents: [] } });
  assert.equal(res.error, undefined);
  assert.equal(res.result.pid, 2 ** 31);
});

test('unknown method is -32601', async () => {
  const res = await handleMessage(def, { jsonrpc: '2.0', id: 6, method: 'nope' });
  assert.equal(res.error.code, -32601);
});

test('shutdown returns empty result', async () => {
  const res = await handleMessage(def, { jsonrpc: '2.0', id: 7, method: 'shutdown' });
  assert.deepEqual(res.result, {});
});

test('initialize rejects coercive protocol and empty runtime', async () => {
  for (const protocol of [true, '1', [1], 1.5]) {
    const res = await handleMessage(def, { jsonrpc: '2.0', id: 10, method: 'initialize', params: { protocol } });
    assert.equal(res.error?.code, -32602, JSON.stringify(protocol));
  }
  for (const runtime of ['', 42, true]) {
    const res = await handleMessage(def, { jsonrpc: '2.0', id: 11, method: 'initialize', params: { protocol: 1, runtime } });
    assert.equal(res.error?.code, -32602, JSON.stringify(runtime));
  }
});

test('status rejects missing now or agents', async () => {
  const bad = { runtime: 'demo', async status() { throw new Error('should not be called'); } };
  for (const params of [{ agents: [] }, { now: '2026-12-06T05:00:00Z' }, { now: 42, agents: [] }, { now: 'x', agents: {} }]) {
    const res = await handleMessage(bad, { jsonrpc: '2.0', id: 12, method: 'status', params });
    assert.equal(res.error?.code, -32602, JSON.stringify(params));
  }
});

async function runSidecar(messages) {
  const dist = new URL('../dist/index.js', import.meta.url).href;
  const code = `import { runPlugin } from ${JSON.stringify(dist)};\nrunPlugin({ runtime: 'demo', status: () => null });`;
  const child = spawn(process.execPath, ['--input-type=module', '-e', code], { stdio: ['pipe', 'pipe', 'pipe'] });
  // 子进程提前关闭 stdin 时 write 会异步触发 EPIPE；不监听会升级为未捕获异常直接崩掉测试进程。
  child.stdin.on('error', () => { /* 子进程已退出，忽略写入错误 */ });
  let stdout = '';
  child.stdout.on('data', (chunk) => { stdout += chunk; });
  for (const m of messages) child.stdin.write(JSON.stringify(m) + '\n');
  // 等 close（stdio 已排空）再解析 stdout，避免 exit 事件先到导致最后一行 JSON 被截断。
  const exit = await new Promise((resolve) => {
    const timer = setTimeout(() => { child.kill('SIGKILL'); resolve(null); }, 3000);
    child.once('close', (code) => { clearTimeout(timer); resolve(code); });
    child.once('error', () => { clearTimeout(timer); resolve(null); });
  });
  const replies = stdout.split('\n').filter(Boolean).map((line) => JSON.parse(line));
  return { exit, replies, stdout };
}

test('notifications receive no stdout reply', async () => {
  const { exit, replies, stdout } = await runSidecar([
    { jsonrpc: '2.0', method: 'initialize', params: { protocol: 1, runtime: 'demo' } },
    { jsonrpc: '2.0', method: 'status', params: { now: '2026-12-06T05:00:00Z', agents: [] } },
    { jsonrpc: '2.0', id: 1, method: 'status', params: { now: '2026-12-06T05:00:00Z', agents: [] } },
    { jsonrpc: '2.0', id: 2, method: 'shutdown' },
  ]);
  assert.equal(exit, 0);
  assert.deepEqual(replies.map((m) => m.id), [1, 2], stdout);
});

test('host response frames are ignored instead of answered', async () => {
  // 宿主只会对请求回帧；收到无 method 的响应帧（含对通知的误回帧）只能丢弃，
  // 再回 -32600 会在协议里制造「对响应的响应」，宿主 readLoop 会当成噪声丢弃。
  const { exit, replies, stdout } = await runSidecar([
    { jsonrpc: '2.0', method: 'initialize', params: { protocol: 1, runtime: 'demo' } },
    { jsonrpc: '2.0', id: 77, result: {} },
    { jsonrpc: '2.0', id: 78, error: { code: -32000, message: 'x' } },
    { jsonrpc: '2.0', id: 1, method: 'status', params: { now: '2026-12-06T05:00:00Z', agents: [] } },
    { jsonrpc: '2.0', id: 2, method: 'shutdown' },
  ]);
  assert.equal(exit, 0);
  assert.deepEqual(replies.map((m) => m.id), [1, 2], stdout);
});

test('stdout EPIPE does not crash the sidecar', async () => {
  const dist = new URL('../dist/index.js', import.meta.url).href;
  const code = `import { runPlugin } from ${JSON.stringify(dist)};\nrunPlugin({ runtime: 'demo', status: () => null });`;
  const child = spawn(process.execPath, ['--input-type=module', '-e', code], { stdio: ['pipe', 'pipe', 'pipe'] });
  child.stdout.destroy();
  child.stderr.resume();
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'status', params: { now: '2026-12-06T05:00:00Z', agents: [] } }) + '\n');
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'shutdown' }) + '\n');
  const exit = await new Promise((resolve) => {
    const timer = setTimeout(() => { child.kill('SIGKILL'); resolve(null); }, 3000);
    child.once('exit', (code) => { clearTimeout(timer); resolve(code); });
  });
  assert.equal(exit, 0);
});
