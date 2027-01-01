/**
 * HubSupervisor —— 打包版 / 开发态按需拉起自带 Hub 守护进程。
 *
 * 设计边界：
 * - 若目标地址已有健康的 Hub 在运行（例如外部 `agent-hub service install`），直接复用，绝不重复启动或退出时误杀；
 * - 若用户显式把 AGENT_HUB_URL 指向非本机地址，或设了 QUORUM_NO_AUTO_HUB=1，跳过自启；
 * - 只有本进程亲手 spawn 的 Hub 子进程，才会在应用退出时 SIGTERM（3s 后 SIGKILL）清理。
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { resolveHubEndpoint } from './hub-home';

const START_TIMEOUT_MS = 10_000;
const STOP_TIMEOUT_MS = 3_000;
const MAX_RESTARTS = 5;
const RESTART_BASE_MS = 1_000;
const RESTART_MAX_MS = 10_000;
const STABLE_UPTIME_MS = 60_000;

type StartResult = { mode: 'external' | 'spawned' | 'skipped' | 'failed'; error?: string };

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
  private startPromise: Promise<StartResult> | null = null;
  private stopPromise: Promise<void> | null = null;
  private restartTimer: ReturnType<typeof setTimeout> | null = null;
  private restarts = 0;
  private childStartedAt = 0;

  ensureRunning(): Promise<StartResult> {
    if (this.closed) return Promise.resolve({ mode: 'skipped' });
    if (this.startPromise) return this.startPromise;
    this.startPromise = this.doStart()
      .catch((err): StartResult => ({ mode: 'failed', error: err instanceof Error ? err.message : String(err) }))
      .then((result) => {
        // 失败/跳过时清空缓存，允许后续重新探测或重试；已启动子进程由 exit 监听接管。
        if (result.mode === 'failed' || result.mode === 'skipped') this.startPromise = null;
        // 启动成功不能清零 restarts：持续崩溃的 Hub 会变成「spawn → 立刻崩 → 清零 → 再 spawn」
        // 的无限 1s 重启循环。计数只在稳定运行超过 STABLE_UPTIME_MS 后由 handleUnexpectedExit 重置。
        // 首次启动失败（端口瞬时占用 / 首启偏慢）同样进入退避重试，否则应用会一直没有 Hub。
        if (result.mode === 'failed' && !this.closed) this.scheduleRestart();
        return result;
      });
    return this.startPromise;
  }

  private async doStart(): Promise<StartResult> {
    if (process.env.QUORUM_NO_AUTO_HUB === '1') return { mode: 'skipped' };
    const target = resolveHubEndpoint();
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
    let live = false;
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
      // 仅已确认健康的常驻子进程意外退出才触发自动重启；启动阶段退出由 doStart 自己处理。
      if (live) this.handleUnexpectedExit(code);
    });

    if (this.closed) {
      await this.terminateChild();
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
        if (healthy) {
          // 探活期间子进程可能已退出（另一个 Hub 抢先监听）：不能再把它登记为受管子进程。
          if (exited) {
            // 也可能是自己刚死、恰有外部 Hub 接管：再探一次确认，否则误判 external 后无人重启。
            await new Promise((resolveDelay) => setTimeout(resolveDelay, 200));
            const stillHealthy = await probeHealth(target.baseUrl, 800);
            if (stillHealthy) return { mode: 'external' };
            return { mode: 'failed', error: 'Hub 探活通过后立即退出（' + target.baseUrl + '）' };
          }
          live = true;
          this.childStartedAt = Date.now();
          return { mode: 'spawned' };
        }
      }
      await new Promise((resolveDelay) => setTimeout(resolveDelay, 150));
    }

    if (this.closed) return { mode: 'skipped' };
    console.warn('[hub-supervisor] 自启 Hub 等待健康检查超时:', target.baseUrl);
    await this.terminateChild();
    return { mode: 'failed', error: '等待 Hub 启动超时（' + target.baseUrl + '）' };
  }

  private handleUnexpectedExit(code: number | null): void {
    if (this.closed) return;
    this.startPromise = null;
    // 稳定运行超过阈值后重置重启计数，避免偶发崩溃耗尽重启额度。
    if (this.childStartedAt && Date.now() - this.childStartedAt > STABLE_UPTIME_MS) this.restarts = 0;
    console.warn('[hub-supervisor] 自启 Hub 意外退出: 退出码 ' + String(code ?? 'null'));
    this.scheduleRestart();
  }

  private scheduleRestart(): void {
    if (this.closed || this.restartTimer) return;
    if (this.restarts >= MAX_RESTARTS) {
      console.warn('[hub-supervisor] 自启 Hub 连续退出 ' + this.restarts + ' 次，放弃自动重启');
      return;
    }
    this.restarts += 1;
    const delay = Math.min(RESTART_MAX_MS, RESTART_BASE_MS * 2 ** (this.restarts - 1));
    this.restartTimer = setTimeout(() => {
      this.restartTimer = null;
      if (this.closed) return;
      // 重试结果统一由 ensureRunning 内的钩子处理（failed 再排期、spawned/external 清零计数），
      // 这里再挂一份回调只会重复调度。
      void this.ensureRunning();
    }, delay);
    (this.restartTimer as { unref?: () => void }).unref?.();
  }

  stop(): Promise<void> {
    this.closed = true;
    if (this.restartTimer) {
      clearTimeout(this.restartTimer);
      this.restartTimer = null;
    }
    this.startPromise = null;
    return this.terminateChild();
  }

  private terminateChild(): Promise<void> {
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
