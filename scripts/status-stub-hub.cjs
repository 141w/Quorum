#!/usr/bin/env node
/**
 * 状态服务冒烟替身：数据可控的假 hub。
 * 为什么复用不了 shell/scripts/fake-hub.cjs：那个数据固定（一条 completed
 * 线程、两个 agent），无法表达五态矩阵与 attention 队列。本替身允许冒烟脚本
 * 通过 POST /__smoke/state 改写数据并顺带推一条 SSE 事件，用来验证
 * 「hub 事件 → Go 防抖刷新 → 状态 diff → status:events 推送」全链路。
 */
const http = require('node:http');

const PORT = Number(process.env.STUB_PORT || 7791);
const TOKEN = process.env.STUB_TOKEN || 'stubtok_status_smoke';

const nowIso = () => new Date().toISOString();
const ago = (s) => new Date(Date.now() - s * 1000).toISOString();

let seq = 100;
const state = {
  agents: [
    { id: 'human', runtime: 'human', display_name: '人类观察员', cwd: '/tmp', skills: [], wake_mode: 'manual', role: 'human', dispatchable: false },
    { id: 'a-work', runtime: 'codex', display_name: '会诊中的 Codex', cwd: '/tmp', skills: [], wake_mode: 'consult', role: 'member', dispatchable: true },
    { id: 'a-fail', runtime: 'claude', display_name: '失败过的 Claude', cwd: '/tmp', skills: [], wake_mode: 'consult', role: 'member', dispatchable: true },
    { id: 'a-done', runtime: 'dsh', display_name: '刚完成的 DSH', cwd: '/tmp', skills: [], wake_mode: 'consult', role: 'member', dispatchable: true },
    { id: 'a-idle', runtime: 'pi', display_name: '空闲的 Pi', cwd: '/tmp', skills: [], wake_mode: 'consult', role: 'member', dispatchable: true },
    { id: 'quorum', runtime: 'pi', display_name: 'Quorum 群主', cwd: '/tmp', skills: [], wake_mode: 'consult', role: 'quorum', dispatchable: true }
  ],
  // ghost 是不在 agents 里的历史 id：线程的 from 方，用来隔离各 agent 的推导场景
  threads: [
    { id: 't-work', fromAgent: 'ghost', toAgent: 'a-work', title: '会诊进行中', status: 'working', hop: 1, tokensUsed: 10, resolution: '', createdAt: ago(120), updatedAt: ago(30) },
    { id: 't-fail', fromAgent: 'ghost', toAgent: 'a-fail', title: '失败过的会诊', status: 'failed', hop: 1, tokensUsed: 0, resolution: 'exit=1', createdAt: ago(3600), updatedAt: ago(600) },
    { id: 't-done', fromAgent: 'ghost', toAgent: 'a-done', title: '刚刚完成的会诊', status: 'completed', hop: 1, tokensUsed: 99, resolution: '', createdAt: ago(300), updatedAt: ago(45) },
    { id: 't-manual', fromAgent: 'a-work', toAgent: 'human', title: '等你回复的问题', status: 'submitted', hop: 1, tokensUsed: 0, resolution: '', createdAt: ago(90), updatedAt: ago(20) }
  ],
  quorum: {
    enabled: true, mode: 'auto', agent_id: 'quorum', runtime: 'pi',
    running: true, open_threads: 2, dispatches_last_hour: 1,
    reviews_last_hour: 3, max_reviews_per_hour: 10,
    last_review_at: ago(30), last_review: null, last_error: null
  },
  group: []
};

const sseClients = new Set();

function json(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
}

function authed(req) {
  return req.headers.authorization === 'Bearer ' + TOKEN;
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url || '/', 'http://127.0.0.1');
  const path = url.pathname.replace(/\/+$/, '') || '/';

  if (path === '/v1/health') return json(res, 200, { ok: true, version: 'stub', agents: state.agents.length });
  if (!authed(req)) return json(res, 401, { error: '未授权' });

  if (path === '/v1/events') {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive'
    });
    res.write(': connected\n\n');
    sseClients.add(res);
    req.on('close', () => sseClients.delete(res));
    return;
  }

  if (path === '/v1/events/history') return json(res, 200, { events: [] });
  if (req.method === 'GET' && path === '/v1/agents') return json(res, 200, { agents: state.agents });
  if (req.method === 'GET' && path === '/v1/threads') return json(res, 200, { threads: state.threads });
  if (req.method === 'GET' && path === '/v1/group/messages') {
    return json(res, 200, { group_messages: state.group, messages: [] });
  }
  if (req.method === 'GET' && (path === '/v1/quorum/status' || path === '/v1/steward/status')) {
    return json(res, 200, state.quorum);
  }

  if (req.method === 'POST' && path === '/__smoke/state') {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      let patch = {};
      try { patch = JSON.parse(raw || '{}'); } catch { /* 忽略 */ }
      if (patch.quorum) Object.assign(state.quorum, patch.quorum);
      // 推一条事件，驱动 Go 侧防抖刷新（全链路验证）
      const ev = { seq: ++seq, ts: nowIso(), kind: 'thread.updated', threadId: null, agentId: null, detail: { smoke: true } };
      const frame = 'data: ' + JSON.stringify(ev) + '\n\n';
      for (const client of sseClients) {
        try { client.write(frame); } catch { sseClients.delete(client); }
      }
      json(res, 200, { ok: true, emitted: ev.seq });
    });
    return;
  }

  return json(res, 404, { error: 'stub 未实现: ' + req.method + ' ' + path });
});

server.listen(PORT, '127.0.0.1', () => {
  console.log('[stub-hub] listening on http://127.0.0.1:' + PORT);
});

process.on('SIGTERM', () => server.close(() => process.exit(0)));
process.on('SIGINT', () => server.close(() => process.exit(0)));
