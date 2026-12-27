/**
 * HubSupervisor —— 打包版 / 开发态按需拉起自带 Hub 守护进程。
 *
 * 设计边界：
 * - 若目标地址已有健康的 Hub 在运行（例如外部 `agent-hub service install`），直接复用，绝不重复启动或退出时误杀；
 * - 若用户显式把 AGENT_HUB_URL 指向非本机地址，或设了 QUORUM_NO_AUTO_HUB=1，跳过自启；
 * - 只有本进程亲手 spawn 的 Hub 子进程，才会在应用退出时 SIGTERM（3s 后 SIGKILL）清理。
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { resolveHubHome } from './hub-home';

interface ResolvedTarget {
  home: string;
  baseUrl: string;
  port: number;
  host: string;
  isLoopback: boolean;
  hasEnvUrl: boolean;
}

const DEFAULT_HOST = '127.0.0.1';
const DEFAULT_PORT = 7676;
const START_TIMEOUT_MS = 10_000;
const STOP_TIMEOUT_MS = 3_000;

function isLoopbackHost(host: string): boolean {
  const h = host.trim().toLowerCase().replace(/^\[|\]$/g, '');
  return h === '127.0.0.1' || h === 'localhost' || h === '::1';
}

function resolveTarget(): ResolvedTarget {
  const home = resolveHubHome();
  let host = DEFAULT_HOST;
  let port = DEFAULT_PORT;
  try {
    const raw = JSON.parse(readFileSync(join(home, 'hub.json'), 'utf8')) as { host?: unknown; port?: unknown };
    if (typeof raw.host === 'string' && raw.host.trim()) host = raw.host.trim();
    if (typeof raw.port === 'number' && Number.isInteger(raw.port) && raw.port > 0 && raw.port <= 65535) port = raw.port;
  } catch {
    // 干净机器尚无 hub.json：使用默认 127.0.0.1:7676，Hub 启动时会自动创建 0600 hub.json
  }
  const envUrl = process.env.AGENT_HUB_URL?.trim();
  if (envUrl) {
    try {
      const parsed = new URL(envUrl);
      host = parsed.hostname || host;
      port = parsed.port ? Number(parsed.port) : (parsed.protocol === 'https:' ? 443 : 80);
      return {
        home,
        baseUrl: envUrl.replace(/\/+$/, ''),
        port,
        host,
        isLoopback: isLoopbackHost(host),
        hasEnvUrl: true,
      };
    } catch {
      return { home, baseUrl: envUrl.replace(/\/+$/, ''), port, host, isLoopback: false, hasEnvUrl: true };
    }
  }
  return {
    home,
    baseUrl: 'http://' + host + ':' + port,
    port,
    host,
    isLoopback: isLoopbackHost(host),
    hasEnvUrl: false,
  };
}

function locateHubEntry(): string | null {
  const override = process.env.QUORUM_HUB_ENTRY?.trim();
  if (override) return existsSync(override) ? override : null;
  const candidates = [
    join(process.resourcesPath ?? '', 'hub', 'main.js'),
    resolve(__dirname, '../../../dist/main.js'),
  ];
  return candidates.find((p) => existsSync(p)) ?? null;
}

async function probeHealth(baseUrl: string, timeoutMs = 1200): Promise<boolean> {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const res = await fetch(baseUrl + '/v1/health', { signal: ac.signal });
    if (!res.ok) return false;
    const data = await res.json().catch(() => null) as { ok?: unknown } | null;
    return data?.ok === true;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

export class HubSupervisor {
  private child: ChildProcess | null = null;
  private closed = false;
  private startPromise: Promise<{ mode: 'external' | 'spawned' | 'skipped' | 'failed'; error?: string }> | null = null;
  private stopPromise: Promise<void> | null = null;

  ensureRunning(): Promise<{ mode: 'external' | 'spawned' | 'skipped' | 'failed'; error?: string }> {
    if (this.startPromise) return this.startPromise;
    this.closed = false;
    this.startPromise = this.doStart();
    return this.startPromise;
  }

  private async doStart(): Promise<{ mode: 'external' | 'spawned' | 'skipped' | 'failed'; error?: string }> {
    if (process.env.QUORUM_NO_AUTO_HUB === '1') return { mode: 'skipped' };
    const target = resolveTarget();
    // 显式指定 AGENT_HUB_URL 时只连外部目标，避免误绑错误 host 或用 --port 改写 hub.json。
    if (target.hasEnvUrl || !target.isLoopback) return { mode: 'skipped' };
    if (await probeHealth(target.baseUrl)) return { mode: 'external' };
    if (this.closed) return { mode: 'skipped' };

    const entry = locateHubEntry();
    if (!entry) return { mode: 'skipped' };

    try {
      mkdirSync(target.home, { recursive: true });
    } catch (err) {
      return { mode: 'failed', error: '无法创建 Hub 目录：' + (err instanceof Error ? err.message : String(err)) };
    }
    if (this.closed) return { mode: 'skipped' };

    let stderrTail = '';
    const child = spawn(process.execPath, [entry, 'serve', '--home', target.home, '--port', String(target.port), '--watch-parent'], {
      cwd: target.home,
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', AGENT_HUB_HOME: target.home },
      stdio: ['pipe', 'ignore', 'pipe'],
    });
    this.child = child;
    // 子进程已退出或关闭 stdin 时，异步 EPIPE / ERR_STREAM_DESTROYED 会升级成主进程 uncaughtException。
    child.stdin?.on('error', () => { /* 忽略子进程关闭管道引发的异步写入错误 */ });
    let exitedCode: number | null = null;
    let exited = false;
    let spawnErr: string | null = null;
    child.stderr?.on('data', (chunk) => {
      stderrTail = (stderrTail + String(chunk)).slice(-1000);
    });
    child.once('error', (err) => {
      spawnErr = err.message;
      exited = true;
      if (this.child === child) this.child = null;
    });
    child.once('exit', (code) => {
      exitedCode = code;
      exited = true;
      if (this.child === child) this.child = null;
    });

    if (this.closed) {
      await this.stop();
      return { mode: 'skipped' };
    }

    const configPath = join(target.home, 'hub.json');
    const deadline = Date.now() + START_TIMEOUT_MS;
    while (!this.closed && Date.now() < deadline) {
      if (exited) {
        // 可能是竞态下另一个 Hub 实例刚好抢先监听成功，复探一次健康检查。
        const healthy = await probeHealth(target.baseUrl, 800);
        if (this.closed) return { mode: 'skipped' };
        if (healthy) return { mode: 'external' };
        const msg = spawnErr || ('退出码 ' + String(exitedCode ?? 'null') + (stderrTail.trim() ? '：' + stderrTail.trim() : ''));
        console.warn('[hub-supervisor] 自启 Hub 提前退出:', msg);
        return { mode: 'failed', error: msg };
      }
      if (existsSync(configPath)) {
        const healthy = await probeHealth(target.baseUrl, 800);
        if (this.closed) return { mode: 'skipped' };
        if (healthy) return { mode: 'spawned' };
      }
      await new Promise((resolveDelay) => setTimeout(resolveDelay, 150));
    }

    if (this.closed) return { mode: 'skipped' };
    console.warn('[hub-supervisor] 自启 Hub 等待健康检查超时:', target.baseUrl);
    await this.stop();
    return { mode: 'failed', error: '等待 Hub 启动超时（' + target.baseUrl + '）' };
  }

  stop(): Promise<void> {
    this.closed = true;
    if (this.stopPromise) return this.stopPromise;
    const child = this.child;
    if (!child || child.exitCode !== null || child.killed) {
      this.child = null;
      // 不缓存已完成的 Promise：若并发 stop() 发生在 this.child 赋值之前，后续调用仍需真正终止子进程。
      return Promise.resolve();
    }
    const promise = new Promise<void>((resolveStop) => {
      let settled = false;
      const done = (): void => {
        if (settled) return;
        settled = true;
        clearTimeout(killTimer);
        if (this.child === child) this.child = null;
        resolveStop();
      };
      child.once('exit', done);
      const killTimer = setTimeout(() => {
        try { child.kill('SIGKILL'); } catch { /* ignore */ }
        done();
      }, STOP_TIMEOUT_MS);
      try { child.stdin?.end(); } catch { /* ignore */ }
      try { child.kill('SIGTERM'); } catch { done(); }
    }).finally(() => {
      if (this.stopPromise === promise) this.stopPromise = null;
    });
    this.stopPromise = promise;
    return promise;
  }
}
