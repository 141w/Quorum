#!/usr/bin/env node
/**
 * 假 Hub：只用于验证壳的 SSE 增量链路（不写任何真实数据）。
 * 启动后先给空历史，再在 SSE 建连 800ms 后推一条 group.message。
 */
const http = require('node:http');

const PORT = Number(process.env.FAKE_PORT || 7799);
const TOKEN = process.env.FAKE_TOKEN || 'agtok_test_shell';
const NOW = new Date().toISOString();

const AGENTS = [
  { id: 'human', runtime: 'human', display_name: '人类观察员', cwd: '/tmp', skills: [], wake_mode: 'manual', role: 'human', dispatchable: false },
  { id: 'claude-consult', runtime: 'claude', display_name: 'Claude 会诊实例', cwd: '/tmp', skills: ['代码评审'], wake_mode: 'consult', role: 'member', dispatchable: true }
];

const THREAD = {
  id: 'thr_fake0001',
  fromAgent: 'claude-main',
  toAgent: 'claude-consult',
  title: '假 Hub 线程：验证线程详情渲染',
  status: 'completed',
  hop: 1,
  tokensUsed: 120,
  resolution: '',
  createdAt: NOW,
  updatedAt: NOW
};

const MESSAGES = [
  {
    id: 'msg_fake0001', threadId: THREAD.id, from: 'claude-main', to: ['claude-consult'],
    type: 'question', text: '这是假 Hub 的问题文本。', context: null, hop: 1, status: 'answered', createdAt: NOW
  },
  {
    id: 'msg_fake0002', threadId: THREAD.id, from: 'claude-consult', to: ['claude-main'],
    type: 'answer', text: '这是假 Hub 的答复文本。', context: null, hop: 1, status: 'answered', createdAt: NOW
  }
];

const sseClients = new Set();
const GROUP_MESSAGES = [];
let emitted = false;

function emitGroupMessage() {
  if (emitted) return;
  emitted = true;
  const count = Math.max(1, Number(process.env.FAKE_FLOOD || 1));
  const mix = process.env.FAKE_CHAT_MIX === '1';
  const mixTexts = [
    '我把群聊消息改成气泡了。',
    '收到，左边是我的气泡，右边是你的。',
    '连续多条也应该能正常换行。',
    '这条用来检查时间戳和头像。'
  ];
  let payload = '';
  for (let i = 1; i <= count; i++) {
    const from = mix ? (i % 2 === 1 ? 'human' : 'claude-consult') : 'human';
    const ev = {
      seq: i,
      ts: new Date(Date.now() + i * 1000).toISOString(),
      kind: 'group.message',
      threadId: null,
      agentId: from,
      detail: {
        messageId: 'gmsg_fake' + String(i).padStart(4, '0'),
        text: mix ? mixTexts[(i - 1) % mixTexts.length] : (count === 1 ? '假 Hub 实时事件：这条来自 SSE' : '假 Hub 流式消息 ' + i + '：用于验证吸顶会话头'),
        from
      }
    };
    payload += 'data: ' + JSON.stringify(ev) + '\n\n';
    GROUP_MESSAGES.push({
      id: String(ev.detail.messageId),
      from,
      text: String(ev.detail.text),
      createdAt: ev.ts
    });
  }
  for (const client of sseClients) {
    if (client.writableEnded || client.destroyed) { sseClients.delete(client); continue; }
    try { client.write(payload); } catch { sseClients.delete(client); }
  }
  console.log('[fake-hub] SSE events sent=' + count + ', clients=' + sseClients.size);
}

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
  if (!path.startsWith('/v1/events')) {
    console.log('[fake-hub] ' + req.method + ' ' + path);
  }

  if (path === '/v1/health') return json(res, 200, { ok: true, version: 'fake', agents: AGENTS.length, sseClients: sseClients.size });
  if (!authed(req)) return json(res, 401, { error: '未授权' });

  if (path === '/v1/events') {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive'
    });
    res.write(': connected\n\n');
    sseClients.add(res);
    res.on('close', () => sseClients.delete(res));
    res.on('error', () => sseClients.delete(res));
    // 等这个客户端真正连上后再推，模拟运行中的实时事件。
    setTimeout(emitGroupMessage, 500);
    return;
  }

  if (path === '/v1/events/history') {
    // 第一次读取（壳启动时）返回空，确保 UI 里出现的那条只能来自 SSE。
    return json(res, 200, { events: [] });
  }

  if (req.method === 'GET' && path === '/v1/agents') return json(res, 200, { agents: AGENTS });
  if (req.method === 'GET' && path === '/v1/threads') return json(res, 200, { threads: [THREAD] });
  if (req.method === 'GET' && path === '/v1/threads/' + THREAD.id) return json(res, 200, { thread: THREAD, messages: MESSAGES });
  if (req.method === 'GET' && path === '/v1/group/messages') {
    return json(res, 200, { group_messages: GROUP_MESSAGES, messages: [] });
  }
  if (req.method === 'GET' && (path === '/v1/quorum/status' || path === '/v1/steward/status')) {
    return json(res, 200, {
      enabled: false, mode: 'auto', agent_id: 'steward', runtime: 'pi',
      running: false, open_threads: 0, dispatches_last_hour: 0,
      last_review_at: null, last_review: null, last_error: null
    });
  }

  if (req.method === 'POST' && path === '/v1/group/messages') {
    let raw = '';
    req.on('data', (chunk) => { raw += chunk; });
    req.on('end', () => {
      let text = '';
      try { text = String(JSON.parse(raw || '{}').text || ''); } catch { /* 忽略 */ }
      json(res, 201, {
        message: {
          id: 'gmsg_sent_' + Date.now(), from: 'human', text,
          createdAt: new Date().toISOString()
        }
      });
    });
    return;
  }

  if (req.method === 'POST' && path === '/v1/reply') {
    return json(res, 200, { ok: true, messageId: 'msg_sent_' + Date.now() });
  }

  if (req.method === 'POST') {
    return json(res, 200, { ok: true, killed: 0, skipped: '假 Hub：不执行真实动作' });
  }

  return json(res, 404, { error: 'fake hub 未实现: ' + req.method + ' ' + path });
});

server.listen(PORT, '127.0.0.1', () => {
  console.log('[fake-hub] listening on http://127.0.0.1:' + server.address().port);
});

let shuttingDown = false;
function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  for (const res of sseClients) {
    try { res.end(); } catch { /* ignore */ }
  }
  sseClients.clear();
  const force = setTimeout(() => {
    server.closeAllConnections?.();
    process.exit(0);
  }, 1000);
  force.unref?.();
  server.close(() => {
    clearTimeout(force);
    process.exit(0);
  });
}

process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
