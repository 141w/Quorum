#!/usr/bin/env node
/**
 * 会话级令牌冒烟：签发、cap 鉴权、过期、篡改、secret 权限。
 * 运行：node scripts/session-smoke.mjs
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createServer as createNetServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url)).replace(/\/$/, '');
const PORT = await freePort();
const HOME = mkdtempSync(join(tmpdir(), 'quorum-session-smoke-'));
const URL_BASE = 'http://127.0.0.1:' + PORT;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let failures = 0;
function check(name, cond, extra) {
  console.log((cond ? '  PASS ' : '  FAIL ') + name);
  if (!cond) { failures++; if (extra !== undefined) console.log('        -> ' + JSON.stringify(extra).slice(0, 300)); }
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = createNetServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      server.close((err) => err ? reject(err) : resolve(port));
    });
  });
}

function waitExit(child, timeoutMs) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return Promise.resolve(true);
  return new Promise((resolve) => {
    const done = () => { clearTimeout(timer); child.off('close', done); resolve(true); };
    const timer = setTimeout(() => { child.off('close', done); resolve(false); }, timeoutMs);
    child.once('close', done);
  });
}

async function stopHub(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  child.kill('SIGTERM');
  if (!await waitExit(child, 3000)) {
    child.kill('SIGKILL');
    await waitExit(child, 1000);
  }
}

async function main() {
  let serve;
  let store;
  try {
    serve = spawn(process.execPath, [join(ROOT, 'dist', 'main.js'), 'serve', '--port', String(PORT)],
      { cwd: ROOT, env: { ...process.env, AGENT_HUB_HOME: HOME }, stdio: ['ignore', 'pipe', 'pipe'] });
    serve.stderr.on('data', () => {});
    const t0 = Date.now();
    for (;;) {
      try { if ((await fetch(URL_BASE + '/v1/health')).ok) break; } catch { /* retry */ }
      if (Date.now() - t0 > 15000) throw new Error('Hub 未就绪');
      await sleep(300);
    }
  const hubJson = JSON.parse(readFileSync(join(HOME, 'hub.json'), 'utf8'));
  const token = hubJson.agents.find((a) => a.id === 'human').token;
  const H = { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token };

  console.log('1) 静态 token 仍可用（兼容已安装 MCP 配置）');
  const agentsRes = await fetch(URL_BASE + '/v1/agents', { headers: H });
  check('GET /v1/agents 200', agentsRes.status === 200);
  const askGhost = await fetch(URL_BASE + '/v1/ask', { method: 'POST', headers: H, body: JSON.stringify({ to: 'ghost', question: 'x' }) });
  check('静态 token 可过会诊路由（404 即鉴权通过）', askGhost.status === 404, askGhost.status);

  console.log('2) 签发只读会话令牌');
  const issue = await fetch(URL_BASE + '/v1/sessions', {
    method: 'POST', headers: H,
    body: JSON.stringify({ capabilities: ['read'], ttlS: 600 }),
  });
  check('POST /v1/sessions 201', issue.status === 201, issue.status);
  const issued = await issue.json();
  const S = { 'Content-Type': 'application/json', Authorization: 'Bearer ' + issued.token };
  check('返回 token/expiresAt/capabilities', typeof issued.token === 'string' && typeof issued.expiresAt === 'string' && Array.isArray(issued.capabilities) && issued.capabilities[0] === 'read', issued);

  console.log('3) cap 鉴权');
  const viaSession = await fetch(URL_BASE + '/v1/agents', { headers: S });
  check('read cap：GET /v1/agents 200', viaSession.status === 200);
  const askDenied = await fetch(URL_BASE + '/v1/ask', { method: 'POST', headers: S, body: JSON.stringify({ to: 'ghost', question: 'x' }) });
  check('read cap：POST /v1/ask 403', askDenied.status === 403, askDenied.status);
  const replyDenied = await fetch(URL_BASE + '/v1/reply', { method: 'POST', headers: S, body: JSON.stringify({ thread_id: 'thr_x', text: 'y' }) });
  check('read cap：POST /v1/reply 403', replyDenied.status === 403, replyDenied.status);
  const pendingRespondDenied = await fetch(URL_BASE + '/mcp', {
    method: 'POST', headers: S,
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'pending_request', arguments: { task_id: 'task_x', action: 'respond', text: 'x' } } }),
  });
  const pendingRespondText = await pendingRespondDenied.text();
  check('read cap：MCP pending_request respond 被拒绝', pendingRespondText.includes('缺少 submit'), pendingRespondText.slice(0, 200));

  const issueOrch = await fetch(URL_BASE + '/v1/sessions', {
    method: 'POST', headers: H,
    body: JSON.stringify({ capabilities: ['read', 'orchestrate'], parentThreadId: 'thr_parent', ttlS: 300 }),
  });
  const orch = await issueOrch.json();
  const O = { 'Content-Type': 'application/json', Authorization: 'Bearer ' + orch.token };
  const issueScopedWrite = await fetch(URL_BASE + '/v1/sessions', {
    method: 'POST', headers: H,
    body: JSON.stringify({ capabilities: ['read', 'write', 'orchestrate'], parentThreadId: 'thr_parent', ttlS: 300 }),
  });
  const scopedWrite = await issueScopedWrite.json();
  const OW = { 'Content-Type': 'application/json', Authorization: 'Bearer ' + scopedWrite.token };
  const askOk = await fetch(URL_BASE + '/v1/ask', { method: 'POST', headers: O, body: JSON.stringify({ to: 'ghost', question: 'x' }) });
  check('orchestrate cap：POST /v1/ask 到达业务层（404）', askOk.status === 404, askOk.status);
  const mintDenied = await fetch(URL_BASE + '/v1/sessions', { method: 'POST', headers: O, body: JSON.stringify({ capabilities: ['read'] }) });
  check('orchestrate 会话不能再签发会话（403）', mintDenied.status === 403, mintDenied.status);

  const badBind = await fetch(URL_BASE + '/mcp', {
    method: 'POST', headers: O,
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'delegate_task', arguments: { to: 'ghost', task: 'x', parentThreadId: 'thr_other' } } }),
  });
  const badBindText = await badBind.text();
  check('MCP delegate_task 拒绝跨绑定父线程', badBindText.includes('绑定线程'), badBindText.slice(0, 200));
  const scoped = await fetch(URL_BASE + '/mcp', {
    method: 'POST', headers: O,
    body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'delegate_task', arguments: { to: 'ghost', task: 'x' } } }),
  });
  const scopedText = await scoped.text();
  check('MCP delegate_task 缺省时继承绑定父线程并到达业务层', scopedText.includes('ghost') && !scopedText.includes('绑定线程'), scopedText.slice(0, 200));

  const { Store } = await import(join(ROOT, 'dist', 'store.js'));
  store = new Store(join(HOME, 'hub.db'));
  const nowIso = new Date().toISOString();
  store.insertWorkspace({ id: 'ws_scope', name: 'scope', cwd: ROOT, agentIds: ['human'], createdAt: nowIso, updatedAt: nowIso });
  for (const id of ['thr_parent', 'thr_child', 'thr_other', 'thr_else']) {
    store.insertThread({ id, fromAgent: 'human', toAgent: 'human', title: id, status: 'completed', hop: 1, tokensUsed: 0, resolution: '', createdAt: nowIso, updatedAt: nowIso, workspaceId: 'ws_scope', ...(id === 'thr_child' ? { parentThreadId: 'thr_parent' } : id === 'thr_other' ? { parentThreadId: 'thr_else' } : {}) });
  }
  const delegation = (id, childThreadId, parentThreadId) => ({
    id, threadId: id, childThreadId, parentThreadId, fromAgent: 'human', toAgent: 'human',
    role: 'general', isolation: 'shared', status: 'completed', clientRequestId: null, sessionId: null,
    outputJson: null, outputError: null, worktreePath: null, pendingQuestionJson: null,
    createdAt: nowIso, updatedAt: nowIso,
  });
  store.insertDelegation(delegation('task_own', 'thr_parent', null));
  store.insertDelegation(delegation('task_child', 'thr_child', 'thr_parent'));
  store.insertDelegation(delegation('task_other', 'thr_other', 'thr_else'));
  const message = (id, threadId) => ({ id, threadId, from: 'human', to: ['human'], type: 'answer', text: id, context: null, hop: 1, status: 'answered', createdAt: nowIso });
  for (const id of ['thr_parent', 'thr_child', 'thr_other']) store.insertMessage(message('msg_' + id, id));
  for (const threadId of ['thr_parent', 'thr_child', 'thr_other', undefined]) {
    store.insertGroupMessage({ id: 'gmsg_' + String(threadId), from: 'human', text: String(threadId), createdAt: nowIso, ...(threadId ? { threadId } : {}) });
  }
  for (const threadId of ['thr_parent', 'thr_child', 'thr_other', null]) store.insertEvent('test.scope', threadId, 'human', { threadId });
  const crossThread = await fetch(URL_BASE + '/v1/threads/thr_other', { headers: O });
  check('REST 线程详情拒绝跨绑定线程', crossThread.status === 403, crossThread.status);
  const threadList = await (await fetch(URL_BASE + '/v1/threads', { headers: O })).json();
  check('REST 线程列表只返回绑定线程', threadList.threads.length === 1 && threadList.threads[0].id === 'thr_parent', threadList);
  const crossTask = await fetch(URL_BASE + '/v1/tasks/task_other', { headers: O });
  check('REST 任务详情拒绝跨绑定任务', crossTask.status === 403, crossTask.status);
  const taskList = await (await fetch(URL_BASE + '/v1/tasks', { headers: O })).json();
  check('REST 任务列表只返回绑定子树', taskList.tasks.length === 2 && taskList.tasks.every((task) => task.taskId === 'task_own' || task.taskId === 'task_child'), taskList);
  const ownTask = await fetch(URL_BASE + '/v1/tasks/task_child', { headers: O });
  check('REST 允许绑定子树任务', ownTask.status === 200, ownTask.status);
  const mcpCrossThread = await fetch(URL_BASE + '/mcp', {
    method: 'POST', headers: O,
    body: JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'check_thread', arguments: { thread_id: 'thr_other' } } }),
  });
  const mcpCrossThreadText = await mcpCrossThread.text();
  check('MCP check_thread 拒绝跨绑定线程', mcpCrossThreadText.includes('绑定线程'), mcpCrossThreadText.slice(0, 200));
  const graphRes = await fetch(URL_BASE + '/mcp', {
    method: 'POST', headers: O,
    body: JSON.stringify({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'task_graph', arguments: {} } }),
  });
  const graphBody = await graphRes.json();
  const graph = JSON.parse(graphBody.result.content[0].text);
  check('MCP task_graph 只返回绑定子树', graph.tasks.some((t) => t.taskId === 'task_child') && !graph.tasks.some((t) => t.taskId === 'task_other'), graph);

  for (const [name, args] of [
    ['check_thread', { thread_id: {} }],
    ['delegate_task', { to: 'ghost', task: 'x', parentThreadId: [] }],
    ['task_status', { task_id: true }],
    ['task_graph', { root_task_id: {} }],
  ]) {
    const invalid = await fetch(URL_BASE + '/mcp', {
      method: 'POST', headers: O,
      body: JSON.stringify({ jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name, arguments: args } }),
    });
    const invalidText = await invalid.text();
    check('MCP ' + name + ' 拒绝非法标识符类型', invalidText.includes('必须是字符串或数字'), invalidText.slice(0, 200));
  }
  const invalidRest = await fetch(URL_BASE + '/v1/ask', { method: 'POST', headers: O, body: JSON.stringify({ to: 'ghost', question: 'x', thread_id: [] }) });
  check('REST ask 拒绝非法 thread_id 类型', invalidRest.status === 400, invalidRest.status);
  const invalidIssue = await fetch(URL_BASE + '/v1/sessions', { method: 'POST', headers: H, body: JSON.stringify({ capabilities: ['read'], parentThreadId: true }) });
  check('会话签发拒绝非法 parentThreadId 类型', invalidIssue.status === 400, invalidIssue.status);

  const eventHistory = await (await fetch(URL_BASE + '/v1/events/history', { headers: O })).json();
  check('事件历史只返回绑定线程/子树', eventHistory.events.some((event) => event.threadId === 'thr_child') && !eventHistory.events.some((event) => event.threadId === 'thr_other' || event.threadId === null), eventHistory);
  const groupHistory = await (await fetch(URL_BASE + '/v1/group/messages', { headers: O })).json();
  check('群聊消息只返回绑定线程/子树', groupHistory.messages.some((message) => message.threadId === 'thr_child') && !groupHistory.messages.some((message) => message.threadId === 'thr_other') && groupHistory.group_messages.every((message) => message.threadId === 'thr_parent' || message.threadId === 'thr_child'), groupHistory);
  const workspaceHistory = await (await fetch(URL_BASE + '/v1/workspaces/ws_scope/messages', { headers: O })).json();
  check('工作区线程只返回绑定线程/子树', workspaceHistory.threads.length === 2 && workspaceHistory.threads.every((thread) => thread.id === 'thr_parent' || thread.id === 'thr_child'), workspaceHistory);
  const workspaceEscape = await fetch(URL_BASE + '/v1/workspaces/ws_scope/messages', { method: 'POST', headers: O, body: JSON.stringify({ text: 'x', new_thread: true }) });
  check('工作区 POST 不能由绑定令牌创建新线程', workspaceEscape.status === 403, workspaceEscape.status);

  const models = await (await fetch(URL_BASE + '/v1/quorum/models', { headers: H })).json();
  check('模型 options 带 providerId', models.options.every((option) => typeof option.providerId === 'string' && option.providerId), models.options);
  writeFileSync(join(HOME, 'plugins-index.json'), JSON.stringify({ verified: false, index: { revoked: [{ id: 'demo', version: '1.0.0' }] } }));
  const unverifiedRevocations = await (await fetch(URL_BASE + '/v1/plugins/revocations', { headers: H })).json();
  check('未验证索引缓存不产生插件撤回', unverifiedRevocations.plugins.length === 0, unverifiedRevocations);
  writeFileSync(join(HOME, 'plugins-index.json'), JSON.stringify({ verified: true, index: { revoked: [{ id: 'demo', version: '1.0.0' }] } }));
  const verifiedRevocations = await (await fetch(URL_BASE + '/v1/plugins/revocations', { headers: H })).json();
  check('已验证索引缓存产生插件撤回', verifiedRevocations.plugins.length === 1, verifiedRevocations);

  const sseController = new AbortController();
  const sseResponse = await fetch(URL_BASE + '/v1/events', { headers: O, signal: sseController.signal });
  const sseReader = sseResponse.body.getReader();
  const sseDecoder = new TextDecoder();
  let sseText = '';
  const readSse = async (ms) => {
    const deadline = Date.now() + ms;
    while (Date.now() < deadline) {
      const next = await Promise.race([
        sseReader.read(),
        new Promise((resolve) => setTimeout(() => resolve({ done: true, value: undefined }), Math.max(1, deadline - Date.now()))),
      ]);
      if (next.done) break;
      sseText += sseDecoder.decode(next.value, { stream: true });
      if (sseText.includes('group.message')) break;
    }
  };
  const firstSseChunk = await sseReader.read();
  if (!firstSseChunk.done) sseText += sseDecoder.decode(firstSseChunk.value, { stream: true });
  const otherNote = await fetch(URL_BASE + '/v1/threads/thr_other/note', { method: 'POST', headers: H, body: JSON.stringify({ text: 'secret-other' }) });
  const scopedGroup = await fetch(URL_BASE + '/v1/group/messages', { method: 'POST', headers: OW, body: JSON.stringify({ text: 'scoped-group' }) });
  check('SSE 触发请求被接受', otherNote.status === 200 && scopedGroup.status === 201, { otherNote: otherNote.status, scopedGroup: scopedGroup.status });
  await readSse(1500);
  check('SSE 只推送绑定线程/子树事件', sseText.includes('group.message') && sseText.includes('scoped-group') && !sseText.includes('secret-other'), sseText.slice(0, 500));
  sseController.abort();
  await sseReader.cancel().catch(() => {});
  const issueSubmit = await fetch(URL_BASE + '/v1/sessions', { method: 'POST', headers: H, body: JSON.stringify({ capabilities: ['submit'] }) });
  const sub = await issueSubmit.json();
  const SB = { 'Content-Type': 'application/json', Authorization: 'Bearer ' + sub.token };
  const replyOk = await fetch(URL_BASE + '/v1/reply', { method: 'POST', headers: SB, body: JSON.stringify({ thread_id: 'thr_x', text: 'y' }) });
  check('submit cap：POST /v1/reply 到达业务层（404）', replyOk.status === 404, replyOk.status);

  console.log('4) 过期与篡改');
  // 用编译产物里的低层签名器直接构造一个已过期令牌（TTL 下限 60s，等不起）
  const { signClaims, verifySession } = await import(join(ROOT, 'dist', 'session.js'));
  const past = Math.floor(Date.now() / 1000) - 10;
  const expTok = signClaims(HOME, { sub: 'human', thread: null, caps: ['read'], iat: past - 60, exp: past, jti: 'expired-test' });
  const expUse = await fetch(URL_BASE + '/v1/agents', { headers: { Authorization: 'Bearer ' + expTok } });
  check('过期令牌 401', expUse.status === 401, expUse.status);
  const future = signClaims(HOME, { sub: 'human', thread: null, caps: ['read'], iat: past - 60, exp: past + 600, jti: 'future-test' });
  const futUse = await fetch(URL_BASE + '/v1/agents', { headers: { Authorization: 'Bearer ' + future } });
  check('同 secret 签发的未过期令牌 200', futUse.status === 200, futUse.status);
  const malformedClaims = [
    null, 7, [],
    { sub: 'human', thread: 3, caps: ['read'], iat: past, exp: past + 600, jti: 'bad-thread' },
    { sub: 'human', thread: null, caps: 'read', iat: past, exp: past + 600, jti: 'bad-caps' },
    { sub: 'human', thread: null, caps: ['bogus'], iat: past, exp: past + 600, jti: 'bad-cap-value' },
    { sub: 'human', thread: null, caps: ['read'], iat: 'bad', exp: past + 600, jti: 'bad-iat' },
    { sub: 'human', thread: null, caps: ['read'], iat: past, exp: 'bad', jti: 'bad-exp' },
    { sub: 'human', thread: null, caps: ['read'], iat: past, exp: past + 600, jti: 3 },
  ];
  check('畸形 claims 全部返回 null 且不抛错', malformedClaims.every((claims) => verifySession(HOME, signClaims(HOME, claims)) === null));

  const tampered = issued.token.slice(0, -3) + 'AAA';
  const tamperUse = await fetch(URL_BASE + '/v1/agents', { headers: { Authorization: 'Bearer ' + tampered } });
  check('篡改签名 401', tamperUse.status === 401, tamperUse.status);

  const wrongSub = await fetch(URL_BASE + '/v1/threads', { headers: S });
  check('会话令牌可读线程列表', wrongSub.status === 200, wrongSub.status);

  console.log('5) secret 文件权限');
  const st = statSync(join(HOME, 'session-secret'));
  check('session-secret 存在且权限 0600', (st.mode & 0o777) === 0o600, (st.mode & 0o777).toString(8));

  } finally {
    try { store?.db.close(); } finally {
      await stopHub(serve);
      rmSync(HOME, { recursive: true, force: true });
    }
  }
  console.log(failures === 0 ? '\nsession-smoke: 全部通过' : '\nsession-smoke: ' + failures + ' 项失败');
  process.exitCode = failures === 0 ? 0 : 1;
}

main().catch((err) => { console.error(err); process.exitCode = 1; });
