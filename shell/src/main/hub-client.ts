/**
 * HubClient —— 壳与 Hub 之间的唯一通道。
 *
 * 只走 HTTP：REST 用于取数/操作，SSE 用于增量。token 只在 main 进程里持有，
 * 不进入 renderer。地址与凭证按 Hub 自己的规则解析（AGENT_HUB_HOME / hub.json），
 * 不写死 7676 或某个固定 home。
 */
import { readFileSync } from 'node:fs';
import type { LookupAddress } from 'node:dns';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { resolveHubHome } from './hub-home';
// 与 web-pane / ipc 共用同一份判定，避免三处实现漂移。
import { isBlockedHost as isBlockedProbeHost, pinnedLookup, resolvePublicHost } from './host-guard';
import { homedir } from 'node:os';
import { join } from 'node:path';

export interface HubEvent {
  seq: number;
  ts: string;
  kind: string;
  threadId: string | null;
  agentId: string | null;
  detail: Record<string, unknown>;
}

export interface HubAgent {
  id: string;
  runtime: string;
  display_name: string;
  cwd: string;
  skills: string[];
  wake_mode: string;
  role: string;
  dispatchable: boolean;
  mcp?: {
    target: string;
    configFile: string;
    installed: boolean;
    shim: string;
    snippet: string;
    tokenNote: string;
  } | null;
}

export interface HubThread {
  id: string;
  fromAgent: string;
  toAgent: string;
  title: string;
  status: string;
  hop: number;
  tokensUsed: number;
  resolution: string;
  createdAt: string;
  updatedAt: string;
}

export interface ThreadResumeDescriptor {
  supported: boolean;
  reason?: string;
  code?: string;
  threadId?: string;
  agentId?: string;
  runtime?: string;
  workspaceId?: string | null;
  cwd?: string;
  sessionId?: string;
  argv?: string[];
  newTab?: boolean;
  warnings?: string[];
}

export interface ThreadAttachDescriptor {
  ok: boolean;
  mode: string;
  syncStrategy?: string;
  threadId?: string;
  workspaceId?: string | null;
  agentId?: string;
  displayName?: string;
  runtime?: string;
  cwd?: string;
  sessionId?: string | null;
  mcpInstalled?: boolean;
  desktop?: { desktopKey?: string; deepLink?: string; openCwd?: boolean };
  cli?: { command?: string; args?: string[] } | null;
  webUrl?: string;
  handoffText?: string;
  warnings?: string[];
  reason?: string;
  error?: string;
  [key: string]: unknown;
}

export interface HubMessage {
  id: string;
  threadId: string;
  from: string;
  to: string[];
  type: 'question' | 'answer' | 'note' | 'system';
  text: string;
  context: Record<string, unknown> | null;
  hop: number;
  status: string;
  createdAt: string;
}

export interface HubGroupMessage {
  id: string;
  from: string;
  text: string;
  createdAt: string;
}

export interface HubStatus {
  online: boolean;
  reconnecting: boolean;
  baseUrl: string;
  home: string;
  tokenPresent: boolean;
  lastEventSeq: number;
  error: string | null;
}

export interface HubWorkspace {
  id: string;
  name: string;
  cwd: string;
  agentIds: string[];
  createdAt: string;
  updatedAt: string;
}

export interface Snapshot {
  hub: HubStatus;
  agents: HubAgent[];
  workspaces: HubWorkspace[];
  threads: HubThread[];
  groupMessages: HubGroupMessage[];
  quorum: Record<string, unknown> | null;
  events: HubEvent[];
}

interface ResolvedConfig {
  home: string;
  baseUrl: string;
  token: string;
  tokenSource: 'env' | 'hub.json' | 'none';
}

interface HubClientOptions {
  onEvent: (ev: HubEvent) => void;
  onStatus: (status: HubStatus) => void;
}

export class HubRequestError extends Error {
  constructor(
    readonly status: number,
    readonly code: string | undefined,
    message: string,
  ) {
    super(message);
    this.name = 'HubRequestError';
  }
}

const MAX_EVENTS = 500;
const REPLAY_BATCH = 500;

function requestPinned(
  url: URL,
  addresses: LookupAddress[],
  init: { headers?: Record<string, string>; redirect: 'manual'; signal: AbortSignal },
): Promise<{ status: number; text: string }> {
  if (init.redirect !== 'manual') throw new Error('仅允许手动处理重定向');
  const transport = url.protocol === 'https:' ? httpsRequest : httpRequest;
  return new Promise((resolve, reject) => {
    const req = transport(url, {
      method: 'GET',
      headers: init.headers,
      agent: false,
      lookup: pinnedLookup(addresses),
      signal: init.signal,
    }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => chunks.push(chunk));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, text: Buffer.concat(chunks).toString('utf8') }));
      res.on('error', reject);
    });
    req.on('error', reject);
    req.end();
  });
}


/** 系统敏感变量：绝不用于模型探测，避免把宿主机密钥发给第三方。 */
// 只拦「基础设施类」密钥：这些一旦外发会波及整台机器或整个云账号。
// 不拦 OPENAI_API_KEY / ANTHROPIC_API_KEY —— 它们正是 apiKeyEnv 的常规用法，
// 拦掉会让用户在设置页没法用标准变量名（baseUrl 绑定已保证密钥只发给登记方）。
const SENSITIVE_ENV_PATTERNS = [
  /^AGENT_HUB_/, /^QUORUM_/, /^AWS_/, /^GH_/, /^GITHUB_/, /^AZURE_/,
  /^GOOGLE_APPLICATION/, /^SSH_/, /^NPM_TOKEN$/, /^DOCKER_/, /^GPG_/,
];

function isSensitiveEnvName(name: string): boolean {
  return SENSITIVE_ENV_PATTERNS.some((re) => re.test(name));
}

/** 归一化 baseUrl 用于比较（去尾斜杠、小写 host）。 */
function normalizeBaseUrl(raw: string): string {
  try {
    const u = new URL(raw.trim());
    const path = u.pathname.replace(/\/+$/, '');
    return u.protocol.toLowerCase() + '//' + u.host.toLowerCase() + path;
  } catch {
    return raw.trim().toLowerCase();
  }
}


export class HubClient {
  private cfg: ResolvedConfig = {
    home: join(homedir(), '.agent-hub'),
    baseUrl: 'http://127.0.0.1:7676',
    token: '',
    tokenSource: 'none',
  };

  private status: HubStatus = {
    online: false,
    reconnecting: false,
    baseUrl: 'http://127.0.0.1:7676',
    home: join(homedir(), '.agent-hub'),
    tokenPresent: false,
    lastEventSeq: 0,
    error: '尚未连接',
  };

  private recentEvents: HubEvent[] = [];
  private closed = false;
  private stopped = false;
  private stopController = new AbortController();
  private runPromise: Promise<void> | null = null;

  constructor(private readonly opts: HubClientOptions) {}

  start(): void {
    if (this.runPromise) return;
    this.closed = false;
    this.stopController = new AbortController();
    this.runPromise = this.loop().catch((err) => {
      this.setStatus({ online: false, reconnecting: false, error: messageOf(err) });
    });
  }

  stop(): void {
    this.closed = true;
    this.stopController.abort();
    this.setStatus({ online: false, reconnecting: false, error: '连接已关闭' });
  }

  /** 手动重连：等旧的 SSE 循环退出后再起一条，避免两条循环并存。 */
  async restart(): Promise<HubStatus> {
    this.stop();
    const previous = this.runPromise;
    this.runPromise = null;
    if (previous) {
      try {
        await previous;
      } catch {
        // 旧循环的异常已在 loop 内部处理
      }
    }
    this.start();
    return this.getStatus();
  }

  getStatus(): HubStatus {
    return { ...this.status };
  }

  /**
   * 已解析的 human token。只给 main 进程内的 StatusClient 用（同一个 token，
   * 同一套解析规则），不新增凭证面、绝不进 renderer。
   */
  getToken(): string {
    if (!this.cfg.token) this.refreshConfig();
    return this.cfg.token;
  }

  async snapshot(): Promise<Snapshot> {
    try {
      this.refreshConfig();
      const [agents, threads, group, quorum, workspaces] = await Promise.all([
        this.request<{ agents: HubAgent[] }>('/v1/agents'),
        this.request<{ threads: HubThread[] }>('/v1/threads?limit=100'),
        this.request<{ group_messages: HubGroupMessage[] }>('/v1/group/messages?limit=200'),
        this.request<Record<string, unknown>>('/v1/quorum/status'),
        this.request<{ workspaces: HubWorkspace[] }>('/v1/workspaces').catch(() => ({ workspaces: [] })),
      ]);
      this.setStatus({ online: true, reconnecting: false, error: null });
      return {
        hub: this.getStatus(),
        agents: agents.agents ?? [],
        workspaces: workspaces.workspaces ?? [],
        threads: threads.threads ?? [],
        groupMessages: group.group_messages ?? [],
        quorum,
        events: this.recentEvents.slice(),
      };
    } catch (err) {
      this.setStatus({ online: false, error: messageOf(err), reconnecting: !this.closed });
      return {
        hub: this.getStatus(),
        agents: [],
        workspaces: [],
        threads: [],
        groupMessages: [],
        quorum: null,
        events: this.recentEvents.slice(),
      };
    }
  }


  /** 工作区（目录 + 参与 Agent）：Orca worktree 卡片层在 Quorum 的等价物。 */
  /** 会话接力 descriptor：Hub 决定桌面/终端/网页路径与同步策略。 */
  async getThreadAttachDescriptor(threadId: string, surface?: 'desktop' | 'terminal' | 'web'): Promise<ThreadAttachDescriptor> {
    const q = surface ? '?surface=' + encodeURIComponent(surface) : '';
    return this.request('/v1/threads/' + encodeURIComponent(threadId) + '/attach' + q, { method: 'POST' });
  }

  async getThreadResumeDescriptor(threadId: string): Promise<ThreadResumeDescriptor> {
    return this.request('/v1/threads/' + encodeURIComponent(threadId) + '/resume');
  }

  async markThreadHandoff(threadId: string): Promise<{ok: boolean; handoffAt?: string}> {
    return this.request('/v1/threads/' + encodeURIComponent(threadId) + '/handoff-confirm', {method: 'POST', body: JSON.stringify({})});
  }

  async syncThreadTurn(threadId: string): Promise<{ok: boolean; inserted: number; sessionId?: string | null}> {
    return this.request('/v1/threads/' + encodeURIComponent(threadId) + '/sync-turn', {method: 'POST', body: JSON.stringify({action: 'pull'})});
  }

  async listWorkspaces(): Promise<HubWorkspace[]> {
    const r = await this.request<{ workspaces: HubWorkspace[] }>('/v1/workspaces');
    return r.workspaces ?? [];
  }

  /** 工作区会话：线程列表与真实发消息。 */
  async listWorkspaceThreads(id: string): Promise<HubThread[]> {
    const r = await this.request<{ threads: HubThread[] }>('/v1/workspaces/' + encodeURIComponent(id) + '/messages');
    return r.threads ?? [];
  }

  private consultTimeoutMs(): number {
    try {
      const raw = JSON.parse(readFileSync(join(this.cfg.home, 'hub.json'), 'utf8')) as {limits?: {consultTimeoutS?: number}};
      const n = Number(raw.limits?.consultTimeoutS);
      return Number.isFinite(n) && n > 0 ? Math.min(600, Math.max(1, n)) * 1000 : 120000;
    } catch { return 120000; }
  }

  async postWorkspaceMessage(id: string, input: { text: string; to?: string; wait?: boolean; new_thread?: boolean }): Promise<Record<string, unknown> & { threadId?: string }> {
    const wait = input.wait === true; // default non-blocking: request()默认8s，wait:true 由 hub.json limits.consultTimeoutS 决定
    const body: Record<string, unknown> = { text: input.text, wait };
    if (input.to) body.to = input.to;
    if (input.new_thread === true) body.new_thread = true;
    return this.request('/v1/workspaces/' + encodeURIComponent(id) + '/messages', { method: 'POST', body: JSON.stringify(body) }, wait ? this.consultTimeoutMs() : 8000);
  }

  async createWorkspace(input: { name: string; cwd?: string; agentIds?: string[] }): Promise<HubWorkspace> {
    const r = await this.request<{ workspace: HubWorkspace }>('/v1/workspaces', {
      method: 'POST',
      body: JSON.stringify({ name: input.name, cwd: input.cwd ?? '', agent_ids: input.agentIds ?? [] }),
    });
    return r.workspace;
  }

  async updateWorkspace(id: string, patch: { name?: string; cwd?: string; agentIds?: string[] }): Promise<HubWorkspace | null> {
    const body: Record<string, unknown> = {};
    if (patch.name !== undefined) body.name = patch.name;
    if (patch.cwd !== undefined) body.cwd = patch.cwd;
    if (patch.agentIds !== undefined) body.agent_ids = patch.agentIds;
    const r = await this.request<{ workspace: HubWorkspace | null }>('/v1/workspaces/' + encodeURIComponent(id), {
      method: 'PATCH',
      body: JSON.stringify(body),
    });
    return r.workspace ?? null;
  }

  async deleteWorkspace(id: string): Promise<void> {
    await this.request('/v1/workspaces/' + encodeURIComponent(id), { method: 'DELETE' });
  }

  async getThread(id: string): Promise<{ thread: HubThread; messages: HubMessage[] }> {
    return this.request('/v1/threads/' + encodeURIComponent(id));
  }

  /** 注册本机探测到的 Agent（候选列表的「添加」按钮走这条）。 */
  /** F11: persist runtime limits. */
  /** F1: purge historical data with explicit scope. */
  async purgeHistory(scope: Record<string, unknown>): Promise<Record<string, unknown>> {
    return this.request('/v1/maintenance/purge', { method: 'POST', body: JSON.stringify({ scope }) });
  }

  /** 恢复出厂：清数据 + 配置段回默认，保留 Agent 注册与凭据。 */
  async factoryReset(options: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
    return this.request('/v1/maintenance/factory-reset', { method: 'POST', body: JSON.stringify(options) });
  }

  async setLimits(patch: Record<string, unknown>): Promise<Record<string, unknown>> {
    return this.request('/v1/config', { method: 'PATCH', body: JSON.stringify({ limits: patch }) });
  }

  async addAgent(spec: Record<string, unknown>): Promise<Record<string, unknown>> {
    return this.request('/v1/agents', { method: 'POST', body: JSON.stringify(spec) });
  }

  /** F28：删除 Agent，Hub 会一并摘掉它的 MCP 接入。 */
  async removeAgent(id: string): Promise<Record<string, unknown>> {
    return this.request('/v1/agents/' + encodeURIComponent(id), { method: 'DELETE' });
  }

  async getThreads(): Promise<HubThread[]> {
    const data = await this.request<{ threads: HubThread[] }>('/v1/threads?limit=100');
    return data.threads ?? [];
  }

  async sendGroupMessage(text: string): Promise<{ message: HubGroupMessage }> {
    return this.request('/v1/group/messages', { method: 'POST', body: JSON.stringify({ text }) });
  }

  async replyThread(threadId: string, text: string): Promise<{ ok: boolean; messageId: string }> {
    return this.request('/v1/reply', {
      method: 'POST',
      body: JSON.stringify({ thread_id: threadId, text }),
    });
  }

  /** 删除线程（不可恢复）：线程 + 消息 + 相关事件一起删 */
  async deleteThread(threadId: string): Promise<{ ok: boolean; deleted: boolean }> {
    return this.request('/v1/threads/' + encodeURIComponent(threadId), { method: 'DELETE' });
  }

  /** 取消正在进行的会诊：真正杀掉子进程并标记线程为 canceled */
  async cancelThread(threadId: string): Promise<{ ok: boolean; killed: number }> {
    return this.request('/v1/threads/' + encodeURIComponent(threadId) + '/cancel', { method: 'POST' });
  }

  /** 清空群聊频道消息（不可恢复） */
  async clearGroupMessages(): Promise<{ ok: boolean; cleared: number }> {
    return this.request('/v1/group/messages/clear', { method: 'POST' });
  }

  async stopAll(): Promise<{ ok: boolean; killed: number }> {
    return this.request('/v1/stop', { method: 'POST' });
  }

  async quorumReview(): Promise<Record<string, unknown>> {
    return this.request('/v1/quorum/review', {
      method: 'POST',
      body: JSON.stringify({ reason: 'manual', wait: true }),
    }, 200_000);
  }

  /** 设置页：读取脱敏配置（不含 token） */
  async getConfig(): Promise<Record<string, unknown>> {
    return this.request('/v1/config');
  }

  /** 设置页：应用群主配置补丁 */
  async setQuorumConfig(patch: Record<string, unknown>): Promise<Record<string, unknown>> {
    return this.request('/v1/quorum/config', {
      method: 'POST',
      body: JSON.stringify(patch),
    });
  }

  /** 设置页：本机探测（终端 + 已安装 Agent CLI + 默认终端） */
  async getHosts(): Promise<Record<string, unknown>> {
    return this.request('/v1/hosts');
  }

  /** 设置页：配置补丁（shell.defaultTerminal 等） */
  async patchConfig(patch: Record<string, unknown>): Promise<Record<string, unknown>> {
    return this.request('/v1/config', {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
  }

  /** F16: 拉上游 OpenAI 兼容接口的模型清单（GET {base}/models），Key 可空。 */
  /**
   * 已登记的模型提供商密钥变量名。
   * 只认 models.json 里 provider 的 apiKeyEnv 或 apiKey 的 $REF，
   * 防止渲染进程用任意变量名把主进程环境里的秘密外发出去。
   */
  private async allowedProviderKeyEnvs(): Promise<Set<string>> {
    const names = new Set<string>();
    try {
      const data = await this.request('/v1/quorum/models') as { providers?: Array<{ apiKeyEnv?: string }> };
      for (const provider of data.providers ?? []) {
        const name = String(provider?.apiKeyEnv ?? '').trim();
        if (/^[A-Z][A-Z0-9_]*$/.test(name)) names.add(name);
      }
    } catch { /* Hub 不可用时不放行任何变量 */ }
    return names;
  }

  /**
   * 解析 provider 凭据，并绑定到它自己的 baseUrl。
   * 安全边界（渲染进程可传任意参数，绝不能成为外发跳板）：
   * 1. 变量名必须已在 models.json 登记，且登记它的 provider 的 baseUrl 与本次目标一致；
   * 2. 目标主机不得是环回/私网/链路本地（169.254.169.254 元数据端点）；
   * 3. 不跟随重定向（Authorization 不能被 302 带到别的主机）。
   */
  private async resolveProviderKey(baseUrl: string, apiKey: string): Promise<string> {
    // 主机校验对「明文 key」同样适用：否则渲染层能把 key 直接发到 127.0.0.1 / 内网。
    let probeHost = '';
    try {
      probeHost = new URL(baseUrl).hostname;
    } catch {
      throw new Error('提供商地址不是合法 URL：' + baseUrl);
    }
    if (isBlockedProbeHost(probeHost)) {
      throw new Error('拒绝向环回/私网/链路本地地址发送凭据：' + baseUrl);
    }

    const envMatch = apiKey.trim().match(/^\$\{?([A-Z][A-Z0-9_]*)\}?$/);
    if (!envMatch) return apiKey;

    const envName = envMatch[1]!;
    if (isSensitiveEnvName(envName)) {
      throw new Error('环境变量 ' + envName + ' 属于系统敏感变量，禁止用于模型探测');
    }
    const registered = await this.registeredProviderBaseUrls();
    const allowedBase = registered.get(envName);
    if (!allowedBase) {
      throw new Error('环境变量 ' + envName + ' 未登记为模型提供商密钥，拒绝读取');
    }
    if (normalizeBaseUrl(allowedBase) !== normalizeBaseUrl(baseUrl)) {
      throw new Error('环境变量 ' + envName + ' 绑定的提供商地址与本次探测目标不一致，拒绝发送凭据');
    }
    const value = process.env[envName];
    if (!value) throw new Error('环境变量 ' + envName + ' 未设置');
    return value;
  }

  /** 已登记 provider 的 变量名 → baseUrl 映射。 */
  private async registeredProviderBaseUrls(): Promise<Map<string, string>> {
    const map = new Map<string, string>();
    try {
      const data = await this.request('/v1/quorum/models') as {
        providers?: Array<{ apiKeyEnv?: string; baseUrl?: string }>;
      };
      for (const p of data.providers ?? []) {
        const name = String(p?.apiKeyEnv ?? '').trim();
        const base = String(p?.baseUrl ?? '').trim();
        if (/^[A-Z][A-Z0-9_]*$/.test(name) && base) map.set(name, base);
      }
    } catch { /* Hub 不可用：不登记任何变量 */ }
    return map;
  }

  async fetchUpstreamModels(baseUrl: string, apiKey: string): Promise<string[]> {
    let base = baseUrl.trim();
    while (base.endsWith('/')) base = base.slice(0, -1);
    if (!(base.startsWith('http://') || base.startsWith('https://'))) throw new Error('BaseURL 需以 http(s):// 开头');
    const resolvedKey = await this.resolveProviderKey(base, apiKey);
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 12000);
    try {
      const target = new URL(base + '/models');
      if (target.username || target.password) throw new Error('提供商地址不能包含凭据');
      const addresses = await resolvePublicHost(target.hostname);
      const res = await requestPinned(target, addresses, {
        headers: resolvedKey ? { Authorization: 'Bearer ' + resolvedKey } : {},
        // 不跟随重定向：否则 302 能把 Authorization 带到任意主机。
        redirect: 'manual',
        signal: ac.signal,
      });
      if (res.status >= 300 && res.status < 400) {
        throw new Error('上游返回重定向（HTTP ' + res.status + '），已拒绝跟随以免凭据外泄');
      }
      if (res.status < 200 || res.status >= 300) throw new Error('HTTP ' + res.status);
      let data: { data?: Array<{ id?: string }> };
      try { data = JSON.parse(res.text) as { data?: Array<{ id?: string }> }; }
      catch { throw new Error('上游模型响应不是合法 JSON'); }
      return (Array.isArray(data.data) ? data.data : [])
        .map((m) => (m && typeof m.id === 'string' ? m.id : ''))
        .filter(Boolean);
    } finally {
      clearTimeout(timer);
    }
  }

  /** 设置页：群主模型（基本形态：BaseURL + API Key + 模型） */
  async quorumModels(): Promise<Record<string, unknown>> {
    return this.request('/v1/quorum/models');
  }

  async saveQuorumModel(input: Record<string, unknown>): Promise<Record<string, unknown>> {
    return this.request('/v1/quorum/model', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  }

  async deleteQuorumProvider(providerId: string): Promise<Record<string, unknown>> {
    return this.request('/v1/quorum/providers/' + encodeURIComponent(providerId), {
      method: 'DELETE',
    });
  }

  // ---------------------------------------------------------------- 内部

  private async loop(): Promise<void> {
    let backoff = 1000;
    while (!this.closed) {
      try {
        await this.connectOnce();
        backoff = 1000;
      } catch (err) {
        if (this.closed || this.stopped) return;
        this.setStatus({
          online: false,
          reconnecting: true,
          error: messageOf(err),
        });
      }
      await sleep(backoff, this.stopController.signal);
      backoff = Math.min(10_000, backoff * 2);
    }
  }

  private async connectOnce(): Promise<void> {
    this.refreshConfig();
    if (!this.cfg.token) {
      throw new Error('缺少 human token：请检查 ' + join(this.cfg.home, 'hub.json') + ' 或设置 AGENT_HUB_TOKEN');
    }

    const ac = new AbortController();
    const onStop = (): void => ac.abort();
    this.stopController.signal.addEventListener('abort', onStop, { once: true });

    try {
      const res = await fetch(this.cfg.baseUrl + '/v1/events', {
        headers: { Authorization: 'Bearer ' + this.cfg.token },
        signal: ac.signal,
      });
      if (res.status === 401) {
        throw new Error('Hub 拒绝凭证（401）：human token 可能已失效');
      }
      if (!res.ok || !res.body) {
        throw new Error('SSE 连接失败：HTTP ' + res.status);
      }

      this.setStatus({ online: true, reconnecting: false, error: null });

      // 先补齐断线期间漏掉的事件，再读已经打开的流（流里的内容会先缓冲）。
      await this.replayHistory();

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        let boundary = buffer.indexOf('\n\n');
        while (boundary >= 0) {
          const frame = buffer.slice(0, boundary);
          buffer = buffer.slice(boundary + 2);
          this.handleSseFrame(frame);
          boundary = buffer.indexOf('\n\n');
        }
      }

      throw new Error('SSE 连接已关闭');
    } finally {
      this.stopController.signal.removeEventListener('abort', onStop);
      ac.abort();
    }
  }

  private handleSseFrame(frame: string): void {
    const data = frame
      .split('\n')
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).trimStart())
      .join('\n');
    if (!data) return;
    try {
      const ev = JSON.parse(data) as HubEvent;
      if (typeof ev.seq === 'number' && typeof ev.kind === 'string') this.acceptEvent(ev);
    } catch {
      // 非 JSON 的注释帧/心跳直接忽略
    }
  }

  private async replayHistory(): Promise<void> {
    for (let i = 0; i < 40; i++) {
      const data = await this.request<{ events: HubEvent[] }>(
        '/v1/events/history?since=' + this.status.lastEventSeq,
      );
      const events = data.events ?? [];
      for (const ev of events) this.acceptEvent(ev);
      if (events.length < REPLAY_BATCH) return;
    }
  }

  private acceptEvent(ev: HubEvent): void {
    if (ev.seq <= this.status.lastEventSeq) return;
    this.recentEvents.push(ev);
    if (this.recentEvents.length > MAX_EVENTS) {
      this.recentEvents.splice(0, this.recentEvents.length - MAX_EVENTS);
    }
    this.opts.onEvent(ev);
    this.setStatus({ lastEventSeq: ev.seq });
  }

  private refreshConfig(): ResolvedConfig {
    // Finder 启动没有 AGENT_HUB_HOME：从 LaunchAgent plist 反查，别固定读 ~/.agent-hub。
    const home = resolveHubHome();
    let port = 7676;
    let host = '127.0.0.1';
    let fileToken = '';
    let fileFound = false;

    try {
      const raw = JSON.parse(readFileSync(join(home, 'hub.json'), 'utf8')) as {
        port?: number;
        host?: string;
        agents?: Array<{ id?: string; token?: string }>;
      };
      fileFound = true;
      if (typeof raw.port === 'number') port = raw.port;
      if (typeof raw.host === 'string') host = raw.host;
      fileToken = raw.agents?.find((a) => a.id === 'human')?.token ?? '';
    } catch {
      // 配置缺失：仍允许 AGENT_HUB_URL + AGENT_HUB_TOKEN 覆盖
    }

    const envToken = process.env.AGENT_HUB_TOKEN?.trim() ?? '';
    const token = envToken || fileToken;
    const baseUrl = (process.env.AGENT_HUB_URL?.trim() || 'http://' + host + ':' + port).replace(/\/+$/, '');

    this.cfg = {
      home,
      baseUrl,
      token,
      tokenSource: envToken ? 'env' : fileToken ? 'hub.json' : 'none',
    };

    this.status.baseUrl = baseUrl;
    this.status.home = home;
    this.status.tokenPresent = Boolean(token);
    if (!fileFound && !envToken) {
      this.status.error = '找不到 hub.json，且未设置 AGENT_HUB_TOKEN（' + home + '）';
    }
    return this.cfg;
  }

  private async request<T>(
    path: string,
    init: { method?: string; body?: string } = {},
    timeoutMs = 8000,
  ): Promise<T> {
    if (!this.cfg.token) this.refreshConfig();
    if (!this.cfg.token) {
      throw new HubRequestError(0, 'missing_token', '缺少 human token：' + join(this.cfg.home, 'hub.json'));
    }

    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), timeoutMs);
    const onStop = (): void => ac.abort();
    this.stopController.signal.addEventListener('abort', onStop, { once: true });

    try {
      const headers: Record<string, string> = {
        Authorization: 'Bearer ' + this.cfg.token,
      };
      if (init.body !== undefined) headers['Content-Type'] = 'application/json';

      const res = await fetch(this.cfg.baseUrl + path, {
        method: init.method ?? 'GET',
        headers,
        body: init.body,
        signal: ac.signal,
      });
      const text = await res.text();
      let data: unknown = null;
      if (text) {
        try {
          data = JSON.parse(text);
        } catch {
          data = text;
        }
      }
      if (!res.ok) {
        const body = (data ?? {}) as { error?: string; code?: string };
        throw new HubRequestError(
          res.status,
          body.code,
          res.status === 401
            ? 'Hub 拒绝凭证（401）：human token 可能已失效'
            : body.error || 'HTTP ' + res.status,
        );
      }
      return data as T;
    } finally {
      clearTimeout(timer);
      this.stopController.signal.removeEventListener('abort', onStop);
    }
  }

  private setStatus(patch: Partial<HubStatus>): void {
    let changed = false;
    for (const [key, value] of Object.entries(patch) as Array<[keyof HubStatus, HubStatus[keyof HubStatus]]>) {
      if (this.status[key] !== value) {
        changed = true;
        break;
      }
    }
    if (!changed) return;
    this.status = { ...this.status, ...patch };
    this.opts.onStatus(this.getStatus());
  }
}

function messageOf(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  if (/aborted|AbortError/i.test(raw)) return '连接中断';
  if (/fetch failed|ECONNREFUSED/i.test(raw)) return 'Hub 未启动或端口不可达';
  return raw;
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve();
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = (): void => {
      clearTimeout(timer);
      resolve();
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}
