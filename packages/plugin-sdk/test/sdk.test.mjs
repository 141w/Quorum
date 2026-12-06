import assert from 'node:assert/strict';
import test from 'node:test';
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
  const res = await handleMessage(def, { jsonrpc: '2.0', id: 4, method: 'status', params: { agents: [] } });
  assert.equal(res.result, null);
});

test('status rejects failed/done', async () => {
  const bad = { runtime: 'demo', status: async () => ({ state: 'failed' }) };
  const res = await handleMessage(bad, { jsonrpc: '2.0', id: 5, method: 'status', params: {} });
  assert.equal(res.error.code, -32000);
});

test('unknown method is -32601', async () => {
  const res = await handleMessage(def, { jsonrpc: '2.0', id: 6, method: 'nope' });
  assert.equal(res.error.code, -32601);
});

test('shutdown returns empty result', async () => {
  const res = await handleMessage(def, { jsonrpc: '2.0', id: 7, method: 'shutdown' });
  assert.deepEqual(res.result, {});
});
