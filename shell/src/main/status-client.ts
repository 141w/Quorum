/**
 * StatusClient —— 壳与 quorum-status（Go sidecar）之间的唯一通道。
 *
 * 与 HubClient 同构：只走 HTTP，REST 取快照 / SSE 取增量，token 只在 main 进程。
 * 额外职责：spawn + supervise 那个 Go 二进制（壳是桌面入口，由它托管）。
 *
 * 配置单一来源（设计稿 §2）：壳**不解析** URL/token，只原样透传进程环境 +
 * 保证 AGENT_HUB_HOME 有值 + 传入探测到的空闲端口。Go 自己读 hub.json 并
 * poll mtime 热更新，所以 hub 换端口/换 token 时壳零参与。
 *
 * 二进制缺失 = 状态特性静默关闭（available=false），不报错、不影响既有功能。
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:net';
import { resolveHubHome } from './hub-home';

/** 与 cmd/quorum-status/status/model.go 一一对应（schema_version = 1）。 */
export interface StatusAgent {
  id: string;
  display_name: string;
  runtime: string;
  role: string;
  wake_mode: string;
  state: 'busy' | 'waiting' | 'failed' | 'done' | 'idle';
  state_since: string;
  open_threads: number;
  waiting_on_you: boolean;
  last_thread_title: string | null;
  last_event_age_s: number | null;
}

export interface StatusAttentionItem {
  kind: 'pending_manual' | 'failed_thread' | 'quorum_error';
  thread_id: string;
  title: string;
  from: string;
  to: string;
  age_s: number;
  detail: string;
}

export interface StatusSnapshot {
  schema_version: number;
  generated_at: string;
  listen: string;
  version: string;
  hub: {
    online: boolean;
    base_url: string;
    home: string;
    quorum_enabled: boolean;
    quorum_running: boolean;
    open_threads: number;
    dispatches_last_hour: number;
    last_review_at: string | null;
    last_error: string | null;
  };
  agents: StatusAgent[];
  attention: StatusAttentionItem[];
  stats: { open: number; completed: number; failed: number; pending_manual: number };
  /**
   * 群聊频道消息（Go 状态服务 upstream 直出，snake_case）。
   * TS 侧此前未声明，导致 web 层拿不到真实群聊、只能回落 MOCK。
   */
  group_messages?: { id: string; from: string; text: string; createdAt: string }[];
  threads?: { id: string; from_agent?: string; to_agent?: string; status?: string; hop?: number; title?: string }[];
}

export interface StatusEvent {
  seq: number;
  ts: string;
  kind: string;
  agent_id?: string;
  thread_id?: string;
  detail: Record<string, unknown>;
}

/** 推给 renderer 的服务可用性。available=false 时 UI 回落到既有 busy 派生。 */
export interface StatusServiceState {
  available: boolean;
  online: boolean;
  version: string | null;
  expectedVersion: string | null;
  listen: string | null;
  warning: string | null;
  error: string | null;
}

interface StatusClientOptions {
  onEvent: (ev: StatusEvent) => void;
  onState: (state: StatusServiceState) => void;
  /** 复用 HubClient 已解析的 human token，不新增解析逻辑（设计稿 §5.1）。 */
  getToken: () => string;
}

const MAX_RESTARTS = 5;
const PORT_RANGE_START = 7677;
const PORT_RANGE_END = 7687;

export class StatusClient {
  private child: ChildProcess | null = null;
  private closed = false;
  private restarts = 0;
  private port = 0;
  private binary = '';
  private expectedVersion: string | null = null;
  private stopController = new AbortController();
  /** 单飞 stop：重入调用共用同一个 Promise，避免双 stop 竞态漏杀子进程。 */
  private stopPromise: Promise<void> | null = null;
  private runPromise: Promise<void> | null = null;
  private lastSeq = 0;
  private state: StatusServiceState = {
    available: false,
    online: false,
    version: null,
    expectedVersion: null,
    listen: null,
    warning: null,
    error: null,
  };

  constructor(private readonly opts: StatusClientOptions) {}

  /** 启动：定位二进制 → 探端口 → spawn → 等 ready → 拉快照 → 连 SSE。 */
  start(): void {
    if (this.runPromise) return;
    this.closed = false;
    this.stopController = new AbortController();

    const located = locateBinary();
    if (!located) {
      // 静默降级：没构建 Go 二进制的机器上状态条不出现，其余功能照常。
      this.setState({ available: false, online: false, error: null });
      return;
    }
    this.binary = located.binary;
    this.expectedVersion = located.version;
    this.setState({ available: true, expectedVersion: located.version });

    this.runPromise = this.supervise().catch((err) => {
      this.setState({ online: false, error: messageOf(err) });
    });
  }

  /**
   * 停止服务。单飞幂等：多次调用共用同一个 Promise。
   * 原来第二次调用会因为 this.child 已被置 null 而跳过 terminate，
   * 导致 quit 时子进程残留成孤儿（PPID=1）。
   */
  async stop(): Promise<void> {
    if (this.stopPromise) return this.stopPromise;
    this.stopPromise = this.doStop();
    return this.stopPromise;
  }

  private async doStop(): Promise<void> {
    this.closed = true;
    this.stopController.abort();
    const child = this.child;
    if (child) {
      // 先等子进程真的死掉，再清引用；否则重入调用会以为「已经没有子进程」。
      await terminate(child);
      this.child = null;
    }
    const running = this.runPromise;
    this.runPromise = null;
    if (running) {
      try { await running; } catch { /* 已在内部处理 */ }
    }
    this.setState({ online: false });
  }

  getState(): StatusServiceState {
    return { ...this.state };
  }

  /** 拉全量快照。服务不可用时返回 null，让 renderer 走回落而不是报错。 */
  async snapshot(): Promise<StatusSnapshot | null> {
    if (!this.state.available || !this.port) return null;
    try {
      const snap = await this.request<StatusSnapshot>('/v1/status/snapshot');
      this.setState({ online: true, version: snap.version, listen: snap.listen, error: null });
      this.checkVersion(snap.version);
      return snap;
    } catch (err) {
      this.setState({ online: false, error: messageOf(err) });
      return null;
    }
  }

  // ---------------------------------------------------------------- 内部

  /** supervise：意外退出 → 退避重启（1s→10s），最多 5 次后放弃并推 warning。 */
  private async supervise(): Promise<void> {
    let backoff = 1000;
    while (!this.closed) {
      const outcome = await this.spawnOnce();
      if (this.closed) return;

      this.setState({ online: false });
      if (outcome.healthy) {
        // 曾经健康过：这是一次偶发掉线，不该累积到"配置错误"的上限里。
        this.restarts = 0;
        backoff = 1000;
      } else {
        this.restarts++;
        if (this.restarts > MAX_RESTARTS) {
          this.setState({
            available: false,
            warning: '状态服务连续启动失败 ' + MAX_RESTARTS + ' 次，已停止重启（' + outcome.detail + '）',
          });
          return;
        }
        backoff = Math.min(10_000, backoff * 2);
      }
      this.setState({ error: outcome.detail });
      await sleep(backoff, this.stopController.signal);
    }
  }

  /** 起一次进程并守着它。resolve 于进程退出，或 stop 时。 */
  private async spawnOnce(): Promise<{ healthy: boolean; detail: string }> {
    this.port = await probePort();
    if (!this.port) return { healthy: false, detail: '7677-7687 全部被占用' };

    const env: Record<string, string> = {};
    for (const [k, v] of Object.entries(process.env)) {
      if (typeof v === 'string') env[k] = v;
    }
    // 只兜底 HOME 与端口；URL/token 一律由 Go 自读 hub.json（单一来源）。
    // Finder 启动没有 AGENT_HUB_HOME：与 HubClient 用同一套发现逻辑。
    if (!env.AGENT_HUB_HOME) env.AGENT_HUB_HOME = resolveHubHome();
    env.QUORUM_STATUS_PORT = String(this.port);
    // 插件 node 入口的受控 Node 路径：优先用壳内置 Node（Electron + ELECTRON_RUN_AS_NODE）。
    if (!env.QUORUM_PLUGIN_NODE_BIN) env.QUORUM_PLUGIN_NODE_BIN = process.execPath;
    // 显式告诉 Go 侧「这个 Node 是 Electron」：打包后二进制名是 Quorum，
    // 靠名字猜会漏，插件就会弹出 GUI 窗口。
    if (!env.QUORUM_PLUGIN_NODE_IS_ELECTRON) env.QUORUM_PLUGIN_NODE_IS_ELECTRON = '1';

    let stderrTail = '';
    // stdin 必须是 pipe：主进程崩溃或被 SIGKILL 时内核会关闭写端，
    // Go 侧读到 EOF 自杀，不会留下 PPID=1 的孤儿。
    // spawn 之前先看停止信号：doStop() 可能在 probePort() 的 await 期间就跑完了，
    // 那时 child 还是 null，它杀不到东西；这里再 spawn 就会留下一个没人管的子进程。
    if (this.closed || this.stopController.signal.aborted) {
      return { healthy: false, detail: '已停止，未启动' };
    }
    const child = spawn(this.binary, [], { env, stdio: ['pipe', 'ignore', 'pipe'] });
    this.child = child;
    this.lastSeq = 0; // 新 child 的事件序号重新开始，不能沿用上一个进程的高水位。
    // spawn 与 stop() 之间仍有极窄的竞态窗口：落进来就立刻杀掉自己。
    if (this.closed || this.stopController.signal.aborted) {
      await terminate(child);
      if (this.child === child) this.child = null;
      return { healthy: false, detail: '启动后立即停止' };
    }
    child.stderr?.on('data', (chunk: Buffer) => {
      stderrTail = (stderrTail + chunk.toString()).slice(-500);
      // Go 在传入端口被占时会静默回落到 7677..7687；日志里的 listen= 是唯一真相。
      // 不采纳它，壳会去探一个不是自己子进程的端口（多实例时直接串台）。
      const m = /listen=127\.0\.0\.1:(\d+)/.exec(stderrTail);
      if (m) this.port = Number(m[1]);
    });

    const exitPromise = new Promise<string>((resolve) => {
      child.once('error', (err) => resolve('spawn 失败：' + err.message));
      child.once('exit', (code, signal) => {
        resolve('exit=' + code + (signal ? ' signal=' + signal : '') + (stderrTail ? ' · ' + stderrTail.trim() : ''));
      });
    });

    // 进程活着期间跑客户端循环；进程一死就 abort，让 SSE 立刻退出。
    const session = new AbortController();
    const onAbort = (): void => session.abort();
    this.stopController.signal.addEventListener('abort', onAbort, { once: true });
    void exitPromise.then(() => session.abort());

    let healthy = false;
    try {
      healthy = await this.waitReady(session.signal);
      if (healthy && !this.closed) {
        await this.snapshot();
        await this.streamEvents(session.signal);
      }
    } catch (err) {
      if (!this.closed) this.setState({ error: messageOf(err) });
    } finally {
      this.stopController.signal.removeEventListener('abort', onAbort);
      session.abort();
      // 子进程还活着但这一轮已经失败（waitReady 超时 / SSE 抛错）：
      // 必须显式杀掉，否则 supervise() 会 await exitPromise 永久挂起（离线卡死）。
      if (!this.closed && this.child === child) {
        await terminate(child);
        this.child = null;
      }
    }

    if (this.closed) return { healthy, detail: '' };
    return { healthy, detail: await exitPromise };
  }

  /**
   * 等 health 的 ready 门闩：首帧快照落地前拉 snapshot 会拿到零值（v3 修订）。
   *
   * 门闩给 35s 而不是 15s：壳可能在 hub 之前起来，此时 Go 的首帧 refresh 失败，
   * 要等它自己的 30s 兜底 tick 才重试。门闩短于 30s 会让壳误判「启动失败」并
   * 反复重启 Go，把一次正常的慢启动变成 5 次重启后彻底放弃。
   */
  private async waitReady(signal: AbortSignal): Promise<boolean> {
    const deadline = Date.now() + 35_000;
    while (!signal.aborted && Date.now() < deadline) {
      try {
        const res = await fetch(this.base() + '/v1/status/health', { signal });
        if (res.ok) {
          const health = (await res.json()) as { ok?: boolean; ready?: boolean; version?: string; listen?: string };
          if (health.ok && health.ready) {
            if (typeof health.listen === 'string') {
              const m = /:([0-9]+)$/.exec(health.listen);
              if (m) this.port = Number(m[1]);
            }
            this.setState({ version: health.version ?? null, listen: health.listen ?? ('127.0.0.1:' + this.port) });
            this.checkVersion(health.version ?? null);
            return true;
          }
        }
      } catch {
        // 还没起来：继续轮询
      }
      await sleep(200, signal);
    }
    return false;
  }

  /** SSE 增量。断线即返回，由 supervise 决定是否重启进程。 */
  private async streamEvents(signal: AbortSignal): Promise<void> {
    const token = this.opts.getToken();
    if (!token) throw new Error('缺少 human token：状态服务无法鉴权');

    const res = await fetch(this.base() + '/v1/status/events', {
      headers: { Authorization: 'Bearer ' + token },
      signal,
    });
    if (res.status === 401) throw new Error('状态服务拒绝凭证（401）');
    if (!res.ok || !res.body) throw new Error('状态 SSE 连接失败：HTTP ' + res.status);

    this.setState({ online: true, error: null });
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let boundary = buffer.indexOf('\n\n');
      while (boundary >= 0) {
        this.handleFrame(buffer.slice(0, boundary));
        buffer = buffer.slice(boundary + 2);
        boundary = buffer.indexOf('\n\n');
      }
    }
  }

  private handleFrame(frame: string): void {
    const data = frame
      .split('\n')
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).trimStart())
      .join('\n');
    if (!data) return;
    try {
      const ev = JSON.parse(data) as StatusEvent;
      if (typeof ev.seq !== 'number' || typeof ev.kind !== 'string') return;
      if (ev.seq <= this.lastSeq) return; // 按 seq 去重，与 HubClient 同纪律
      this.lastSeq = ev.seq;
      this.opts.onEvent(ev);
    } catch {
      // 注释帧/心跳忽略
    }
  }

  private checkVersion(actual: string | null): void {
    if (!this.expectedVersion || !actual) return;
    if (actual !== this.expectedVersion) {
      this.setState({
        warning: '状态服务版本不匹配：期望 ' + this.expectedVersion + '，实际 ' + actual,
      });
    } else if (this.state.warning?.startsWith('状态服务版本不匹配')) {
      this.setState({ warning: null });
    }
  }

  private base(): string {
    return 'http://127.0.0.1:' + this.port;
  }

  private async request<T>(path: string, timeoutMs = 8000): Promise<T> {
    const token = this.opts.getToken();
    if (!token) throw new Error('缺少 human token：' + join(homedir(), '.agent-hub', 'hub.json'));
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), timeoutMs);
    const onStop = (): void => ac.abort();
    this.stopController.signal.addEventListener('abort', onStop, { once: true });
    try {
      const res = await fetch(this.base() + path, {
        headers: { Authorization: 'Bearer ' + token },
        signal: ac.signal,
      });
      if (!res.ok) throw new Error('状态服务 HTTP ' + res.status);
      return (await res.json()) as T;
    } finally {
      clearTimeout(timer);
      this.stopController.signal.removeEventListener('abort', onStop);
    }
  }

  private setState(patch: Partial<StatusServiceState>): void {
    let changed = false;
    for (const [key, value] of Object.entries(patch) as Array<[keyof StatusServiceState, StatusServiceState[keyof StatusServiceState]]>) {
      if (this.state[key] !== value) { changed = true; break; }
    }
    if (!changed) return;
    this.state = { ...this.state, ...patch };
    this.opts.onState(this.getState());
  }
}

/**
 * 二进制定位（双路径，照 window.ts:25-29）。
 * __dirname = shell/dist-electron/main。
 */
function locateBinary(): { binary: string; version: string | null } | null {
  const goarch = process.arch === 'arm64' ? 'arm64' : 'amd64';
  const candidates = [
    // 打包态：asar 内不可 spawn，必须在 unpacked 里
    { dir: join(process.resourcesPath ?? '', 'app.asar.unpacked', 'bin'), file: process.platform === 'win32' ? 'quorum-status.exe' : 'quorum-status' },
    // 开发态：仓库根的构建产物
    { dir: join(__dirname, '../../../dist/status'), file: 'quorum-status-darwin-' + goarch },
  ];
  // 显式指定二进制目录：冒烟用它构造「版本不匹配」「二进制缺失」两个场景，
  // 生产不设此变量。与 cli-pane 的白名单纪律一致——只接受目录，不接受命令。
  // 语义是**排他**的：指定了就只看这里，不再回落开发态路径，
  // 否则「二进制缺失」场景会被仓库里的真实产物兜住，测不出降级。
  const override = process.env.QUORUM_STATUS_BIN_DIR?.trim();
  if (override) {
    candidates.length = 0;
    candidates.push({ dir: override, file: process.platform === 'win32' ? 'quorum-status.exe' : 'quorum-status' });
    if (process.platform === 'win32') candidates.push({ dir: override, file: 'quorum-status' });
  }
  for (const c of candidates) {
    const binary = join(c.dir, c.file);
    if (!existsSync(binary)) continue;
    let version: string | null = null;
    try {
      // version.txt 首行形如 "quorum-status 0.2.0"
      const first = readFileSync(join(c.dir, 'version.txt'), 'utf8').split('\n')[0].trim();
      version = first.replace(/^quorum-status\s+/, '') || null;
    } catch {
      // 没有 version.txt 就不做版本校验，不阻断
    }
    return { binary, version };
  }
  return null;
}

/** 探一个 7677..7687 的空闲端口（范式照 src/service.ts:175-190）。 */
function probePort(): Promise<number> {
  return new Promise((resolve) => {
    let port = PORT_RANGE_START;
    const tryNext = (): void => {
      if (port > PORT_RANGE_END) return resolve(0);
      const srv = createServer();
      srv.once('error', () => { port++; tryNext(); });
      srv.listen(port, '127.0.0.1', () => {
        const got = port;
        srv.close(() => resolve(got));
      });
    };
    tryNext();
  });
}

/** SIGTERM → 等 3s → SIGKILL（设计稿 §5.1）。 */
function terminate(child: ChildProcess): Promise<void> {
  return new Promise((resolve) => {
    if (child.exitCode !== null || child.signalCode !== null) return resolve();
    const timer = setTimeout(() => {
      try { child.kill('SIGKILL'); } catch { /* already gone */ }
      resolve();
    }, 3000);
    child.once('exit', () => { clearTimeout(timer); resolve(); });
    try { child.kill('SIGTERM'); } catch { clearTimeout(timer); resolve(); }
  });
}

function messageOf(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  if (/aborted|AbortError/i.test(raw)) return '连接中断';
  if (/fetch failed|ECONNREFUSED/i.test(raw)) return '状态服务未启动或端口不可达';
  return raw;
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve();
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = (): void => { clearTimeout(timer); resolve(); };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}
