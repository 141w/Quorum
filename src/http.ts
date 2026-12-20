/**
 * HTTP 服务：REST + SSE。只监听 127.0.0.1，每个 Agent 一个 token（方案 5）。
 * 这是 Hub 与外界（MCP 垫片、CLI、将来的 Web UI）的唯一通道。
 */
import { createServer, type IncomingMessage, type ServerResponse, type Server } from 'node:http';
import { BlockList, isIP } from 'node:net';
import { statSync, existsSync, readFileSync, writeFileSync, appendFileSync, chmodSync } from 'node:fs';
import { join, dirname, extname, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { HubConfig, Agent, Runtime } from './types.js';
import { isQuorumRole } from './types.js';
import { resolveBundledDesktopCli } from './desktop-runtime.js';
import type { Store } from './store.js';
import type { Router, EventSink } from './router.js';
import type { Waker } from './waker.js';
import type { Quorum } from './quorum.js';
import type { TranscriptSyncer } from './transcript-sync.js';
import { buildDesktopDeepLink, canonicalRuntime, hasLocalLedgerSupport, isSafeProviderSessionId } from './desktop-runtime.js';
import { buildInteractiveResumeSpec } from './session-extract.js';
import { buildHandoff } from './handoff.js';
import { HUB_VERSION, loadConfig, saveConfig, makeAgent, resolveAgent, resolveCapabilities, defaultConfig, defaultQuorumConfig, defaultWakeSpec } from './config.js';
import { applyQuorumConfig, deleteQuorumProvider, listQuorumProviders, PI_HUB_PROVIDER, PI_PROVIDERS, readQuorumModelSetup, syncBrowseOff, writeQuorumModelSetup } from './quorum.js';
import { HubError } from './router.js';
import { shortId } from './util.js';
import { mcpInfoForAgent, mcpTargetForRuntime, isMcpInstalled, mcpEntryUrlConflict } from './mcp-info.js';
import { installMcp, uninstallMcp, agentMcpKey } from './installers.js';
import { isTerminalId, scanHostsAsync, scanHostsBase, type AgentCandidate } from './host-discovery.js';
import { loadTrustedPlugins, pluginWakeFor } from './plugins.js';
import { normalizeShell } from './config.js';
import { isCap, issueSession, looksLikeSessionToken, verifySession, type Cap } from './session.js';
import type { DelegateInput, Orchestrator } from './orchestration.js';
import { MCP_TOOLS, callMcpTool, requiredToolCap, taskInThreadScope, toolByName } from './mcp-tools.js';
import { auditEventId, verifyAuditBatch, withAuditIds, type AuditSignature } from './audit.js';
import { chainHash, merkleProof, merkleRoot, sha256Hex } from './audit-merkle.js';
import { signRevocations } from './revocations.js';
import { deleteRating, reviewRating, submitRating, summarizeRatings, updateRating } from './plugin-ratings.js';
import { verifyConnectorRequest, type ReplayGuard } from './connectors.js';
import { peekApproval } from './approvals.js';
import { bindReplyRef, enqueueExistingReplies } from './connector-outbound.js';

/** 一次请求的鉴权结果：静态 token → 全 cap；会话令牌 → claims.caps。 */
interface AuthContext {
  agent: Agent;
  caps: Set<Cap> | 'all';
  sessionClaims?: { sub: string; thread: string | null };
}

/** delegate_task / thread_wait 属于长耗时「直连」工具，Codex 双入口据此拆分。 */
const DIRECT_TOOLS = new Set(['delegate_task', 'thread_wait']);

/** 按 ?profile 过滤工具集；不认识的 profile 返回 null（调用方回 -32602）。 */
function filterToolsByProfile<T extends { name: string }>(tools: T[], profile: string | null): T[] | null {
  if (!profile || profile === 'full') return tools;
  if (profile === 'standard') return tools.filter((t) => !DIRECT_TOOLS.has(t.name));
  if (profile === 'direct') return tools.filter((t) => DIRECT_TOOLS.has(t.name));
  return null;
}

function hasCap(auth: AuthContext, cap: Cap): boolean {
  return auth.caps === 'all' || auth.caps.has(cap);
}

function requireCap(auth: AuthContext, cap: Cap): void {
  if (!hasCap(auth, cap)) {
    throw new HubError('当前凭证缺少 ' + cap + ' 能力（会话令牌签发时声明 capabilities）', 'cap_missing', 403);
  }
}

export interface HubServices {
  cfg: HubConfig;
  store: Store;
  router: Router;
  waker: Waker;
  orchestrator: Orchestrator;
  quorum: Quorum;
  /** 持久会话（输出回放用） */
  sessions?: import('./session-daemon.js').SessionDaemon;
  /** 桌面端共享账本增量同步器。 */
  transcriptSyncer?: TranscriptSyncer;
}

const PRIVATE_URL_NETS = new BlockList();
for (const [addr, prefix] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.168.0.0', 16], ['224.0.0.0', 4], ['240.0.0.0', 4]] as Array<[string, number]>) PRIVATE_URL_NETS.addSubnet(addr, prefix, 'ipv4');
for (const [addr, prefix] of [['::', 128], ['::1', 128], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8]] as Array<[string, number]>) PRIVATE_URL_NETS.addSubnet(addr, prefix, 'ipv6');

function threadBindingError(auth: { sessionClaims?: { thread: string | null } | null }, id: string): string | null {
  const bound = auth.sessionClaims?.thread ?? null;
  if (!bound) return null;
  return id === bound ? null : '会话令牌绑定线程 ' + bound + '，不能操作 ' + id;
}

function requireThreadBinding(auth: AuthContext, id: string): void {
  const binding = threadBindingError(auth, id);
  if (binding) throw new HubError(binding, 'thread_bound', 403);
}

function requireTaskBinding(svc: HubServices, auth: AuthContext, taskId: string): void {
  const bound = auth.sessionClaims?.thread ?? null;
  if (!bound || !taskId || !svc.store.getDelegation(taskId)) return;
  if (!taskInThreadScope(svc.store, taskId, bound)) {
    throw new HubError('会话令牌绑定线程 ' + bound + '，不能操作任务 ' + taskId, 'thread_bound', 403);
  }
}

function threadInScope(svc: HubServices, bound: string | null, threadId: string | null): boolean {
  if (!bound) return true;
  if (!threadId) return false;
  if (threadId === bound) return true;
  const seen = new Set<string>();
  let thread = svc.store.getThread(threadId);
  while (thread && !seen.has(thread.id)) {
    if (thread.id === bound) return true;
    seen.add(thread.id);
    if (!thread.parentThreadId) return false;
    thread = svc.store.getThread(thread.parentThreadId);
  }
  return false;
}

function eventInScope(
  svc: HubServices,
  bound: string | null,
  event: { threadId: string | null; detail?: Record<string, unknown> },
): boolean {
  if (!bound) return true;
  const detailThread = typeof event.detail?.threadId === 'string' ? event.detail.threadId : null;
  return threadInScope(svc, bound, event.threadId ?? detailThread);
}

/** main.ts 会直接写所有 SSE 连接；在线路级过滤绑定令牌，避免改广播器。 */
function scopeSseResponse(res: ServerResponse, svc: HubServices, bound: string | null): void {
  if (!bound) return;
  const write = res.write.bind(res);
  res.write = ((chunk: unknown, encoding?: unknown, callback?: unknown) => {
    const text = typeof chunk === 'string'
      ? chunk
      : chunk instanceof Uint8Array
        ? Buffer.from(chunk).toString(typeof encoding === 'string' ? encoding as BufferEncoding : 'utf8')
        : '';
    if (text.startsWith('data: ')) {
      try {
        const event = JSON.parse(text.slice(6)) as { threadId: string | null; detail?: Record<string, unknown> };
        if (!eventInScope(svc, bound, event)) {
          if (typeof callback === 'function') callback();
          return true;
        }
      } catch {
        if (typeof callback === 'function') callback();
        return true;
      }
    }
    return write(chunk as never, encoding as never, callback as never);
  }) as typeof res.write;
}

/** MCP/REST 共用的标识符守卫：任何线程/任务字段都不能绕过会话绑定。 */
function enforceIdentifierBindings(svc: HubServices, auth: AuthContext, args: Record<string, unknown>): void {
  const normalize = (key: string): string | undefined => {
    const value = args[key];
    if (value === undefined || value === null) return undefined;
    if (typeof value === 'string') { args[key] = value; return value; }
    if (typeof value === 'number' && Number.isFinite(value)) { const text = String(value); args[key] = text; return text; }
    throw new HubError(key + ' 必须是字符串或数字', 'invalid_identifier', 400);
  };
  for (const key of ['thread_id', 'threadId', 'parentThreadId', 'parent_thread_id']) {
    const value = normalize(key);
    if (value) requireThreadBinding(auth, value);
  }
  for (const key of ['task_id', 'taskId', 'root_task_id', 'rootTaskId']) {
    const value = normalize(key);
    if (value) requireTaskBinding(svc, auth, value);
  }
}

function enforceMcpBinding(svc: HubServices, auth: AuthContext, name: string, args: Record<string, unknown>): void {
  enforceIdentifierBindings(svc, auth, args);
  const bound = auth.sessionClaims?.thread ?? null;
  if (!bound) return;
  if (name === 'delegate_task' && !args.parentThreadId) args.parentThreadId = bound;
  if ((name === 'ask_agent' || name === 'session_bind' || name === 'session_sync_turn') && !args.thread_id) args.thread_id = bound;
  const scopedThread = args.thread_id ?? args.parentThreadId;
  if (scopedThread && args.workspace_id) {
    const thread = svc.store.getThread(String(scopedThread));
    if (!thread || String(thread.workspaceId || '') !== String(args.workspace_id)) {
      throw new HubError('会话令牌绑定线程不属于工作区 ' + String(args.workspace_id), 'thread_bound', 403);
    }
  }
}

function validWorkspaceCwd(raw: string): boolean {
  const cwd = String(raw || '').trim();
  if (!cwd || !isAbsolute(cwd) || !existsSync(cwd)) return false;
  try { return statSync(cwd).isDirectory(); } catch { return false; }
}

function isPublicHttpsUrl(raw: string): boolean {
  if (!raw || raw.length > 2048) return false;
  let u: URL;
  try { u = new URL(raw); } catch { return false; }
  if (u.protocol !== 'https:' || u.username || u.password) return false;
  const host = u.hostname.toLowerCase().replace(/\.$/, '');
  if (!host) return false;
  if (host === 'localhost' || host.endsWith('.localhost')) return false;
  if (host === 'metadata.google.internal' || host.endsWith('.internal') || host.endsWith('.local') || host.endsWith('.home.arpa')) return false;
  const h = host.startsWith('[') && host.endsWith(']') ? host.slice(1, -1) : host;
  const fam = isIP(h);
  if (fam === 4) return !PRIVATE_URL_NETS.check(h, 'ipv4');
  if (fam === 6) return !h.startsWith('::ffff:') && !PRIVATE_URL_NETS.check(h, 'ipv6');
  return true;
}

export function createHttpServer(
  svc: HubServices,
  broadcast: EventSink,
  sseClients: Set<ServerResponse>,
): { server: Server } {
  const server = createServer(async (req, res) => {
    try {
      await handle(svc, req, res, broadcast, sseClients);
    } catch (err) {
      if (err instanceof HubError) {
        sendJson(res, err.status, { error: err.message, code: err.code });
      } else {
        sendJson(res, 500, { error: String(err instanceof Error ? err.message : err) });
      }
    }
  });
  return { server };
}

async function handle(
  svc: HubServices,
  req: IncomingMessage,
  res: ServerResponse,
  broadcast: EventSink,
  sseClients: Set<ServerResponse>,
): Promise<void> {
  const url = new URL(req.url ?? '/', 'http://127.0.0.1');
  const path = url.pathname.replace(/\/+$/, '') || '/';
  void broadcast;

  // hub.json 被外部（CLI / 手改）修改时自动热重载
  maybeReload(svc);

  if (req.method === 'GET' && path === '/v1/health') {
    sendJson(res, 200, { ok: true, version: HUB_VERSION, agents: svc.cfg.agents.length });
    return;
  }

  // ---- Bot / Webhook 连接器入口：HMAC 鉴权，不用 Agent token ----
  if (req.method === 'POST' && path.startsWith('/v1/connectors/') && path.endsWith('/events')) {
    const id = path.slice('/v1/connectors/'.length, -'/events'.length);
    const connector = (svc.cfg.connectors ?? []).find((c) => c.id === id);
    if (!connector) { sendJson(res, 404, { error: '未知连接器: ' + id }); return; }
    const raw = await readRawBody(req);
    const sig = verifyConnectorRequest(connector, req.headers, raw, Date.now(), sqliteReplayGuard(svc.store));
    if (!sig.ok) { sendJson(res, sig.status, { error: sig.error }); return; }
    let payload: Record<string, unknown>;
    try { payload = JSON.parse(raw || '{}') as Record<string, unknown>; }
    catch { sendJson(res, 400, { error: '请求体不是合法 JSON' }); return; }
    const connectorAgent = resolveAgent(svc.cfg, connector.agentId);
    if (!connectorAgent) { sendJson(res, 500, { error: '连接器指向的 Agent 不存在: ' + connector.agentId }); return; }
    const action = String(payload.action ?? 'ask');
    // 出站回帖：入站显式带 reply_ref 时，记住这条线程的答复要回到哪。
    const replyRef = typeof payload.reply_ref === 'string' ? payload.reply_ref.trim() : '';
    const requestStartedAt = new Date().toISOString();
    let replyBound = false;
    const bindRef = (threadId: string) => {
      if (!replyRef) return;
      if (!connector.replyUrl) { console.warn('[agent-hub] 连接器 ' + connector.id + ' 未配置 replyUrl，reply_ref 已忽略'); return; }
      try { replyBound = bindReplyRef(svc.store, threadId, connector.id, replyRef, requestStartedAt); }
      catch (err) { throw new HubError(String((err as Error).message || err), 'reply_ref_conflict', 409); }
      if (replyBound) enqueueExistingReplies(svc.store, svc.cfg.connectors ?? [], threadId);
    };
    try {
      if (action === 'ask') {
        const to = String(payload.to ?? '').trim();
        const question = String(payload.question ?? '').trim();
        if (!to || !question) { sendJson(res, 400, { error: 'ask 需要 to 与 question' }); return; }
        const r = await svc.router.ask(connectorAgent, {
          to, question,
          context: (payload.context ?? undefined) as never,
          timeoutS: typeof payload.timeout_s === 'number' ? payload.timeout_s : undefined,
        });
        bindRef(r.threadId);
        sendJson(res, 200, { ok: true, action, thread_id: r.threadId, status: r.status, answer: r.answer, reply_bound: replyBound });
        return;
      }
      if (action === 'delegate') {
        const to = String(payload.to ?? '').trim();
        const task = String(payload.task ?? '').trim();
        if (!to || !task) { sendJson(res, 400, { error: 'delegate 需要 to 与 task' }); return; }
        const r = await svc.orchestrator.delegate(connectorAgent, {
          to, task,
          role: typeof payload.role === 'string' ? payload.role as never : undefined,
          isolation: typeof payload.isolation === 'string' ? payload.isolation as never : undefined,
          mode: payload.mode === 'wait' ? 'wait' : 'async',
          timeoutS: typeof payload.timeout_s === 'number' ? payload.timeout_s : undefined,
          clientRequestId: typeof payload.client_request_id === 'string' ? payload.client_request_id : undefined,
        });
        bindRef(r.childThreadId);
        sendJson(res, 200, { ok: true, action, task_id: r.taskId, child_thread_id: r.childThreadId, status: r.status, reply_bound: replyBound });
        return;
      }
      sendJson(res, 400, { error: '不支持的动作: ' + action + '（可用 ask / delegate）' });
    } catch (err) {
      if (err instanceof HubError) sendJson(res, err.status, { error: err.message, code: err.code });
      else sendJson(res, 500, { error: String(err instanceof Error ? err.message : err) });
    }
    return;
  }

  // ---- MCP over HTTP（JSON-RPC）：POST /mcp ----
  if (req.method === 'POST' && path === '/mcp') {
    const auth = authenticate(svc, req);
    if (!auth) {
      sendJson(res, 401, { jsonrpc: '2.0', id: null, error: { code: -32000, message: '未授权：需要有效的 Agent 令牌（Authorization: Bearer <token>）' } });
      return;
    }
    let body: { jsonrpc?: string; id?: string | number | null; method?: string; params?: Record<string, unknown> };
    try {
      body = await readJson(req) as typeof body;
    } catch {
      sendJson(res, 200, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error：请求体不是合法 JSON' } });
      return;
    }
    const id = body.id ?? null;
    const method = String(body.method ?? '');
    const reply = (result: unknown) => sendJson(res, 200, { jsonrpc: '2.0', id, result });
    const rpcError = (code: number, message: string) => sendJson(res, 200, { jsonrpc: '2.0', id, error: { code, message } });
    // 通知（无 id）：MCP 约定 202 空体
    if (id === null && method.startsWith('notifications/')) {
      res.writeHead(202);
      res.end();
      return;
    }
    if (method === 'initialize') {
      reply({ protocolVersion: '2024-11-05', serverInfo: { name: 'agent-hub', version: HUB_VERSION }, capabilities: { tools: {} } });
      return;
    }
    if (method === 'ping') { reply({}); return; }
    if (method === 'tools/list') {
      const tools = filterToolsByProfile(MCP_TOOLS, url.searchParams.get('profile'));
      if (!tools) { rpcError(-32602, '未知 MCP profile: ' + url.searchParams.get('profile')); return; }
      reply({ tools });
      return;
    }
    if (method === 'tools/call') {
      const params = (body.params ?? {}) as { name?: string; arguments?: Record<string, unknown> };
      // 只规范化一次：绑定守卫对缺省参数注入 thread_id 后，工具必须收到同一对象。
      const toolArgs: Record<string, unknown> = params.arguments ?? {};
      const name = String(params.name ?? '');
      const tool = toolByName(name);
      if (!tool) { rpcError(-32602, '未知工具: ' + name); return; }
      const profile = url.searchParams.get('profile');
      if (profile && profile !== 'full') {
        if (profile !== 'standard' && profile !== 'direct') { rpcError(-32602, '未知 MCP profile: ' + profile); return; }
        if ((profile === 'standard' && DIRECT_TOOLS.has(name)) || (profile === 'direct' && !DIRECT_TOOLS.has(name))) {
          rpcError(-32602, 'MCP profile ' + profile + ' 不允许调用 ' + name);
          return;
        }
      }
      try {
        requireCap(auth, requiredToolCap(tool, toolArgs));
        enforceMcpBinding(svc, auth, name, toolArgs);
      } catch (err) {
        rpcError(-32000, (err as HubError).message);
        return;
      }
      const out = await callMcpTool(
        { cfg: svc.cfg, store: svc.store, router: svc.router, orchestrator: svc.orchestrator, agent: auth.agent, boundThread: auth.sessionClaims?.thread ?? null },
        name,
        toolArgs,
      );
      reply({ content: [{ type: 'text', text: out.text }], ...(out.isError ? { isError: true } : {}) });
      return;
    }
    rpcError(-32601, '未知方法: ' + method);
    return;
  }

  // 静态 Web 控制台托管（访问 / 或静态资源）
  if (req.method === 'GET' && !path.startsWith('/v1/')) {
    if (serveStatic(req, res, path)) return;
  }

  // SSE 事件流（群聊直播）
  if (req.method === 'GET' && path === '/v1/events') {
    const auth = authenticate(svc, req);
    if (!auth) return sendJson(res, 401, { error: '未授权：需要有效的 Agent token' });
    try { requireCap(auth, 'read'); } catch (err) {
      return sendJson(res, (err as HubError).status, { error: (err as HubError).message, code: (err as HubError).code });
    }
    scopeSseResponse(res, svc, auth.sessionClaims?.thread ?? null);
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    });
    res.write(': connected\n\n');
    sseClients.add(res);
    req.on('close', () => sseClients.delete(res));
    return;
  }

  // ---- 审批令牌：token 本身就是凭证，不需要 Agent token ----
  if (path.startsWith('/v1/approvals/') && (req.method === 'GET' || req.method === 'POST')) {
    const token = path.slice('/v1/approvals/'.length);
    if (req.method === 'GET') {
      try { sendJson(res, 200, peekApproval(svc.store, token)); }
      catch (err) { const e = err as HubError; sendJson(res, e.status ?? 500, { error: e.message, code: e.code }); }
      return;
    }
    const body = await readJson(req);
    try {
      const out = await svc.orchestrator.redeemApproval(token, String(body.text ?? ''), String(body.by ?? 'approval'));
      sendJson(res, 200, out);
    } catch (err) {
      const e = err as HubError;
      sendJson(res, e.status ?? 500, { error: e.message, code: e.code });
    }
    return;
  }

  const auth = authenticate(svc, req);
  if (!auth) return sendJson(res, 401, { error: '未授权：需要有效的 Agent token（Authorization: Bearer <token>）' });
  const agent = auth.agent;

  // ---- 持久会话：列表 / 回放（只读，仅人类） ----
  if (req.method === 'GET' && (path === '/v1/sessions' || path.startsWith('/v1/sessions/'))) {
    requireCap(auth, 'read');
    requireHuman(agent);
    if (!svc.sessions) return sendJson(res, 503, { error: '持久会话未启用' });
    if (path === '/v1/sessions') {
      const limit = Number(url.searchParams.get('limit') ?? 50) || 50;
      sendJson(res, 200, {
        sessions: svc.sessions.list(limit).map((s) => ({
          id: s.id, threadId: s.threadId, agentId: s.agentId, taskId: s.taskId,
          startedAt: s.startedAt, timeoutS: s.timeoutS, runtimeStatus: s.runtimeStatus, outputBytes: s.outputBytes,
        })),
      });
      return;
    }
    const rest = path.slice('/v1/sessions/'.length);
    if (rest.endsWith('/output')) {
      const id = rest.slice(0, -'/output'.length);
      try {
        const offset = Number(url.searchParams.get('offset') ?? 0) || 0;
        const limit = Number(url.searchParams.get('limit') ?? 0) || undefined;
        sendJson(res, 200, { id, ...svc.sessions.output(id, offset, limit) });
      } catch (err) {
        sendJson(res, 404, { error: String(err instanceof Error ? err.message : err) });
      }
      return;
    }
    const rec = svc.sessions.list(500).find((s) => s.id === rest);
    if (!rec) return sendJson(res, 404, { error: '会话不存在: ' + rest });
    sendJson(res, 200, { session: rec });
    return;
  }

  // 审批令牌签发：人类为某个待回答任务创建一次性令牌（移动端/外部审批页用）。
  if (req.method === 'POST' && path === '/v1/approvals') {
    requireCap(auth, 'read');
    requireHuman(agent);
    const body = await readJson(req);
    enforceIdentifierBindings(svc, auth, body);
    try {
      const r = svc.orchestrator.createApproval(String(body.task_id ?? ''));
      sendJson(res, 200, r);
    } catch (err) {
      const e = err as HubError;
      sendJson(res, e.status ?? 500, { error: e.message, code: e.code });
    }
    return;
  }

  // 会话令牌签发：只认静态 Agent token。会话令牌不许再签发（杜绝逐级提权链）。
  if (req.method === 'POST' && path === '/v1/sessions') {
    if (auth.caps !== 'all') {
      return sendJson(res, 403, { error: '会话令牌不能再次签发会话令牌（请使用该 Agent 的静态 token）', code: 'forbidden' });
    }
    const body = await readJson(req);
    enforceIdentifierBindings(svc, auth, body);
    const requested: Cap[] = Array.isArray(body.capabilities) ? body.capabilities.filter((c): c is Cap => isCap(c)) : ['read'];
    const issued = issueSession(svc.cfg.home, {
      sub: agent.id,
      thread: typeof body.parentThreadId === 'string' && body.parentThreadId.trim() ? body.parentThreadId.trim() : null,
      capabilities: requested.length ? requested : ['read'],
      ttlS: typeof body.ttlS === 'number' ? body.ttlS : undefined,
    });
    sendJson(res, 201, issued);
    return;
  }

  if (req.method === 'GET' && path === '/v1/agents') {
    requireCap(auth, 'read');
    sendJson(res, 200, { agents: svc.cfg.agents.map((a) => publicAgent(a, false, svc.cfg.port)) });
    return;
  }

  // ---- 群主 Quorum（/v1/steward/* 是旧路径，保持兼容） ----
  if (req.method === 'GET' && (path === '/v1/quorum/status' || path === '/v1/steward/status')) {
    requireCap(auth, 'read');
    sendJson(res, 200, svc.quorum.status());
    return;
  }

  if (req.method === 'POST' && (path === '/v1/quorum/review' || path === '/v1/steward/review')) {
    requireCap(auth, 'orchestrate');
    requireHuman(agent);
    const body = await readJson(req);
    const reason = String(body.reason ?? 'manual');
    if (body.wait === true) {
      const result = await svc.quorum.review(reason);
      sendJson(res, result.ok ? 200 : 409, result);
    } else {
      void svc.quorum.review(reason).catch(() => { /* 已写审计事件 */ });
      sendJson(res, 202, { ok: true, started: true, reason });
    }
    return;
  }

  // ---- 本机探测（NEXT_PLAN Phase 1）：终端 + 已安装 Agent CLI ----
  if (req.method === 'GET' && path === '/v1/hosts') {
    requireCap(auth, 'read');
    requireHuman(agent);
    const scan = await scanHostsAsync(svc.cfg.shell?.defaultTerminal ?? 'warp', svc.cfg.home);
    // 已配置执行宿主的元信息（不探活，避免 HTTP 请求被 ssh 超时拖住；探活走 CLI hosts）。
    const configuredHosts = (svc.cfg.hosts ?? []).map((h) => ({
      id: h.id, kind: h.kind, target: h.target ?? null, cwd: h.cwd ?? null, displayName: h.displayName ?? h.id,
    }));
    sendJson(res, 200, { ...scan, configuredHosts });
    return;
  }

  // ---- 插件评分：提交 / 审核 / 聚合 ----
  if (req.method === 'POST' && path === '/v1/plugins/ratings') {
    requireCap(auth, 'orchestrate');
    requireHuman(agent);
    const body = await readJson(req);
    try {
      const rating = submitRating(svc.cfg.home, {
        pluginId: String(body.pluginId ?? ''),
        version: body.version ? String(body.version) : undefined,
        rating: Number(body.rating),
        comment: body.comment ? String(body.comment) : undefined,
        agentId: agent.id,
      });
      return sendJson(res, 201, { ok: true, rating });
    } catch (err) {
      return sendJson(res, 400, { error: String((err as Error)?.message || err) });
    }
  }

  if (req.method === 'GET' && path === '/v1/plugins/ratings') {
    requireCap(auth, 'read');
    requireHuman(agent);
    const pluginId = new URL(req.url ?? '/', 'http://127.0.0.1').searchParams.get('pluginId') ?? '';
    if (!pluginId) return sendJson(res, 400, { error: '需要 pluginId' });
    return sendJson(res, 200, summarizeRatings(svc.cfg.home, pluginId, false));
  }

  if (req.method === 'PATCH' && path.startsWith('/v1/plugins/ratings/')) {
    requireCap(auth, 'orchestrate');
    requireHuman(agent);
    const ratingId = decodeURIComponent(path.slice('/v1/plugins/ratings/'.length));
    const body = await readJson(req);
    try {
      const rating = updateRating(svc.cfg.home, ratingId, agent.id, { rating: Number(body.rating), comment: body.comment ? String(body.comment) : undefined });
      if (!rating) return sendJson(res, 404, { error: '评分不存在' });
      return sendJson(res, 200, { ok: true, rating });
    } catch (err) {
      const message = String((err as Error)?.message || err);
      return sendJson(res, message.includes('无权') ? 403 : 400, { error: message });
    }
  }

  if (req.method === 'DELETE' && path.startsWith('/v1/plugins/ratings/')) {
    requireCap(auth, 'orchestrate');
    requireHuman(agent);
    const ratingId = decodeURIComponent(path.slice('/v1/plugins/ratings/'.length));
    try {
      const rating = deleteRating(svc.cfg.home, ratingId, agent.id);
      if (!rating) return sendJson(res, 404, { error: '评分不存在' });
      return sendJson(res, 200, { ok: true, rating });
    } catch (err) {
      const message = String((err as Error)?.message || err);
      return sendJson(res, message.includes('无权') ? 403 : 400, { error: message });
    }
  }

  if (req.method === 'POST' && path === '/v1/plugins/ratings/review') {
    requireCap(auth, 'orchestrate');
    requireHuman(agent);
    const body = await readJson(req);
    const decision = body.decision === 'rejected' ? 'rejected' : body.decision === 'approved' ? 'approved' : null;
    if (!decision) return sendJson(res, 400, { error: 'decision 必须是 approved / rejected' });
    const rating = reviewRating(svc.cfg.home, String(body.ratingId ?? ''), decision, agent.id);
    if (!rating) return sendJson(res, 404, { error: '评分不存在' });
    return sendJson(res, 200, { ok: true, rating });
  }

  // ---- 吊销分发：插件撤回 + 密钥吊销/过期 ----
  if (req.method === 'GET' && path === '/v1/plugins/revocations') {
    requireCap(auth, 'read');
    requireHuman(agent);
    return sendJson(res, 200, signedRevocations(svc.cfg.home));
  }

  if (req.method === 'GET' && path === '/v1/plugins/revocations/stream') {
    requireCap(auth, 'read');
    requireHuman(agent);
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
    const send = (): void => {
      const state = signedRevocations(svc.cfg.home);
      res.write('event: revocations\ndata: ' + JSON.stringify({ at: new Date().toISOString(), ...state }) + '\n\n');
    };
    let last = pluginRevocationSignature(svc.cfg.home);
    send();
    const timer = setInterval(() => {
      const next = pluginRevocationSignature(svc.cfg.home);
      if (next === last) return;
      last = next;
      send();
    }, 1000);
    req.on('close', () => clearInterval(timer));
    return;
  }

  // ---- 插件审计汇聚（远程 push / 本地读取） ----
  if (req.method === 'POST' && path === '/v1/plugins/audit') {
    requireCap(auth, 'orchestrate');
    requireHuman(agent);
    const body = await readJson(req);
    const rawEvents = Array.isArray(body.events) ? body.events : [];
    if (rawEvents.length === 0) return sendJson(res, 400, { error: 'events 不能为空' });
    if (rawEvents.length > 5000) return sendJson(res, 413, { error: '单次最多 5000 条审计事件' });
    const events = withAuditIds(rawEvents as never[]);
    if (body.signature) {
      const keyB64 = String(req.headers['x-quorum-audit-key'] ?? '');
      if (!keyB64) return sendJson(res, 400, { error: '签名审计需要 X-Quorum-Audit-Key' });
      try {
        const { createPublicKey } = await import('node:crypto');
        const key = createPublicKey({ key: Buffer.from(keyB64, 'base64'), format: 'der', type: 'spki' });
        if (!verifyAuditBatch(events, body.signature as AuditSignature, key.export({ format: 'pem', type: 'spki' }).toString())) {
          return sendJson(res, 400, { error: '审计签名校验失败' });
        }
      } catch (err) {
        return sendJson(res, 400, { error: '审计签名公钥无效: ' + String((err as Error)?.message || err) });
      }
    }
    const auditPath = join(svc.cfg.home, 'plugin-audit.jsonl');
    const known = new Set<string>();
    let previousChain = '';
    let previousSeq = 0;
    try {
      if (existsSync(auditPath)) {
        for (const line of readFileSync(auditPath, 'utf8').split('\n')) {
          if (!line.trim()) continue;
          try {
            const row = JSON.parse(line) as { id?: string; seq?: number; chainHash?: string; event?: { id?: string } };
            if (row.id) known.add(row.id); else if (row.event?.id) known.add(row.event.id);
            if (typeof row.chainHash === 'string') previousChain = row.chainHash;
            if (typeof row.seq === 'number') previousSeq = Math.max(previousSeq, row.seq);
          } catch { /* 跳过坏行 */ }
        }
      }
    } catch { /* 读不到按空去重集 */ }
    const fresh = events.filter((event) => !known.has(event.id ?? auditEventId(event)));
    try {
      onAppend: {
        if (fresh.length === 0) break onAppend;
        const ids = fresh.map((event) => event.id ?? auditEventId(event));
        const batchId = sha256Hex(ids.join(':')).slice(0, 16);
        const batchRoot = merkleRoot(ids);
        const nextChain = chainHash(previousChain, batchRoot);
        const origin = String(req.headers['x-quorum-origin'] ?? '');
        const lines = fresh.map((event, index) => JSON.stringify({
          seq: previousSeq + index + 1,
          batchId,
          batchRoot,
          prevChain: previousChain,
          chainHash: nextChain,
          origin,
          receivedAt: new Date().toISOString(),
          id: ids[index],
          event,
        })).join('\n') + '\n';
        appendFileSync(auditPath, lines, { mode: 0o600 });
        chmodSync(auditPath, 0o600);
      }
    } catch (err) {
      return sendJson(res, 500, { error: '写入审计失败: ' + String((err as Error)?.message || err) });
    }
    return sendJson(res, 200, { ok: true, received: fresh.length, duplicates: events.length - fresh.length });
  }

  if (req.method === 'GET' && path === '/v1/plugins/audit/export') {
    requireCap(auth, 'read');
    requireHuman(agent);
    const since = Number(new URL(req.url ?? '/', 'http://127.0.0.1').searchParams.get('since') ?? '0');
    const auditPath = join(svc.cfg.home, 'plugin-audit.jsonl');
    const rows = [];
    try {
      if (existsSync(auditPath)) {
        for (const line of readFileSync(auditPath, 'utf8').split('\n')) {
          if (!line.trim()) continue;
          try { const row = JSON.parse(line); if ((row.seq ?? 0) > since) rows.push(row); } catch { /* skip */ }
        }
      }
    } catch (err) {
      return sendJson(res, 500, { error: String((err as Error)?.message || err) });
    }
    return sendJson(res, 200, { events: rows.slice(0, 5000), count: rows.length, head: rows.reduce((max, row) => Math.max(max, row.seq ?? 0), since) });
  }

  if (req.method === 'POST' && path === '/v1/plugins/audit/import') {
    requireCap(auth, 'orchestrate');
    requireHuman(agent);
    const body = await readJson(req);
    const rows = Array.isArray(body.rows) ? body.rows : [];
    const source = String(body.source ?? 'unknown');
    if (rows.length === 0) return sendJson(res, 400, { error: 'rows 不能为空' });
    const events = rows.map((row) => row?.event).filter((event) => event && typeof event === 'object');
    const result = appendImportedAudit(svc.cfg.home, events, source, rows[0] as Record<string, unknown> | undefined);
    return sendJson(res, 200, { ok: true, ...result });
  }

  if (req.method === 'GET' && path === '/v1/plugins/audit/proof') {
    requireCap(auth, 'read');
    requireHuman(agent);
    const query = new URL(req.url ?? '/', 'http://127.0.0.1').searchParams;
    const batchId = query.get('batchId') ?? '';
    const eventId = query.get('eventId') ?? '';
    if (!batchId || !eventId) return sendJson(res, 400, { error: '需要 batchId 与 eventId' });
    const auditPath = join(svc.cfg.home, 'plugin-audit.jsonl');
    const rows: Array<{ seq?: number; batchId?: string; batchRoot?: string; prevChain?: string; chainHash?: string; id?: string; source?: unknown; event?: { id?: string } }> = [];
    try {
      if (existsSync(auditPath)) {
        for (const line of readFileSync(auditPath, 'utf8').split('\n')) {
          if (!line.trim()) continue;
          try { rows.push(JSON.parse(line)); } catch { return sendJson(res, 200, { ok: false, error: '审计日志包含坏行' }); }
        }
      }
    } catch (err) {
      return sendJson(res, 500, { ok: false, error: String((err as Error)?.message || err) });
    }
    let batch = rows.filter((row) => row.batchId === batchId).sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0));
    let ids = batch.map((row) => row.id ?? row.event?.id ?? '');
    let index = ids.indexOf(eventId);
    if (index < 0) {
      // 跨 Hub 导入后本地 batchId 会重写；按事件 id 找到所在本地批次。
      const row = rows.find((item) => (item.id ?? item.event?.id) === eventId);
      if (row?.batchId) {
        batch = rows.filter((item) => item.batchId === row.batchId).sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0));
        ids = batch.map((item) => item.id ?? item.event?.id ?? '');
        index = ids.indexOf(eventId);
      }
    }
    if (index < 0) return sendJson(res, 404, { ok: false, error: '事件不在该批次' });
    const proof = merkleProof(ids, index);
    return sendJson(res, 200, {
      ok: true,
      batchId,
      eventId,
      leaf: eventId,
      seq: batch[index]?.seq,
      root: proof.root,
      batchRoot: batch[index]?.batchRoot,
      prevChain: batch[index]?.prevChain,
      chainHash: batch[index]?.chainHash,
      source: batch[index]?.source ?? null,
      proof: proof.steps,
    });
  }

  if (req.method === 'GET' && path === '/v1/plugins/audit/verify') {
    requireCap(auth, 'read');
    requireHuman(agent);
    const auditPath = join(svc.cfg.home, 'plugin-audit.jsonl');
    const rows: Array<{ seq?: number; batchId?: string; batchRoot?: string; prevChain?: string; chainHash?: string; id?: string; source?: unknown; event?: { id?: string } }> = [];
    try {
      if (existsSync(auditPath)) {
        for (const line of readFileSync(auditPath, 'utf8').split('\n')) {
          if (!line.trim()) continue;
          try { rows.push(JSON.parse(line)); } catch { return sendJson(res, 200, { ok: false, error: '审计日志包含坏行' }); }
        }
      }
    } catch (err) {
      return sendJson(res, 500, { ok: false, error: '读取审计失败: ' + String((err as Error)?.message || err) });
    }
    const batches = new Map<string, typeof rows>();
    for (const row of rows) {
      if (!row.batchId) continue;
      const list = batches.get(row.batchId) ?? [];
      list.push(row);
      batches.set(row.batchId, list);
    }
    let previous = '';
    let checked = 0;
    for (const [batchId, list] of batches) {
      list.sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0));
      const root = merkleRoot(list.map((row) => row.id ?? row.event?.id ?? ''));
      const expected = chainHash(previous, root);
      if (root !== list[0].batchRoot || expected !== list[0].chainHash || list[0].prevChain !== previous) {
        return sendJson(res, 200, { ok: false, error: 'Merkle 链校验失败: ' + batchId, checked });
      }
      previous = expected;
      checked += list.length;
    }
    return sendJson(res, 200, { ok: true, batches: batches.size, events: checked, head: previous });
  }

  if (req.method === 'GET' && path === '/v1/plugins/audit') {
    requireCap(auth, 'read');
    requireHuman(agent);
    const auditPath = join(svc.cfg.home, 'plugin-audit.jsonl');
    const events: unknown[] = [];
    try {
      if (existsSync(auditPath)) {
        const lines = readFileSync(auditPath, 'utf8').split('\n').filter(Boolean).slice(-1000);
        for (const line of lines) { try { events.push(JSON.parse(line)); } catch { /* 跳过坏行 */ } }
      }
    } catch { /* 读不到按空表 */ }
    return sendJson(res, 200, { events });
  }

  // ---- 已信任插件元数据（只读，供壳 / 设置页 / 外部工具消费） ----
  if (req.method === 'GET' && path === '/v1/plugins') {
    requireCap(auth, 'read');
    requireHuman(agent);
    let plugins: ReturnType<typeof loadTrustedPlugins> = [];
    try { plugins = loadTrustedPlugins(svc.cfg.home); } catch { /* 锁文件损坏 = 空表 */ }
    sendJson(res, 200, {
      plugins: plugins.map((p) => ({
        id: p.manifest.id,
        runtime: p.manifest.runtime,
        version: p.manifest.version,
        displayName: p.manifest.displayName,
        capabilities: p.manifest.capabilities,
        screenshots: (p.manifest as { screenshots?: string[] }).screenshots ?? [],
        rating: (p.manifest as { rating?: number }).rating ?? null,
        ratingCount: (p.manifest as { ratingCount?: number }).ratingCount ?? 0,
        engines: p.manifest.engines ?? {},
        probe: p.manifest.probe ?? null,
        ui: p.manifest.ui ?? {},
        native: p.manifest.native ?? {},
        detect: p.manifest.detect ?? null,
        wake: p.manifest.wake ?? null,
        permissions: p.manifest.permissions ?? {},
        overrideBuiltin: p.lock.overrideBuiltin === true,
        order: p.lock.order ?? 0,
        trusted: true,
      })),
    });
    return;
  }

  // ---- 设置页：配置补丁（shell.defaultTerminal 等；校验后落盘并热生效） ----
  if (req.method === 'PATCH' && path === '/v1/config') {
    requireCap(auth, 'orchestrate');
    requireHuman(agent);
    const body = await readJson(req);
    if (body.shell !== undefined) {
      const raw = body.shell as { defaultTerminal?: unknown };
      if (raw.defaultTerminal !== undefined && !isTerminalId(raw.defaultTerminal)) {
        sendJson(res, 400, { ok: false, error: '未知终端: ' + String(raw.defaultTerminal) + '（可用 warp / iterm2 / ghostty / wave / terminal）' });
        return;
      }
      svc.cfg.shell = normalizeShell({ defaultTerminal: raw.defaultTerminal ?? svc.cfg.shell?.defaultTerminal });
    }
    if (body.limits !== undefined) {
      const raw = body.limits as Record<string, unknown>;
      const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
      const next = { ...svc.cfg.limits } as Record<string, number>;
      const pairs: Array<[string, number, number]> = [['maxHops',1,20],['consultTimeoutS',10,600],['ratePerMin',1,120],['humanMentionRatePerMin',1,300],['budgetTokens',1000,10000000],['maxConcurrentPerAgent',1,10],['maxReplyChars',200,200000]];
      for (const [key, lo, hi] of pairs) {
        const v = num(raw[key]);
        if (v === undefined) continue;
        if (v < lo || v > hi) { sendJson(res, 400, { ok: false, error: key + ' 超出范围 ' + lo + '..' + hi }); return; }
        next[key] = Math.round(v);
      }
      svc.cfg.limits = next as typeof svc.cfg.limits;
    }
    saveConfig(svc.cfg);
    svc.router.setConfig(svc.cfg);
    sendJson(res, 200, { ok: true, shell: svc.cfg.shell, limits: svc.cfg.limits, hosts: await scanHostsAsync(svc.cfg.shell.defaultTerminal, svc.cfg.home) });
    return;
  }

  // ---- 设置页：配置读取（脱敏，不含 token） ----
  if (req.method === 'GET' && path === '/v1/config') {
    requireCap(auth, 'read');
    requireHuman(agent);
    const c = svc.cfg;
    sendJson(res, 200, {
      version: HUB_VERSION,
      port: c.port,
      host: c.host,
      home: c.home,
      shell: c.shell,
      quorum: c.quorum,
      limits: c.limits,
      agents: c.agents.map((a) => ({
        id: a.id, runtime: a.runtime, displayName: a.displayName,
        role: a.role, wakeMode: a.wakeMode, dispatchable: a.dispatchable,
        skills: a.skills, cwd: a.cwd,
        mcp: mcpInfoForAgent(a, c.port),
      })),
    });
    return;
  }

  // ---- 设置页：群主模型（基本形态 BaseURL + API Key + 模型） ----
  if (req.method === 'GET' && (path === '/v1/quorum/models' || path === '/v1/steward/models')) {
    requireCap(auth, 'read');
    requireHuman(agent);
    const setup = readQuorumModelSetup(svc.cfg);
    sendJson(res, 200, {
      options: PI_PROVIDERS.map((p) => ({ value: p.model, label: p.label + ' · ' + p.model, providerId: p.id })),
      providers: listQuorumProviders(svc.cfg),
      current: {
        providerId: setup.providerId,
        model: setup.model,
        provider: svc.cfg.quorum.provider ?? '',
        agentDir: setup.agentDir,
        baseUrl: setup.baseUrl,
        api: setup.api,
        displayName: setup.displayName,
        models: setup.models,
        // DSH Step 1：模型元数据要让 UI 能展示 name/contextWindow/maxTokens/input。
        modelDetails: setup.modelDetails,
        apiKeyMask: setup.apiKey ? '****' + setup.apiKey.slice(-4) : '',
        apiKeyEnv: setup.apiKeyEnv,
        configured: setup.configured,
      },
    });
    return;
  }

  if (req.method === 'POST' && path === '/v1/quorum/model') {
    requireCap(auth, 'orchestrate');
    requireHuman(agent);
    const body = await readJson(req);
    const providerId = String(body.providerId ?? PI_HUB_PROVIDER).trim();
    const written = writeQuorumModelSetup(svc.cfg, {
      providerId,
      baseUrl: String(body.baseUrl ?? ''),
      apiKey: String(body.apiKey ?? ''),
      apiKeyEnv: body.apiKeyEnv ? String(body.apiKeyEnv) : undefined,
      model: String(body.model ?? ''),
      api: body.api ? String(body.api) : undefined,
      displayName: body.displayName ? String(body.displayName) : undefined,
      models: Array.isArray(body.models) ? body.models.map(String) : undefined,
      contextWindow: typeof body.contextWindow === 'number' ? body.contextWindow : undefined,
      maxTokens: typeof body.maxTokens === 'number' ? body.maxTokens : undefined,
      input: Array.isArray(body.input) ? body.input.map(String) : undefined,
      modelDetails: Array.isArray(body.modelDetails)
        ? body.modelDetails.filter((m): m is Record<string, unknown> => Boolean(m) && typeof m === 'object').map((m) => ({
            id: typeof m.id === 'string' ? m.id.trim() : '',
            ...(typeof m.name === 'string' ? { name: m.name } : {}),
            ...(typeof m.contextWindow === 'number' ? { contextWindow: m.contextWindow } : {}),
            ...(typeof m.maxTokens === 'number' ? { maxTokens: m.maxTokens } : {}),
            ...(Array.isArray(m.input) ? { input: m.input.map(String) } : {}),
          })).filter((m) => m.id)
        : undefined,
    });
    if (written.error) {
      sendJson(res, 400, { ok: false, error: written.error });
      return;
    }
    // 模型与 provider 一起落进 hub.json，巡检时以 --model/--provider 传给 pi
    if (body.activate !== false) {
      svc.cfg.quorum.model = String(body.model ?? '').trim();
      svc.cfg.quorum.provider = providerId;
    }
    saveConfig(svc.cfg);
    svc.router.setConfig(svc.cfg);
    sendJson(res, 200, {
      ok: true,
      model: svc.cfg.quorum.model,
      provider: svc.cfg.quorum.provider ?? PI_HUB_PROVIDER,
      providerId,
      agentDir: written.setup.agentDir,
      status: svc.quorum.status(),
    });
    return;
  }

  if (req.method === 'DELETE' && path.startsWith('/v1/quorum/providers/')) {
    requireCap(auth, 'orchestrate');
    requireHuman(agent);
    const providerId = decodeURIComponent(path.slice('/v1/quorum/providers/'.length));
    if (!deleteQuorumProvider(svc.cfg, providerId)) return sendJson(res, 404, { ok: false, error: '提供商不存在' });
    if ((svc.cfg.quorum.provider || PI_HUB_PROVIDER) === providerId) {
      svc.cfg.quorum.provider = undefined;
      svc.cfg.quorum.model = '';
      saveConfig(svc.cfg);
      svc.router.setConfig(svc.cfg);
    }
    return sendJson(res, 200, { ok: true, deleted: providerId });
  }

  // ---- 设置页：群主配置补丁（校验后落盘并热生效） ----
  if (req.method === 'POST' && path === '/v1/quorum/config') {
    requireCap(auth, 'orchestrate');
    requireHuman(agent);
    const body = await readJson(req);
    const applied = applyQuorumConfig(svc.cfg.quorum, body);
    if (applied.error) {
      sendJson(res, 400, { ok: false, error: applied.error });
      return;
    }
    svc.cfg.quorum = applied.config;
    saveConfig(svc.cfg);
    svc.router.setConfig(svc.cfg);
    const off = syncBrowseOff(svc.cfg);
    sendJson(res, 200, {
      ok: true,
      quorum: applied.config,
      status: svc.quorum.status(),
      // 配置已保存，但 mcp.json 上的中继条目没断开：调用方要能看见这个差集
      ...(off.ok || off.skipped ? {} : { browse_sync_error: off.error }),
    });
    return;
  }

  // ---- 群聊频道 ----
  // 工作区会话：POST 发消息 → router.ask 真实 Agent；GET 取该工作区的线程与消息。
  if (path.startsWith('/v1/workspaces/') && path.endsWith('/messages') && (req.method === 'GET' || req.method === 'POST')) {
    // 能力检查必须在 getWorkspace 之前：否则弱 token 可用 404/403 差异探测 workspace 存在。
    if (req.method === 'POST') requireCap(auth, 'orchestrate');
    else requireCap(auth, 'read');
    const id = decodeURIComponent(path.slice('/v1/workspaces/'.length, -'/messages'.length));
    const workspace = svc.store.getWorkspace(id);
    if (!workspace) { sendJson(res, 404, { error: 'workspace 不存在', code: 'not_found' }); return; }
    if (req.method === 'GET') {
      const bound = auth.sessionClaims?.thread ?? null;
      const threads = svc.store.listWorkspaceThreads(id, 500).filter((thread) => threadInScope(svc, bound, thread.id));
      sendJson(res, 200, { threads });
      return;
    }
    const body = await readJson(req);
    enforceIdentifierBindings(svc, auth, body);
    const text = String(body.text ?? '').trim();
    if (!text) { sendJson(res, 400, { error: 'text 不能为空', code: 'empty_text' }); return; }
    const members = workspace.agentIds
      .map((memberId) => svc.cfg.agents.find((a) => a.id === memberId))
      .filter((a): a is Agent => !!a && !isQuorumRole(a.role));
    const requested = typeof body.to === 'string' && body.to ? body.to : '';
    const target = requested
      ? members.find((a) => a.id === requested || a.runtime === requested)
      : members.find((a) => a.dispatchable) || members[0];
    if (!target) { sendJson(res, 400, { error: '工作区里没有可参与的 Agent', code: 'no_workspace_agent' }); return; }
    const boundThread = auth.sessionClaims?.thread ?? null;
    if (boundThread) {
      const bound = svc.store.getThread(boundThread);
      if (!bound || bound.workspaceId !== id || body.new_thread === true) {
        return sendJson(res, 403, { error: '会话令牌只能操作绑定线程所在工作区', code: 'thread_bound' });
      }
    }
    const result = await svc.router.ask(agent, {
      to: target.id,
      question: text,
      workspaceId: id,
      wait: body.wait !== false,
      humanMention: true,
      timeoutS: typeof body.timeout_s === 'number' ? body.timeout_s : undefined,
      cwd: workspace.cwd || undefined,
      threadId: boundThread || (body.new_thread === true ? undefined : (() => {
        const latest = svc.store.findLatestThreadForAgent(target.id, id);
        return latest && latest.workspaceId === id ? latest.id : undefined;
      })()),
    });
    sendJson(res, 200, { ...result, workspace_id: id });
    return;
  }

  // ---- workspaces：目录 + 参与 Agent 的工作区（Orca 的 worktree 卡片层） ----
  if (path === '/v1/workspaces' && req.method === 'GET') {
    requireCap(auth, 'read');
    sendJson(res, 200, { workspaces: svc.store.listWorkspaces() });
    return;
  }

  if (path === '/v1/workspaces' && req.method === 'POST') {
    requireCap(auth, 'write');
    const body = await readJson(req);
    const name = String(body.name ?? '').trim();
    if (!name) {
      sendJson(res, 400, { error: 'name 不能为空', code: 'invalid_name' });
      return;
    }
    const cwd = String(body.cwd ?? '').trim();
    if (!validWorkspaceCwd(cwd)) { sendJson(res, 400, {error: 'cwd 必须是存在的绝对目录', code: 'invalid_cwd'}); return; }
    const now = new Date().toISOString();
    const agentIds = Array.isArray(body.agent_ids) ? (body.agent_ids as unknown[]).map(String) : [];
    const invalidAgentIds = agentIds.filter((aid) => { const a = svc.cfg.agents.find((x) => x.id === aid); return !a || a.role === 'quorum'; });
    if (invalidAgentIds.length) { sendJson(res, 400, {error: 'agent_ids 含未知或 quorum Agent: ' + invalidAgentIds.join(', '), code: 'invalid_agent_ids'}); return; }
    const workspace = {
      id: shortId('ws'),
      name,
      cwd,
      agentIds,
      createdAt: now,
      updatedAt: now,
    };
    svc.store.insertWorkspace(workspace);
    sendJson(res, 201, { workspace });
    return;
  }

  if (path.startsWith('/v1/workspaces/') && (req.method === 'PATCH' || req.method === 'DELETE')) {
    requireCap(auth, 'write');
    const id = decodeURIComponent(path.slice('/v1/workspaces/'.length));
    const existing = svc.store.getWorkspace(id);
    if (!existing) {
      sendJson(res, 404, { error: 'workspace 不存在', code: 'not_found' });
      return;
    }
    if (req.method === 'DELETE') {
      svc.store.deleteWorkspace(id);
      sendJson(res, 200, { ok: true });
      return;
    }
    const body = await readJson(req);
    const patch: { name?: string; cwd?: string; agentIds?: string[]; updatedAt: string } = {
      updatedAt: new Date().toISOString(),
    };
    if (typeof body.name === 'string' && body.name.trim()) patch.name = body.name.trim();
    if (typeof body.cwd === 'string') { if (!validWorkspaceCwd(body.cwd)) { sendJson(res, 400, {error: 'cwd 必须是存在的绝对目录', code: 'invalid_cwd'}); return; } patch.cwd = body.cwd; }
    if (Array.isArray(body.agent_ids)) {
      const ids = (body.agent_ids as unknown[]).map(String);
      const invalidAgentIds = ids.filter((aid) => { const a = svc.cfg.agents.find((x) => x.id === aid); return !a || a.role === 'quorum'; });
      if (invalidAgentIds.length) { sendJson(res, 400, {error: 'agent_ids 含未知或 quorum Agent: ' + invalidAgentIds.join(', '), code: 'invalid_agent_ids'}); return; }
      patch.agentIds = ids;
    }
    svc.store.updateWorkspace(id, patch);
    sendJson(res, 200, { workspace: svc.store.getWorkspace(id) });
    return;
  }

  if (req.method === 'GET' && path === '/v1/group/messages') {
    requireCap(auth, 'read');
    const limit = Math.max(1, Math.min(500, Number(url.searchParams.get('limit') ?? 100)));
    const bound = auth.sessionClaims?.thread ?? null;
    sendJson(res, 200, {
      group_messages: svc.store.listGroupMessages(limit).filter((message) => threadInScope(svc, bound, message.threadId ?? null)),
      messages: svc.store.listRecentMessages(limit).filter((message) => threadInScope(svc, bound, message.threadId)),
    });
    return;
  }

  if (req.method === 'POST' && path === '/v1/group/messages') {
    requireCap(auth, 'write');
    const body = await readJson(req);
    enforceIdentifierBindings(svc, auth, body);
    const msg = svc.router.postGroupMessage(agent, String(body.text ?? ''), auth.sessionClaims?.thread ?? null);
    sendJson(res, 201, { message: msg });
    return;
  }

  if (req.method === 'POST' && path === '/v1/ask') {
    requireCap(auth, 'orchestrate');
    const body = await readJson(req);
    enforceIdentifierBindings(svc, auth, body);
    const boundThread = auth.sessionClaims?.thread ?? null;
    if (boundThread && !body.thread_id) body.thread_id = boundThread;
    const result = await svc.router.ask(agent, {
      to: String(body.to ?? ''),
      question: String(body.question ?? ''),
      context: body.context as Record<string, never> | undefined,
      timeoutS: typeof body.timeout_s === 'number' ? body.timeout_s : undefined,
      threadId: typeof body.thread_id === 'string' ? body.thread_id : undefined,
      wait: body.wait === false ? false : true,
    });
    sendJson(res, 200, result);
    return;
  }

  if (req.method === 'POST' && path === '/v1/reply') {
    requireCap(auth, 'submit');
    const body = await readJson(req);
    enforceIdentifierBindings(svc, auth, body);
    const r = svc.router.reply(agent, String(body.thread_id ?? ''), String(body.text ?? ''));
    sendJson(res, 200, { ...r, message_id: r.messageId });
    return;
  }

  // ---- 会话吸附 descriptor：前端点「查看 Agent」时，Hub 决定桌面/终端/网页路径与同步策略。 ----
  // ---- 原生会话接力 descriptor：命令只由服务端生成，renderer 不传 shell 字符串。 ----
  if (req.method === 'GET' && path.startsWith('/v1/threads/') && path.endsWith('/resume')) {
    requireCap(auth, 'write');
    const id = decodeURIComponent(path.slice('/v1/threads/'.length, -'/resume'.length));
    requireThreadBinding(auth, id);
    const thread = svc.store.getThread(id);
    if (!thread) { sendJson(res, 404, {supported: false, reason: '线程不存在', code: 'thread_not_found'}); return; }
    const target = svc.cfg.agents.find((a) => a.id === thread.toAgent);
    if (!target) { sendJson(res, 404, {supported: false, reason: '目标 Agent 不存在', code: 'agent_not_found'}); return; }
    const workspace = thread.workspaceId ? svc.store.getWorkspace(thread.workspaceId) : null;
    const cwd = String(thread.cwd || workspace?.cwd || target.cwd || '');
    const deny = (reason: string, code: string): void => { sendJson(res, 200, {supported: false, reason, code}); };
    if (!thread.sessionId) { deny('该线程还没有 sessionId（先让 Agent 完成一轮）', 'no_session_id'); return; }
    if (!resolveCapabilities(target).sessionResume) { deny('该运行时暂不支持原生会话续接', 'runtime_unsupported'); return; }
    if (target.dispatchable === false) { deny('该 Agent 是 manual/不可派发，无法自动接力', 'not_dispatchable'); return; }
    if (!cwd) { deny('线程没有可用工作目录', 'no_cwd'); return; }
    if (!existsSync(cwd)) { deny('工作目录不存在或不可访问: ' + cwd, 'cwd_missing'); return; }
    const spec = buildInteractiveResumeSpec(target, thread.sessionId, cwd);
    if (!spec) { deny('无法为该运行时生成 resume 命令', 'no_command'); return; }
    sendJson(res, 200, {
      supported: true,
      reason: '',
      threadId: thread.id,
      agentId: target.id,
      runtime: target.runtime,
      workspaceId: thread.workspaceId ?? null,
      cwd,
      sessionId: thread.sessionId,
      argv: [spec.command, ...spec.args],
      newTab: true,
      handoffAt: thread.handoffAt ?? null,
      warnings: ['进入原生会话后将不受 Quorum 的工具限制与预算约束'],
    });
    return;
  }

  // 确认打开后才把线程标为原生接管（读取 descriptor 不再有写副作用）。
  if (req.method === 'POST' && path.startsWith('/v1/threads/') && path.endsWith('/handoff-confirm')) {
    requireCap(auth, 'write');
    const id = decodeURIComponent(path.slice('/v1/threads/'.length, -'/handoff-confirm'.length));
    requireThreadBinding(auth, id);
    const thread = svc.store.getThread(id);
    if (!thread) { sendJson(res, 404, {error: '线程不存在', code: 'thread_not_found'}); return; }
    const at = thread.handoffAt || new Date().toISOString();
    svc.store.updateThread(id, {handoffAt: at});
    sendJson(res, 200, {ok: true, threadId: id, handoffAt: at});
    return;
  }

  if (path.startsWith('/v1/threads/') && path.endsWith('/attach') && req.method === 'POST') {
    // POST：会写 attached_at 并触发同步，避开浏览器预取/爬虫的 GET 副作用。
    requireCap(auth, 'write');
    const id = decodeURIComponent(path.slice('/v1/threads/'.length, -'/attach'.length));
    requireThreadBinding(auth, id);
    const thread = svc.store.getThread(id);
    if (!thread) { sendJson(res, 404, { error: '线程不存在', code: 'thread_not_found' }); return; }
    const target = svc.cfg.agents.find((a) => a.id === thread.toAgent);
    if (!target) { sendJson(res, 404, { error: '目标 Agent 不存在', code: 'agent_not_found' }); return; }
    const workspace = thread.workspaceId ? svc.store.getWorkspace(thread.workspaceId) : null;
    const cwd = String(thread.cwd || workspace?.cwd || target.cwd || '');
    const family = canonicalRuntime(target.runtime || target.id);
    const mcpInstalled = mcpInfoForAgent(target, svc.cfg.port)?.installed === true;
    const ledgerSupported = hasLocalLedgerSupport(target.runtime || target.id);
    const syncStrategy = ledgerSupported ? 'ledger-auto' : mcpInstalled ? 'mcp-assisted' : 'clipboard-manual';
    const surface = url.searchParams.get('surface') || (ledgerSupported || mcpInstalled ? 'desktop' : 'terminal');
    const mode = surface === 'web' ? 'web-session' : surface === 'terminal' ? 'cli-resume' : ledgerSupported || mcpInstalled ? 'desktop-hybrid' : 'desktop-manual';
    const cli = thread.sessionId ? buildInteractiveResumeSpec(target, thread.sessionId, cwd) : null;
    // web 接力需要真实 URL：优先线程已记录的 externalUrl，其次插件 native.web.url。
    const pluginWebUrl = (() => {
      try {
        const row = loadTrustedPlugins(svc.cfg.home).find((p) => p.manifest.runtime === target.runtime || p.lock.id === target.runtime || canonicalRuntime(p.manifest.runtime) === family || p.lock.id === family);
        const url = row?.lock.webUrl ?? '';
        return isPublicHttpsUrl(url) ? url : '';
      } catch { return ''; }
    })();
    const storedUrl = String(thread.externalUrl || '');
    const safeStoredUrl = isPublicHttpsUrl(storedUrl) ? storedUrl : '';
    const webUrl = surface === 'web' ? (safeStoredUrl || pluginWebUrl) : undefined;
    if (surface === 'web' && !webUrl) { sendJson(res, 409, { error: '该 Agent 没有可用的网页会话地址', code: 'no_web_session' }); return; }
    svc.store.setActiveAttachedThread(target.id, thread.id);
    const syncer = svc.transcriptSyncer;
    if (syncer && !thread.handoffAt) setImmediate(() => { try { syncer.syncThreadNow(thread.id); } catch { /* 同步失败不阻塞吸附 */ } });
    const descriptor = {
      ok: true, mode, syncStrategy, threadId: thread.id, workspaceId: thread.workspaceId ?? null,
      agentId: target.id, displayName: target.displayName, runtime: target.runtime, cwd,
      sessionId: thread.sessionId ?? null, mcpInstalled, ...(webUrl ? {webUrl} : {}),
      ...(surface === 'desktop' || surface === 'default' ? {desktop: {desktopKey: target.id, deepLink: buildDesktopDeepLink(target.runtime || target.id, thread.sessionId ?? null) ?? undefined, openCwd: Boolean(cwd)}} : {}),
      ...(cli ? {cli} : {}),
      handoffText: JSON.stringify(buildHandoff(svc.store, thread.id, 12000)),
      warnings: ['原生会话的工具权限与预算可能不受 Hub 无头闸门约束'],
    };
    sendJson(res, 200, descriptor);
    return;
  }

  if (path.startsWith('/v1/threads/') && path.endsWith('/sync-turn') && req.method === 'POST') {
    requireCap(auth, 'write');
    const id = decodeURIComponent(path.slice('/v1/threads/'.length, -'/sync-turn'.length));
    requireThreadBinding(auth, id);
    const thread = svc.store.getThread(id);
    if (!thread) { sendJson(res, 404, { error: '线程不存在', code: 'thread_not_found' }); return; }
    const body = await readJson(req);
    if (body.action === 'pull') {
      if (!svc.transcriptSyncer) { sendJson(res, 200, { ok: true, inserted: 0, sessionId: thread.sessionId ?? null }); return; }
      const r = svc.transcriptSyncer.syncThreadNow(thread.id);
      sendJson(res, 200, { ok: true, inserted: r.inserted, sessionId: r.sessionId ?? thread.sessionId ?? null, ...(r.deferred ? {deferred: true, reason: r.reason || 'ledger_too_large'} : {}) });
      return;
    }
    sendJson(res, 400, { error: '仅支持 action=pull；手动回帖请用 MCP session_sync_turn', code: 'unsupported_action' });
    return;
  }

  if (path.startsWith('/v1/threads/') && path.endsWith('/external-url') && req.method === 'PATCH') {
    requireCap(auth, 'write');
    const id = decodeURIComponent(path.slice('/v1/threads/'.length, -'/external-url'.length));
    requireThreadBinding(auth, id);
    const thread = svc.store.getThread(id);
    if (!thread) { sendJson(res, 404, { error: '线程不存在', code: 'thread_not_found' }); return; }
    const body = await readJson(req);
    const raw = String(body.url ?? '').trim();
    if (!isPublicHttpsUrl(raw)) { sendJson(res, 400, { error: '仅允许公网 HTTPS URL', code: 'invalid_url' }); return; }
    svc.store.updateThread(id, { externalUrl: raw });
    sendJson(res, 200, { ok: true, external_url: raw });
    return;
  }

  if (req.method === 'POST' && path.startsWith('/v1/threads/') && path.endsWith('/close')) {
    requireCap(auth, 'write');
    const id = decodeURIComponent(path.slice('/v1/threads/'.length, -'/close'.length));
    requireThreadBinding(auth, id);
    const body = await readJson(req);
    const r = svc.router.closeThread(agent, id, String(body.resolution ?? 'closed'));
    sendJson(res, 200, r);
    return;
  }

  if (req.method === 'POST' && path.startsWith('/v1/threads/') && path.endsWith('/cancel')) {
    requireCap(auth, 'write');
    const id = decodeURIComponent(path.slice('/v1/threads/'.length, -'/cancel'.length));
    requireThreadBinding(auth, id);
    const r = svc.router.cancelThread(agent, id);
    sendJson(res, 200, r);
    return;
  }

  if (req.method === 'GET' && path === '/v1/threads') {
    requireCap(auth, 'read');
    const limit = Number(url.searchParams.get('limit') ?? 50);
    const bound = auth.sessionClaims?.thread ?? null;
    const threads = bound ? svc.store.listThreads(limit).filter((thread) => thread.id === bound) : svc.store.listThreads(limit);
    sendJson(res, 200, { threads });
    return;
  }

  if (req.method === 'POST' && path.startsWith('/v1/threads/') && path.endsWith('/note')) {
    requireCap(auth, 'write');
    const id = decodeURIComponent(path.slice('/v1/threads/'.length, -'/note'.length));
    requireThreadBinding(auth, id);
    const body = await readJson(req);
    const r = svc.router.postNote(agent, id, String(body.text ?? ''));
    sendJson(res, 200, r);
    return;
  }

  if (req.method === 'GET' && path.startsWith('/v1/threads/')) {
    requireCap(auth, 'read');
    const id = decodeURIComponent(path.slice('/v1/threads/'.length));
    requireThreadBinding(auth, id);
    const cursor = url.searchParams.get('cursor');
    const rawLimit = Number(url.searchParams.get('limit') ?? 0);
    if (cursor !== null || Number.isFinite(rawLimit) && rawLimit > 0) {
      const page = svc.orchestrator.readThread(id, cursor, rawLimit > 0 ? rawLimit : 50);
      sendJson(res, 200, page);
      return;
    }
    let thread = svc.store.getThread(id);
    if (!thread) return sendJson(res, 404, { error: '线程不存在: ' + id });
    const rawWait = Number(url.searchParams.get('wait_s') ?? 0);
    const waitS = Number.isFinite(rawWait) ? Math.max(0, Math.min(25, rawWait)) : 0;
    if (waitS > 0 && (thread.status === 'submitted' || thread.status === 'working')) {
      let closed = false;
      req.on('close', () => { closed = true; });
      const deadline = Date.now() + waitS * 1000;
      while (!closed && Date.now() < deadline && (thread.status === 'submitted' || thread.status === 'working')) {
        await new Promise((r) => setTimeout(r, 200));
        const latest = svc.store.getThread(id);
        if (!latest) break;
        thread = latest;
      }
    }
    sendJson(res, 200, { thread, messages: svc.store.listMessages(id) });
    return;
  }

  if (req.method === 'GET' && path === '/v1/events/history') {
    requireCap(auth, 'read');
    const since = Number(url.searchParams.get('since') ?? 0);
    const bound = auth.sessionClaims?.thread ?? null;
    sendJson(res, 200, { events: svc.store.listEvents(since, 500).filter((event) => eventInScope(svc, bound, event)) });
    return;
  }

  // 急停：杀掉所有会诊实例（方案 4.7）
  if (req.method === 'POST' && path === '/v1/stop') {
    requireCap(auth, 'orchestrate');
    requireHuman(agent);
    const n = svc.waker.stopAll();
    sendJson(res, 200, { ok: true, killed: n });
    return;
  }

  // 配置热重载（CLI 改了 hub.json 后调用）
  if (req.method === 'POST' && path === '/v1/reload') {
    requireCap(auth, 'orchestrate');
    requireHuman(agent);
    svc.cfg = loadConfig(svc.cfg.home);
    svc.router.setConfig(svc.cfg);
    sendJson(res, 200, { ok: true, agents: svc.cfg.agents.length });
    return;
  }

  // 注册 Agent
  if (req.method === 'POST' && path === '/v1/agents') {
    requireCap(auth, 'orchestrate');
    requireHuman(agent);
    const body = await readJson(req);
    const id = String(body.id ?? '').trim();
    if (!/^[a-zA-Z0-9._-]+$/.test(id)) return sendJson(res, 400, { error: 'id 只能包含字母数字 . _ -' });
    if (resolveAgent(svc.cfg, id)) return sendJson(res, 409, { error: 'Agent 已存在: ' + id });
    const runtime = String(body.runtime ?? 'generic') as Runtime;
    // 桌面应用（dsh-desktop 等）没有 wake.command，注册成 consult 会让
    // 群聊 @它 时必报错。没有可执行 wake 的一律归正为 manual + 不可派发。
    // 显式 wake > 已信任插件模板 > 内置 runtime 的默认模板。
    // 少了最后一级，claude/codex/opencode/pi/dsh 这些内置 runtime 注册时
    // 会被误判为「没有可执行 wake」而被强制归正成 manual。
    const defaultRuntime = canonicalRuntime(runtime);
    const bundledDshCLI = defaultRuntime === 'dsh' && Boolean(resolveBundledDesktopCli(runtime) || resolveBundledDesktopCli(id));
    const wakeCfg = (body.wake as Agent['wake'] | undefined)
      ?? pluginWakeFor(svc.cfg.home, runtime)
      ?? defaultWakeSpec((bundledDshCLI || !/(?:^|-)desktop$/i.test(runtime) ? defaultRuntime : runtime) as Runtime);
    const hasWakableCommand = Boolean(String(wakeCfg?.command ?? '').trim());
    const requestedManual = body.wake_mode === 'manual';
    const wakeMode: Agent['wakeMode'] = requestedManual || !hasWakableCommand ? 'manual' : 'consult';
    const a = makeAgent({
      id,
      runtime,
      displayName: body.display_name ? String(body.display_name) : undefined,
      cwd: body.cwd ? String(body.cwd) : undefined,
      skills: Array.isArray(body.skills) ? (body.skills as string[]) : undefined,
      capabilities: body.capabilities as Agent['capabilities'],
      wakeMode,
      // 显式 wake 优先；否则用已信任插件的 wake 模板（仍由 makeAgent/hardenConsultWake 兜底）。
      wake: wakeCfg,
      role: body.role === 'quorum' || body.role === 'steward' ? 'quorum' : body.role === 'human' ? 'human' : 'member',
      // 没有可执行 wake 的一律不可派发，避免注册出一个「@它必失败」的成员。
      dispatchable: hasWakableCommand
        ? (typeof body.dispatchable === 'boolean' ? body.dispatchable : undefined)
        : false,
      token: body.token ? String(body.token) : undefined,
    });
    svc.cfg.agents.push(a);
    saveConfig(svc.cfg);
    svc.router.setConfig(svc.cfg);
    // F26: 注册后自动把 Hub 的 MCP 接入写进该 Agent 的运行时配置。
    // 只有 CLI 类 runtime 有对应 MCP target；桌面应用走 desk-pane，不走 MCP shim。
    let mcpResult: Record<string, unknown> = { installed: false, reason: 'runtime 无需 MCP 接入' };
    const target = mcpTargetForRuntime(runtime);
    // pi 无 installMcp 通道；桌面 runtime 无 MCP target。
    if (target && target !== 'pi') {
      try {
        // 关键：同一 runtime 的 MCP key 是共享的（如 ~/.claude.json 的 quorum）。
        // 已装则复用，绝不覆盖现有 agent 的 token。
        // F27: 按 Agent 自身 key 判断；别的 Agent 装过不影响本 Agent 新建自己的接入。
        const hubUrl = 'http://127.0.0.1:' + svc.cfg.port;
        const already = isMcpInstalled(target, 'desktop', a.id);
        if (already) {
          // 同一个 key 可能属于另一个 Hub home：静默复用会把这个 Agent 的 MCP
          // 工具调用打到别的实例（或直接 401）。地址不一致就拒绝复用并说清楚。
          const conflict = mcpEntryUrlConflict(target, 'desktop', a.id, hubUrl);
          if (conflict) {
            mcpResult = {
              installed: false, reused: false,
              error: 'MCP 键 ' + agentMcpKey(a.id) + ' 已被另一个 Hub 占用（现有地址 ' + conflict + '）。请先在目标配置里清理该条目再重试。',
            };
          } else {
            mcpResult = { installed: false, reused: true, reason: '该运行时已装 MCP，复用现有接入（不覆盖）' };
          }
        } else {
          const r = installMcp({ target, agent: a, hubUrl: 'http://127.0.0.1:' + svc.cfg.port });
          mcpResult = { installed: r.changed, file: r.file, key: r.key || (r.keys && r.keys[0]) || 'quorum', backup: r.backup, preview: r.preview };
        }
      } catch (err) {
        mcpResult = { installed: false, error: String((err as Error) && (err as Error).message || err) };
      }
    }
    sendJson(res, 201, { agent: publicAgent(a, true, svc.cfg.port), mcp: mcpResult });
    return;
  }

  if (req.method === 'DELETE' && path.startsWith('/v1/agents/')) {
    requireCap(auth, 'orchestrate');
    requireHuman(agent);
    const id = decodeURIComponent(path.slice('/v1/agents/'.length));
    const idx = svc.cfg.agents.findIndex((a) => a.id === id);
    if (idx < 0) return sendJson(res, 404, { error: 'Agent 不存在: ' + id });
    const removed = svc.cfg.agents[idx];
    svc.cfg.agents.splice(idx, 1);
    saveConfig(svc.cfg);
    svc.router.setConfig(svc.cfg);
    // F28: 删 Agent 时一并摘掉它的 MCP 接入，否则删掉后客户端配置里会留孤儿键。
    let mcpRemoved: Record<string, unknown> = { removed: false };
    const target = mcpTargetForRuntime(removed.runtime);
    if (target && target !== 'pi') {
      try {
        const r = uninstallMcp(target, undefined, undefined, removed.id);
        mcpRemoved = { removed: r.changed, file: r.file };
      } catch (err) {
        mcpRemoved = { removed: false, error: String((err as Error) && (err as Error).message || err) };
      }
    }
    sendJson(res, 200, { ok: true, mcp: mcpRemoved });
    return;
  }

  // 删除线程（不可恢复）：线程 + 消息 + 相关事件一起删
  if (req.method === 'DELETE' && path.startsWith('/v1/threads/')) {
    requireCap(auth, 'write');
    const id = decodeURIComponent(path.slice('/v1/threads/'.length));
    requireThreadBinding(auth, id);
    const r = svc.router.deleteThread(agent, id);
    sendJson(res, 200, r);
    return;
  }

  // 清空群聊频道消息（不可恢复）
  // F1: purge historical data. Explicit scope; agents/credentials/config untouched.
  if (req.method === 'POST' && path === '/v1/maintenance/purge') {
    requireCap(auth, 'orchestrate');
    requireHuman(agent);
    const body = await readJson(req);
    const scope = (body.scope ?? {}) as { messages?: unknown; threads?: unknown; delegations?: unknown; events?: unknown };
    const done: Record<string, number> = {};
    // 先杀掉运行中的实例：否则它们会在数据清空后继续写回，purge 看起来「没清干净」。
    if (scope.threads === true) {
      const aborted = svc.orchestrator.abortAll();
      done.killed = aborted.killed;
    }
    if (scope.messages === true) { const r = svc.router.clearGroupMessages(agent); done.messages = (r && typeof r.cleared === 'number') ? r.cleared : 0; }
    if (scope.threads === true) {
      // 循环删到空：单次 listThreads(1000) 的硬截断会让超过 1000 条的线程残留。
      let n = 0;
      for (;;) {
        const batch = svc.store.listThreads(500);
        if (batch.length === 0) break;
        let deleted = 0;
        for (const t of batch) { if (svc.store.deleteThread(t.id)) { n++; deleted++; } }
        if (deleted === 0) break;
      }
      done.threads = n;
    }
    if (scope.delegations === true) done.delegations = svc.store.clearDelegations();
    if (scope.events === true) done.events = svc.store.clearEvents();
    sendJson(res, 200, { ok: true, scope, done });
    return;
  }

  // 恢复出厂设置：清空全部数据 + 重置 quorum / limits / shell 段，
  // 但**保留 Agent 注册与模型凭据**——那是用户的接入资产，删了要重新配一遍。
  if (req.method === 'POST' && path === '/v1/maintenance/factory-reset') {
    requireCap(auth, 'orchestrate');
    requireHuman(agent);
    const body = await readJson(req);
    const keepAgents = body.keepAgents !== false;
    // 先杀掉运行中的实例并让旧回合过期，否则它们会在数据清空后继续写回。
    const aborted = svc.orchestrator.abortAll();
    const done: Record<string, number> = { killed: aborted.killed };
    const m = svc.router.clearGroupMessages(agent);
    done.messages = (m && typeof m.cleared === 'number') ? m.cleared : 0;
    let threads = 0;
    for (const t of svc.store.listThreads(1000)) { if (svc.store.deleteThread(t.id)) threads++; }
    done.threads = threads;
    done.delegations = svc.store.clearDelegations();
    done.events = svc.store.clearEvents();
    // 配置段回默认值；home 相关路径跟着当前 home 走。
    // 但模型接入三件套必须原样保留：凭据文件 models.json 还在原 agentDir 下，
    // 清掉 model/provider/agentDir 会让 readQuorumModelSetup 的 configured 变 false、
    // 群主变成「未配置」，与界面承诺的「凭据保留」相反。
    const prevQuorum = svc.cfg.quorum;
    const fresh = defaultQuorumConfig(svc.cfg.home);
    svc.cfg.quorum = {
      ...fresh,
      ...(prevQuorum.model ? { model: prevQuorum.model } : {}),
      ...(prevQuorum.provider ? { provider: prevQuorum.provider } : {}),
      ...(prevQuorum.agentDir ? { agentDir: prevQuorum.agentDir } : {}),
    };
    svc.cfg.shell = normalizeShell({ defaultTerminal: 'warp' });
    // 用默认值重置，但显式保留 humanMentionRatePerMin：
    // 硬编码字面量会把这个后来新增的字段一起抹掉，重置后 @成员 限流回落到代码常量。
    svc.cfg.limits = {
      ...defaultConfig(svc.cfg.home).limits,
      humanMentionRatePerMin: svc.cfg.limits.humanMentionRatePerMin,
    };
    if (!keepAgents) svc.cfg.agents = [];
    // browse 中继的 mcp.json 条目必须显式断开：只把 cfg 改回 false 会留下
    // 「开关显示关闭、只读闸门实际还开着」的不一致（见 quorum.ts 的 syncBrowseOff 不变量）。
    // 用重置前的 agentDir，否则路径已被改回默认值就写不到原目录。
    // 此时 svc.cfg.quorum 已是「默认运行参数 + 保留的 agentDir」，browse 默认关闭；
    // 直接按这份配置断开 mcp.json 条目，路径仍是用户原来的 agentDir。
    try { syncBrowseOff(svc.cfg); } catch { /* 尽力而为 */ }
    saveConfig(svc.cfg);
    sendJson(res, 200, { ok: true, done, keptAgents: keepAgents ? svc.cfg.agents.length : 0 });
    return;
  }

  if (req.method === 'POST' && path === '/v1/group/messages/clear') {
    requireCap(auth, 'write');
    const r = svc.router.clearGroupMessages(agent);
    sendJson(res, 200, r);
    return;
  }

  // ---- 编排（delegate_task / thread_send / task_status ...） ----
  if (req.method === 'POST' && path === '/v1/delegate') {
    requireCap(auth, 'orchestrate');
    const body = await readJson(req);
    enforceIdentifierBindings(svc, auth, body);
    const boundThread = auth.sessionClaims?.thread ?? null;
    if (boundThread && !body.parentThreadId) body.parentThreadId = boundThread;
    const result = await svc.orchestrator.delegate(agent, {
      to: String(body.to ?? ''),
      task: String(body.task ?? ''),
      role: body.role as DelegateInput['role'],
      isolation: body.isolation as DelegateInput['isolation'],
      outputSchema: (body.outputSchema ?? body.output_schema) as Record<string, unknown> | undefined,
      clientRequestId: typeof body.clientRequestId === 'string' ? body.clientRequestId : (typeof body.client_request_id === 'string' ? body.client_request_id : undefined),
      mode: body.mode === 'async' ? 'async' : 'wait',
      timeoutS: typeof body.timeoutS === 'number' ? body.timeoutS : (typeof body.timeout_s === 'number' ? body.timeout_s : undefined),
      parentThreadId: typeof body.parentThreadId === 'string' ? body.parentThreadId : undefined,
      host: typeof body.host === 'string' ? body.host.trim() : undefined,
    });
    sendJson(res, 200, result);
    return;
  }

  if (req.method === 'GET' && path === '/v1/tasks') {
    requireCap(auth, 'read');
    const limit = Math.max(1, Math.min(200, Number(url.searchParams.get('limit') ?? 50)));
    const bound = auth.sessionClaims?.thread ?? null;
    const delegations = svc.store.listDelegations(bound ? 1000 : limit)
      .filter((d) => !bound || taskInThreadScope(svc.store, d.id, bound))
      .slice(0, limit);
    sendJson(res, 200, { tasks: delegations.map((d) => svc.orchestrator.taskStatus(d.id)) });
    return;
  }

  if (path.startsWith('/v1/tasks/')) {
    const rest = decodeURIComponent(path.slice('/v1/tasks/'.length));
    const slash = rest.indexOf('/');
    const taskId = slash > 0 ? rest.slice(0, slash) : rest;
    const action = slash > 0 ? rest.slice(slash + 1) : '';
    requireTaskBinding(svc, auth, taskId);
    if (req.method === 'GET' && action === '') {
      requireCap(auth, 'read');
      const st = svc.orchestrator.taskStatus(taskId);
      if (!st) return sendJson(res, 404, { error: '任务不存在: ' + taskId });
      sendJson(res, 200, st);
      return;
    }
    if (action === 'cancel') {
      // 写操作必须显式 POST：否则一个 GET 链接就能取消任务（CSRF 面）。
      if (req.method !== 'POST') return sendJson(res, 405, { error: 'cancel 只接受 POST' });
      requireCap(auth, 'orchestrate');
      sendJson(res, 200, svc.orchestrator.taskCancel(taskId));
      return;
    }
    if (action === 'output') {
      if (req.method !== 'POST') return sendJson(res, 405, { error: 'output 只接受 POST' });
      requireCap(auth, 'submit');
      const body = await readJson(req);
      enforceIdentifierBindings(svc, auth, body);
      const r = svc.orchestrator.submitOutput(taskId, body.output ?? body);
      sendJson(res, r.ok ? 200 : 400, r);
      return;
    }
    if (action === 'pending') {
      if (req.method !== 'POST') return sendJson(res, 405, { error: 'pending 只接受 POST' });
      const body = await readJson(req);
      enforceIdentifierBindings(svc, auth, body);
      const act = body.action === 'respond' ? 'respond' : 'read';
      requireCap(auth, act === 'respond' ? 'submit' : 'read');
      const r = await svc.orchestrator.pendingRequest(taskId, act, typeof body.text === 'string' ? body.text : undefined, agent.id);
      sendJson(res, 200, r);
      return;
    }
    return sendJson(res, 404, { error: '未知任务动作: ' + action });
  }

  if (req.method === 'POST' && path.startsWith('/v1/threads/') && path.endsWith('/handoff')) {
    requireCap(auth, 'read');
    const id = decodeURIComponent(path.slice('/v1/threads/'.length, -'/handoff'.length));
    requireThreadBinding(auth, id);
    const budget = Number(url.searchParams.get('budget') ?? 0);
    sendJson(res, 200, svc.orchestrator.createHandoff(id, Number.isFinite(budget) && budget > 0 ? budget : undefined));
    return;
  }

  if (req.method === 'POST' && path.startsWith('/v1/threads/') && path.endsWith('/send')) {
    requireCap(auth, 'orchestrate');
    const id = decodeURIComponent(path.slice('/v1/threads/'.length, -'/send'.length));
    requireThreadBinding(auth, id);
    const body = await readJson(req);
    enforceIdentifierBindings(svc, auth, body);
    const mode = (body.sendMode ?? body.send_mode ?? body.mode ?? 'auto') as string;
    const sendMode = mode === 'queue' || mode === 'steer' || mode === 'restart' ? mode : 'auto';
    const r = await svc.orchestrator.threadSend(id, String(body.message ?? ''), sendMode, agent.id);
    sendJson(res, 200, r);
    return;
  }

  sendJson(res, 404, { error: '未知路由: ' + req.method + ' ' + path });
}

/** 配置文件 mtime 变化则重载（agent add / 手改 hub.json 立即生效） */
function maybeReload(svc: HubServices): void {
  try {
    const p = join(svc.cfg.home, 'hub.json');
    const mtime = statSync(p).mtimeMs;
    if (mtime !== svc.cfg.__mtime) {
      const fresh = loadConfig(svc.cfg.home);
      fresh.__mtime = mtime;
      svc.cfg = fresh;
      svc.router.setConfig(fresh);
    }
  } catch { /* 配置文件不存在或读取失败：保持现状 */ }
}

/**
 * 对外可见信息。token 只在注册那一刻返回一次（includeToken=true），
 * 列表与详情一律不回传——否则任何接入方一次请求即可收集全场凭证。
 * port 必传：MCP 配置里的 mcp.json 指向 http://127.0.0.1:<port>/mcp，
 * 用默认值会在非 7676 端口上生成一份接不上的配置。
 */
function appendImportedAudit(home: string, rawEvents: any[], source: string, sourceMeta?: Record<string, unknown>): { received: number; duplicates: number; conflicts: number } {
  const auditPath = join(home, 'plugin-audit.jsonl');
  const known = new Map<string, string>();
  let previousChain = '';
  let previousSeq = 0;
  try {
    if (existsSync(auditPath)) {
      for (const line of readFileSync(auditPath, 'utf8').split('\n')) {
        if (!line.trim()) continue;
        try {
          const row = JSON.parse(line);
          if (row.id) known.set(row.id, row.event ? auditEventId(row.event) : row.id); else if (row.event?.id) known.set(row.event.id, auditEventId(row.event));
          if (typeof row.chainHash === 'string') previousChain = row.chainHash;
          if (typeof row.seq === 'number') previousSeq = Math.max(previousSeq, row.seq);
        } catch { /* skip */ }
      }
    }
  } catch { /* no file */ }
  const events = withAuditIds(rawEvents);
  let conflicts = 0;
  const fresh: typeof events = [];
  for (const event of events) {
    const id = event.id ?? auditEventId(event);
    const existing = known.get(id);
    if (existing) {
      if (existing !== auditEventId(event)) conflicts++;
      continue;
    }
    known.set(id, auditEventId(event));
    fresh.push(event);
  }
  if (fresh.length === 0) return { received: 0, duplicates: events.length - conflicts, conflicts };
  const ids = fresh.map((event) => event.id ?? auditEventId(event));
  const batchId = sha256Hex(ids.join(':')).slice(0, 16);
  const batchRoot = merkleRoot(ids);
  const chainHashValue = chainHash(previousChain, batchRoot);
  const lines = fresh.map((event, index) => JSON.stringify({ seq: previousSeq + index + 1, batchId, batchRoot, prevChain: previousChain, chainHash: chainHashValue, origin: 'import:' + source, source: sourceMeta ? { hub: source, batchId: sourceMeta.batchId, batchRoot: sourceMeta.batchRoot, chainHash: sourceMeta.chainHash, origin: sourceMeta.origin } : undefined, receivedAt: new Date().toISOString(), id: ids[index], event })).join('\n') + '\n';
  appendFileSync(auditPath, lines, { mode: 0o600 });
  chmodSync(auditPath, 0o600);
  return { received: fresh.length, duplicates: events.length - fresh.length - conflicts, conflicts };
}

function signedRevocations(home: string): { schemaVersion: 1; plugins: unknown[]; keys: unknown[]; signature?: unknown } {
  const state = readPluginRevocations(home);
  const payload = { schemaVersion: 1 as const, plugins: state.plugins, keys: state.keys };
  const keyPath = process.env.QUORUM_REVOCATION_PRIVATE_KEY;
  if (keyPath) {
    try {
      return { ...payload, signature: signRevocations(payload, readFileSync(keyPath, 'utf8')) };
    } catch { /* 密钥不可读时不签 */ }
  }
  return payload;
}

function readPluginRevocations(home: string): { plugins: unknown[]; keys: unknown[] } {
  const result = { plugins: [] as unknown[], keys: [] as unknown[] };
  try {
    const cache = JSON.parse(readFileSync(join(home, 'plugins-index.json'), 'utf8')) as { verified?: boolean; index?: { revoked?: unknown[] } };
    if (cache.verified !== true) throw new Error('忽略未验证索引缓存');
    result.plugins = cache.index?.revoked ?? [];
  } catch { /* 无索引缓存 */ }
  try {
    const keyFile = JSON.parse(readFileSync(join(home, 'plugin-index-keys.json'), 'utf8')) as { keys?: Array<{ keyId?: string; revoked?: boolean; expiresAt?: string }> };
    result.keys = (keyFile.keys ?? []).filter((k) => k.revoked || (k.expiresAt && Date.parse(k.expiresAt) <= Date.now()));
  } catch { /* 无信任库 */ }
  return result;
}

function pluginRevocationSignature(home: string): string {
  const sig = (path: string): string => {
    try { const st = statSync(path); return st.mtimeMs + ':' + st.size; } catch { return '-'; }
  };
  return sig(join(home, 'plugins-index.json')) + '|' + sig(join(home, 'plugin-index-keys.json'));
}

function publicAgent(a: Agent, includeToken: boolean, port: number): Record<string, unknown> {
  return {
    id: a.id, runtime: a.runtime, display_name: a.displayName, cwd: a.cwd,
    skills: a.skills, wake_mode: a.wakeMode, role: a.role, dispatchable: a.dispatchable,
    mcp: mcpInfoForAgent(a, port),
    ...(includeToken ? { token: a.token } : {}),
  };
}

function requireHuman(agent: Agent): void {
  if (agent.role !== 'human') {
    throw new HubError('只有人类观察员（human 角色）可以执行此管理操作', 'forbidden', 403);
  }
}

function authAgent(svc: HubServices, req: IncomingMessage): Agent | undefined {
  return authenticate(svc, req)?.agent;
}

/**
 * 鉴权：先匹配静态 Agent token（全 cap），再验会话令牌（按 claims.caps）。
 * 会话令牌的 sub 必须仍是一个已注册 Agent——吊销 Agent 即吊销其会话。
 */
function authenticate(svc: HubServices, req: IncomingMessage): AuthContext | undefined {
  // 只认 Authorization 头：query 传 token 会落进访问日志与 SSE 历史，已禁用
  const h = req.headers.authorization ?? '';
  if (!h.startsWith('Bearer ')) return undefined;
  const token = h.slice(7).trim();
  if (!token) return undefined;
  if (looksLikeSessionToken(token)) {
    const claims = verifySession(svc.cfg.home, token);
    if (!claims) return undefined;
    const agent = svc.cfg.agents.find((a) => a.id === claims.sub);
    if (!agent) return undefined;
    return { agent, caps: new Set(claims.caps), sessionClaims: { sub: claims.sub, thread: claims.thread } };
  }
  const agent = svc.cfg.agents.find((a) => a.token === token);
  return agent ? { agent, caps: 'all' } : undefined;
}

// 请求体上限：没有上限时一个超大 body 就能把 Hub 内存吃光（DoS）。
const MAX_JSON_BYTES = 8 * 1024 * 1024;

/** 连接器重放缓存的 SQLite 实现：Hub 重启后仍拒绝窗口内重放。 */
function sqliteReplayGuard(store: Store): ReplayGuard {
  store.db.exec('CREATE TABLE IF NOT EXISTS connector_replays (key TEXT PRIMARY KEY, expires_at INTEGER NOT NULL)');
  return {
    has(key, nowMs) {
      const r = store.db.prepare('SELECT expires_at FROM connector_replays WHERE key = ?').get(key) as { expires_at: number } | undefined;
      if (!r) return false;
      if (Number(r.expires_at) <= nowMs) {
        store.db.prepare('DELETE FROM connector_replays WHERE key = ?').run(key);
        return false;
      }
      return true;
    },
    add(key, expiresAtMs) {
      store.db.prepare('INSERT OR REPLACE INTO connector_replays (key, expires_at) VALUES (?, ?)').run(key, expiresAtMs);
    },
  };
}

async function readRawBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const c of req) {
    const buf = c as Buffer;
    total += buf.length;
    if (total > MAX_JSON_BYTES) {
      throw new HubError('请求体超过 ' + MAX_JSON_BYTES + ' 字节上限', 'body_too_large', 413);
    }
    chunks.push(buf);
  }
  return Buffer.concat(chunks).toString('utf8');
}

async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const c of req) {
    const buf = c as Buffer;
    total += buf.length;
    if (total > MAX_JSON_BYTES) {
      throw new HubError('请求体超过 ' + MAX_JSON_BYTES + ' 字节上限', 'body_too_large', 413);
    }
    chunks.push(buf);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  try {
    return JSON.parse(raw) as Record<string, unknown>;
  } catch {
    throw new HubError('请求体不是合法 JSON', 'bad_json', 400);
  }
}

function serveStatic(req: IncomingMessage, res: ServerResponse, pathname: string): boolean {
  try {
    const here = dirname(fileURLToPath(import.meta.url));
    const candidateDirs = [
      join(here, '..', 'web'),
      join(process.cwd(), 'web'),
    ];
    const webDir = candidateDirs.find((d) => existsSync(d));
    if (!webDir) return false;

    // 入口是 React 版 app.html；omb.html 已废弃，仅作历史回落。
    const SPA_ENTRY = 'app.html';
    let targetFile = pathname === '/' ? SPA_ENTRY : pathname.replace(/^\/+/, '');
    let fullPath = join(webDir, targetFile);

    if (!existsSync(fullPath) || statSync(fullPath).isDirectory()) {
      fullPath = join(webDir, SPA_ENTRY);
      if (!existsSync(fullPath)) return false;
    }

    const ext = extname(fullPath).toLowerCase();
    const mimeMap: Record<string, string> = {
      '.html': 'text/html; charset=utf-8',
      '.css': 'text/css; charset=utf-8',
      '.js': 'application/javascript; charset=utf-8',
      '.json': 'application/json; charset=utf-8',
      '.svg': 'image/svg+xml',
      '.png': 'image/png',
      '.jpg': 'image/jpeg',
      '.ico': 'image/x-icon',
      '.ttf': 'font/ttf',
      '.otf': 'font/otf',
      '.woff': 'font/woff',
      '.woff2': 'font/woff2',
    };
    const contentType = mimeMap[ext] ?? 'application/octet-stream';
    const content = readFileSync(fullPath);

    res.writeHead(200, {
      'Content-Type': contentType,
      'Content-Length': content.length,
      'Cache-Control': 'no-cache',
    });
    res.end(content);
    return true;
  } catch {
    return false;
  }
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
}
