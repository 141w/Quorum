/**
 * Waker：按 Adapter 配置拉起无头会诊实例，超时强杀进程组（方案 4.5 / 6 进程管理）。
 * 每个 Agent 同时最多 1 个会诊（由 Router 控制）；这里只负责"跑一个、可杀"。
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import { canonicalRuntime, resolveBundledDesktopCli } from './desktop-runtime.js';
import { existsSync, readFileSync } from 'node:fs';
import type { Agent, HostSpec, WakeSpec } from './types.js';
import { isRemote, wrapRemote } from './host-router.js';
import { isManagedMcpKey, listManagedCodexServerKeys, listManagedOpencodeServerKeys, tomlKey } from './installers.js';
import { estimateTokens } from './util.js';
import { revokeSession } from './session.js';
import { SessionDaemon, type SessionRecord } from './session-daemon.js';

export interface ConsultResult {
  ok: boolean;
  text: string;
  timedOut: boolean;
  exitCode: number | null;
  elapsedMs: number;
  stderrTail: string;
  tokensEstimated: number;
  /** 原始 stdout（claude-json 提取 session_id 用） */
  rawStdout?: string;
}

interface Running {
  agentId: string;
  threadId: string;
  child?: ChildProcess;
  /** 持久会话 id：存在时用 daemon 杀，而不是 child.kill */
  sessionId?: string;
  /** 该持久会话是否持有真实 PTY */
  pty?: boolean;
  startedAt: number;
  /** steer 插话：true 表示该实例 stdin 保持打开，可中途追加输入 */
  steerable: boolean;
  /** 本轮签发给 Pi 扩展的临时 session token（收尾与急停时吊销） */
  tempToken?: string;
}

export class Waker {
  private running = new Map<string, Running>();
  private stopped = false;
  private daemon: SessionDaemon | null = null;

  /** 传入 home 才启用持久会话；不传则保持旧的纯内存 spawn 行为（测试兼容）。 */
  constructor(opts?: { home?: string }) {
    if (opts?.home) this.daemon = new SessionDaemon(opts.home);
  }

  /** 杀指定线程的会诊实例（restart / task_cancel 用）。返回杀掉的个数。 */
  stopThread(threadId: string): number {
    let n = 0;
    for (const [key, r] of this.running) {
      if (r.threadId === threadId) {
        this.killTree(r);
        this.revokeTemp(r);
        this.running.delete(key);
        n++;
      }
    }
    return n;
  }

  private revokeTemp(r: Running): void {
    if (!r.tempToken) return;
    try { revokeSession(r.tempToken); } catch { /* 吊销不阻塞收尾 */ }
    r.tempToken = undefined;
  }

  /**
   * steer 插话：把补充指令写进正在运行的实例 stdin。
   * 只有 keepStdinOpen 启动的实例可插话（见 run 的 opts）；其余 ok:false，
   * 调用方按约定回落 queue——多数 CLI 以 stdin EOF 作为提示词结束，不能常开。
   */
  steer(threadId: string, text: string): { ok: boolean; reason?: string } {
    for (const r of this.running.values()) {
      if (r.threadId === threadId) {
        if (r.pty && r.sessionId && this.daemon) {
          void this.daemon.writeInput(r.sessionId, text + '\r').catch(() => { /* 下一轮会看见失败 */ });
          return { ok: true };
        }
        if (!r.steerable) return { ok: false, reason: '该运行时不支持中途插话（stdin 已 EOF）' };
        try {
          r.child?.stdin?.write(text + '\n');
          return { ok: true };
        } catch (err) {
          return { ok: false, reason: String(err instanceof Error ? err.message : err) };
        }
      }
    }
    return { ok: false, reason: '没有正在运行的会诊实例（线程 ' + threadId + '）' };
  }

  /**
   * 急停：杀掉所有会诊实例。
   * keepPersistent=true 用于 Hub 正常退出/服务重启：持久会话不杀，留给新 Hub 接管。
   */
  stopAll(opts?: { keepPersistent?: boolean }): number {
    let n = 0;
    for (const r of this.running.values()) {
      if (opts?.keepPersistent && r.sessionId) continue;
      this.killTree(r);
      this.revokeTemp(r);
      n++;
    }
    this.running.clear();
    return n;
  }

  activeCount(agentId: string): number {
    let n = 0;
    for (const r of this.running.values()) if (r.agentId === agentId) n++;
    return n;
  }

  /**
   * 重连一个 Hub 重启前启动的持久会话，等它结束并按 agent 的解析器产出 ConsultResult。
   * 只读文件一次，因此不会重复消费输出。
   */
  async resume(agent: Agent, record: SessionRecord): Promise<ConsultResult> {
    if (!this.daemon) throw new Error('Waker 未启用持久会话');
    let key = agent.id + ':' + record.threadId;
    for (let n = 2; this.running.has(key); n++) key = agent.id + ':' + record.threadId + '#' + n;
    const entry: Running = { agentId: agent.id, threadId: record.threadId, startedAt: record.startedAt, steerable: record.pty === true, sessionId: record.id, pty: record.pty };
    this.running.set(key, entry);
    try {
      const prompt = existsSync(record.promptPath) ? readFileSync(record.promptPath, 'utf8') : '';
      const remaining = Math.max(1, record.timeoutS - (Date.now() - record.startedAt) / 1000);
      const sr = await this.daemon.wait(record.id, remaining);
      const text = parseOutput(agent.wake, sr.stdout);
      const failed = text.startsWith('执行失败：');
      this.daemon.finalize(record.id);
      return {
        ok: !sr.timedOut && sr.exitCode === 0 && text.length > 0 && !failed,
        text, timedOut: sr.timedOut, exitCode: sr.exitCode, elapsedMs: sr.elapsedMs,
        stderrTail: sr.stderr.slice(-2000), tokensEstimated: estimateTokens(prompt) + estimateTokens(text),
        rawStdout: sr.stdout,
      };
    } finally {
      this.running.delete(key);
    }
  }

  private killTree(r: Running): void {
    if (r.sessionId && this.daemon) { try { this.daemon.kill(r.sessionId); } catch { /* 已退出 */ } return; }
    const child = r.child;
    if (!child) return;
    try {
      if (child.pid) process.kill(-child.pid, 'SIGKILL');
    } catch {
      try { child.kill('SIGKILL'); } catch { /* 已退出 */ }
    }
  }

  async run(agent: Agent, prompt: string, timeoutS: number, threadId: string, opts?: { keepStdinOpen?: boolean; tempToken?: string; mcpUrl?: string; host?: HostSpec; worktreePath?: string | null; persistent?: boolean; taskId?: string | null; pty?: boolean; cwdOverride?: string }): Promise<ConsultResult> {
    const spec: WakeSpec = agent.wake;
    if (!spec.command) {
      return { ok: false, text: 'Agent ' + agent.id + ' 未配置 wake.command', timedOut: false, exitCode: null, elapsedMs: 0, stderrTail: '', tokensEstimated: 0 };
    }
    const startedAt = Date.now();
    const env: Record<string, string> = { ...cleanEnv(process.env), ...(spec.env ?? {}) };
    // QUORUM_MCP_* 只在这次 Pi 子进程里注入；cleanEnv 会先剔除所有外部同名变量。
    if (agent.runtime === 'pi') {
      if (opts?.tempToken) env.QUORUM_MCP_BEARER_TOKEN = opts.tempToken;
      if (!env.QUORUM_MCP_URL && opts?.mcpUrl) env.QUORUM_MCP_URL = opts.mcpUrl;
    }

    const remote = isRemote(opts?.host);
    // 远端宿主：cwd 由 ssh 的 cd 前缀承担，本地不做存在性检查（本机看不到远端路径）。
    const cwd = remote ? process.cwd() : (opts?.cwdOverride || agent.cwd || process.cwd());
    if (!remote && !existsSync(cwd)) {
      if (opts?.tempToken) revokeSession(opts.tempToken);
      return {
        ok: false,
        text: '会诊实例启动失败：工作目录不存在 ' + cwd + '（Agent ' + agent.id + ' 的 cwd 配置有误；用 agent rm 后重新 agent add --cwd <真实路径> 修正）',
        timedOut: false, exitCode: null, elapsedMs: Date.now() - startedAt, stderrTail: '', tokensEstimated: estimateTokens(prompt),
      };
    }
    // 远端宿主的可执行文件解析交给远端 shell 的 PATH；本地仍做起飞前检查，避免 spawn ENOENT。
    let spawnCmd: string;
    let spawnArgs: string[];
    if (remote) {
      // pi 的 MCP 扩展路径与 QUORUM_MCP_* 回调地址都是 Hub 本机资源，远端无法使用：明确拒绝，
      // 避免静默退化成「没有 submit_output / pending_question 回调」的残缺回合。
      if (agent.runtime === 'pi') {
        if (opts?.tempToken) revokeSession(opts.tempToken);
        return {
          ok: false,
          text: '远端宿主暂不支持 pi 运行时（MCP 扩展与回调地址都在 Hub 本机）',
          timedOut: false, exitCode: null, elapsedMs: Date.now() - startedAt, stderrTail: '', tokensEstimated: estimateTokens(prompt),
        };
      }
      // 远端工作目录：worktree 隔离用远端 worktreePath；否则必须用 host.cwd。
      // 绝不用 agent.cwd —— 它是 Hub 本机路径（makeAgent 恒填 process.cwd()），
      // 若远端恰好有同名路径会静默跑错目录，否则得到看不懂的 cd 错误。
      const remoteCwd = (opts?.worktreePath || opts?.host?.cwd || '').trim();
      if (!remoteCwd) {
        if (opts?.tempToken) revokeSession(opts.tempToken);
        return {
          ok: false,
          text: '远端宿主 ' + (opts?.host?.id ?? '') + ' 未指定工作目录：请在 hub.json 的 hosts 里配置 cwd，或让 Agent 指定远端 cwd',
          timedOut: false, exitCode: null, elapsedMs: Date.now() - startedAt, stderrTail: '', tokensEstimated: estimateTokens(prompt),
        };
      }
      // 只透传显式声明的 spec.env；QUORUM_MCP_* 指向本机 127.0.0.1，不能带到远端（远端拿不到本机 Hub）。
      // 已知限制：远端回合超时只会杀掉本地 ssh 客户端，远端进程可能残留（持有 worktree/branch）。
      // 不用 `timeout` 包远端命令，因为 macOS 远端默认没有 GNU timeout，会破坏所有远端委派。
      const remoteEnv = { ...(spec.env ?? {}) };
      let wrapped: { command: string; args: string[] };
      try {
        wrapped = wrapRemote(opts?.host, spec.command, spec.args, { cwd: remoteCwd, env: remoteEnv });
      } catch (err) {
        // target 非法（前导 - / 空白）等：返回 ok:false，避免异常逃逸导致线程卡在 running。
        if (opts?.tempToken) revokeSession(opts.tempToken);
        return {
          ok: false,
          text: '远端宿主 ' + (opts?.host?.id ?? '') + ' 启动失败: ' + String(err instanceof Error ? err.message : err),
          timedOut: false, exitCode: null, elapsedMs: Date.now() - startedAt, stderrTail: '', tokensEstimated: estimateTokens(prompt),
        };
      }
      spawnCmd = wrapped.command;
      spawnArgs = wrapped.args;
    } else {
      const resolvedCmd = resolveCommand(spec.command, env.PATH ?? '');
      if (!resolvedCmd) {
        if (opts?.tempToken) revokeSession(opts.tempToken);
        return {
          ok: false,
          text: '会诊实例启动失败：找不到可执行文件 ' + spec.command + '（已在这些目录里找过：' + (env.PATH ?? '').split(':').slice(0, 6).join('、') + ' …）。请在 wake.command 里写绝对路径，或把该命令加进 PATH',
          timedOut: false, exitCode: null, elapsedMs: Date.now() - startedAt, stderrTail: '', tokensEstimated: estimateTokens(prompt),
        };
      }
      spawnCmd = resolvedCmd;
      const isolated = applyHeadlessMcpIsolation(agent, spawnCmd, spec.args, env);
      if (isolated.blocked) {
        if (opts?.tempToken) revokeSession(opts.tempToken);
        return {
          ok: false,
          text: isolated.blocked,
          timedOut: false, exitCode: null, elapsedMs: Date.now() - startedAt, stderrTail: '', tokensEstimated: estimateTokens(prompt),
        };
      }
      spawnArgs = isolated.args;
      Object.assign(env, isolated.env);
    }

    // 持久会话：本地、非 steer 的回合交给 detached supervisor，Hub 重启后仍能重连。
    const usePersistent = (opts?.persistent === true || spec.pty === true) && this.daemon !== null && !remote && opts?.keepStdinOpen !== true;
    if (usePersistent) {
      let pkey = agent.id + ':' + threadId;
      for (let n = 2; this.running.has(pkey); n++) pkey = agent.id + ':' + threadId + '#' + n;
      const rec = this.daemon!.start({
        threadId, agentId: agent.id, taskId: opts?.taskId ?? null,
        command: spawnCmd, args: spawnArgs, cwd, env, prompt, timeoutS,
        pty: spec.pty === true,
        cols: 120, rows: 40,
      });
      const entry: Running = { agentId: agent.id, threadId, startedAt, steerable: false, sessionId: rec.id, pty: rec.pty, ...(opts?.tempToken ? { tempToken: opts.tempToken } : {}) };
      this.running.set(pkey, entry);
      const sr = await this.daemon!.wait(rec.id, timeoutS);
      this.revokeTemp(entry);
      this.running.delete(pkey);
      this.daemon!.finalize(rec.id);
      const pText = parseOutput(spec, sr.stdout);
      const pFailed = pText.startsWith('执行失败：');
      return {
        ok: !sr.timedOut && sr.exitCode === 0 && pText.length > 0 && !pFailed,
        text: pText, timedOut: sr.timedOut, exitCode: sr.exitCode,
        elapsedMs: sr.elapsedMs, stderrTail: sr.stderr.slice(-2000),
        tokensEstimated: estimateTokens(prompt) + estimateTokens(pText), rawStdout: sr.stdout,
      };
    }

    const child = spawn(spawnCmd, spawnArgs, {
      cwd,
      env,
      detached: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    // key 必须唯一：maxConcurrentPerAgent > 1 时同一 agent 可能同时跑多个实例，
    // 只用 agent:thread 会在并发下互相覆盖，丢掉句柄导致子进程泄漏。
    let key = agent.id + ':' + threadId;
    for (let n = 2; this.running.has(key); n++) key = agent.id + ':' + threadId + '#' + n;
    const entry: Running = { agentId: agent.id, threadId, child, startedAt, steerable: opts?.keepStdinOpen === true, ...(opts?.tempToken ? { tempToken: opts.tempToken } : {}) };
    this.running.set(key, entry);

    let stdout = '';
    let stderr = '';
    let timedOut = false;
    child.stdout?.on('data', (d: Buffer) => {
      if (stdout.length < 2_000_000) stdout += d.toString('utf8');
    });
    child.stderr?.on('data', (d: Buffer) => {
      if (stderr.length < 200_000) stderr += d.toString('utf8');
    });
    if (spec.stdinPrompt) {
      child.stdin?.on('error', () => { /* 实例提前退出时忽略 EPIPE */ });
      if (opts?.keepStdinOpen) {
        child.stdin?.write(prompt + '\n');
      } else {
        child.stdin?.end(prompt);
      }
    }

    const timer = setTimeout(() => {
      timedOut = true;
      this.killTree(entry);
    }, Math.max(1, timeoutS) * 1000);

    const exitCode: number | null = await new Promise((resolve) => {
      child.on('error', (err) => { stderr += '\n[spawn error] ' + String(err); resolve(null); });
      child.on('close', (code) => resolve(code));
    });
    if (opts?.keepStdinOpen) {
      try { child.stdin?.end(); } catch { /* 已退出 */ }
    }
    clearTimeout(timer);
    const running = this.running.get(key);
    if (running) this.revokeTemp(running);
    this.running.delete(key);

    const elapsedMs = Date.now() - startedAt;
    const text = parseOutput(spec, stdout);
    // 解析层把 claude 的错误 JSON 归一成「执行失败：…」，这类文本不算成功。
    const failed = text.startsWith('执行失败：');
    return {
      ok: !timedOut && exitCode === 0 && text.length > 0 && !failed,
      text,
      timedOut,
      exitCode,
      elapsedMs,
      stderrTail: stderr.slice(-2000),
      tokensEstimated: estimateTokens(prompt) + estimateTokens(text),
      rawStdout: stdout,
    };
  }
}

/**
 * 无头会诊/委派实例的 MCP 隔离闸门（与 claude 的 --strict-mcp-config、dsh 的 --profile headless 对齐）。
 * 防止 codex / opencode 无头子进程加载全局共享配置里的 Quorum MCP 条目而发生递归求助或越权冒充。
 * 若 Agent 显式声明 capabilities.mcp === true 则放行。
 */
export interface HeadlessIsolation {
  args: string[];
  env: Record<string, string>;
  /** 非空表示无法安全隔离（例如 codex 用包装器/版本化二进制启动）：调用方必须拒绝启动。 */
  blocked?: string;
}

/** 解析真实用户 home：cleanEnv 在缺失时会填 '/tmp'，Windows 的用户目录来自 USERPROFILE。 */
function resolveUserHome(env: Record<string, string>): string {
  const fromEnv = env.HOME?.trim();
  if (fromEnv && fromEnv !== '/tmp') return fromEnv;
  const fromProcess = process.env.HOME?.trim() || process.env.USERPROFILE?.trim();
  return fromProcess || homedir();
}

export function applyHeadlessMcpIsolation(
  agent: Pick<Agent, 'runtime' | 'capabilities'>,
  spawnCmd: string,
  spawnArgs: string[],
  env: Record<string, string>,
): HeadlessIsolation {
  if (agent.capabilities?.mcp === true) return { args: spawnArgs, env };
  const family = canonicalRuntime(agent.runtime);
  const cmdName = basename(spawnCmd).toLowerCase();

  if (family === 'codex') {
    if (cmdName !== 'codex' && cmdName !== 'codex.exe') {
      // npx / 包装脚本 / 版本化二进制：无法安全注入 codex 的 -c 参数。
      // 静默放行会让无头子进程加载全局 Quorum 条目并递归求助/越权冒充，因此必须 fail closed。
      return {
        args: spawnArgs,
        env,
        blocked: 'codex 无头隔离失败：启动命令不是 codex 可执行文件（' + spawnCmd + '），无法安全禁用全局 Quorum MCP 条目。请把 wake.command 指向真实的 codex 可执行文件，或为该 Agent 显式声明 capabilities.mcp=true。',
      };
    }
    const codexHome = env.CODEX_HOME?.trim() || join(resolveUserHome(env), '.codex');
    const managedKeys = listManagedCodexServerKeys(codexHome);
    if (managedKeys.length === 0) return { args: spawnArgs, env };
    const existing = new Set<string>();
    for (let i = 0; i < spawnArgs.length - 1; i++) {
      if (spawnArgs[i] === '-c' || spawnArgs[i] === '--config') existing.add(spawnArgs[i + 1]);
    }
    const prefix: string[] = [];
    for (const key of managedKeys) {
      const override = 'mcp_servers.' + tomlKey(key) + '.enabled=false';
      if (!existing.has(override)) prefix.push('-c', override);
    }
    return { args: prefix.length ? [...prefix, ...spawnArgs] : spawnArgs, env };
  }

  if (family === 'opencode') {
    const managedKeys = new Set(listManagedOpencodeServerKeys(resolveUserHome(env)));
    let base: Record<string, unknown> = {};
    if (env.OPENCODE_CONFIG_CONTENT) {
      try {
        const parsed = JSON.parse(env.OPENCODE_CONFIG_CONTENT) as unknown;
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          base = parsed as Record<string, unknown>;
        }
      } catch { /* 非法 JSON 时重建干净对象 */ }
    }
    // OPENCODE_CONFIG_CONTENT 里可能还带着磁盘配置之外的托管键，一并纳入隔离。
    for (const rootName of ['mcp', 'mcpServers']) {
      const root = base[rootName];
      if (root && typeof root === 'object' && !Array.isArray(root)) {
        for (const key of Object.keys(root as Record<string, unknown>)) {
          if (isManagedMcpKey(key)) managedKeys.add(key);
        }
      }
    }
    if (managedKeys.size === 0) return { args: spawnArgs, env };
    const managed = Array.from(managedKeys);
    const disableManaged = (root: unknown): Record<string, unknown> => {
      const out = root && typeof root === 'object' && !Array.isArray(root) ? { ...(root as Record<string, unknown>) } : {};
      for (const key of managed) {
        const prev = out[key] && typeof out[key] === 'object' && !Array.isArray(out[key])
          ? out[key] as Record<string, unknown>
          : {};
        out[key] = { ...prev, enabled: false };
      }
      return out;
    };
    // 磁盘配置的托管键可能分别落在 mcp 与旧 mcpServers 两个根里：两个根都要写，
    // 否则内存里只带一个根时，另一个根的托管条目仍会被加载，隔离被绕过。
    const next: Record<string, unknown> = {
      ...base,
      mcp: disableManaged(base.mcp),
      mcpServers: disableManaged(base.mcpServers),
    };
    return {
      args: spawnArgs,
      env: { ...env, OPENCODE_CONFIG_CONTENT: JSON.stringify(next) },
    };
  }

  return { args: spawnArgs, env };
}

function resolveCommand(cmd: string, pathEnv: string): string | null {
  if (cmd.includes('/')) return existsSync(cmd) ? cmd : null;
  // config 现在只持久化 'dsh'（不再把 .app 内绝对路径写进 hub.json）；wake 时解析随包 CLI。
  if (cmd === 'dsh') { const bundled = resolveBundledDesktopCli('dsh'); if (bundled) return bundled; }
  for (const dir of pathEnv.split(':')) {
    if (!dir) continue;
    const p = dir + '/' + cmd;
    if (existsSync(p)) return p;
  }
  return null;
}

function cleanEnv(src: NodeJS.ProcessEnv): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(src)) {
    if (v === undefined) continue;
    if (k.startsWith('AGENT_HUB_')) continue;
    if (k.startsWith('QUORUM_MCP_')) continue;
    out[k] = v;
  }
  out.PATH = src.PATH ?? '/usr/bin:/bin';
  out.HOME = src.HOME ?? '/tmp';
  return out;
}

export function parseOutput(spec: WakeSpec, stdout: string): string {
  const trimmed = stdout.trim();
  if (!trimmed) return '';
  if (spec.parse === 'claude-json') {
    try {
      const obj = JSON.parse(trimmed) as {
        result?: string;
        is_error?: boolean;
        subtype?: string;
        errors?: string[];
        terminal_reason?: string;
        num_turns?: number;
        total_cost_usd?: number;
      };
      if (obj.is_error || obj.subtype || (obj.errors && obj.errors.length)) {
        const reason = (obj.errors && obj.errors[0]) || obj.subtype || obj.terminal_reason || '执行失败';
        const cost = typeof obj.total_cost_usd === 'number' ? '（已花费 $' + obj.total_cost_usd.toFixed(3) + '）' : '';
        const turns = typeof obj.num_turns === 'number' ? '，' + obj.num_turns + ' 轮' : '';
        return '执行失败：' + reason + cost + turns;
      }
      if (typeof obj.result === 'string' && obj.result.trim()) return obj.result;
    } catch { /* 非 JSON：落到 raw */ }
  }
  if (spec.parse === 'jsonl') {
    const last: string[] = [];
    let lastAssistantText: string | null = null;
    const linesAll = trimmed.split('\n').filter((l) => l.trim());
    for (const line of linesAll) {
      try {
        const obj = JSON.parse(line) as Record<string, unknown>;
        const type = typeof obj.type === 'string' ? obj.type : '';
        if ((type === 'result' || type === 'final') && typeof obj.result === 'string') last.push(obj.result);
        else if (type === 'assistant/message' && obj.data && typeof obj.data === 'object') {
          const data = obj.data as { message?: { content?: unknown[] } };
          const blocks = data.message?.content ?? [];
          if (Array.isArray(blocks)) {
            const txt = blocks.filter((b) => b && typeof b === 'object' && (b as {type?: string}).type === 'text').map((b) => (b as {text?: string}).text || '').join('\n');
            if (txt) lastAssistantText = txt;
          }
        } else if ((type === 'response_item' || type === 'assistant') && obj.payload && typeof obj.payload === 'object') {
          const payload = obj.payload as { role?: string; content?: unknown[] };
          if (payload.role === 'assistant' && Array.isArray(payload.content)) {
            const txt = payload.content.filter((b) => b && typeof b === 'object' && (b as {type?: string}).type === 'output_text').map((b) => (b as {text?: string}).text || '').join('\n');
            if (txt) lastAssistantText = txt;
          }
        }
      } catch { /* 忽略非 JSON 行 */ }
    }
    if (lastAssistantText) return lastAssistantText;
    if (last.length) return last.join('\n');
    // 未识别到 assistant 文本：不要把整段 JSONL 当答案，但把最后一行/诊断信息作为失败文本带出去。
    const raw = linesAll[linesAll.length - 1] || '';
    return raw ? '执行失败：未解析到 assistant 文本。最后一行: ' + raw.slice(0, 500) : '';
  }
  return trimmed;
}
