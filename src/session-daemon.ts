/**
 * 持久会话守护：把 CLI 子进程从 Hub 请求生命周期里解耦。
 *
 * 结构：Hub → detached supervisor（写到 <home>/sessions/supervisor.mjs）
 *        → 真正的 CLI 子进程；stdin 来自 prompt 文件，stdout/stderr 落文件，
 *        supervisor 退出时原子写 <id>.exit.json。
 *
 * Hub 崩溃/重启后：子进程继续跑；新 Hub 用 listRunning() 找到会话并 wait() 重连，
 * 读完整输出一次、不重复消费。超时/急停通过杀 supervisor 进程组实现。
 */
import { spawn } from 'node:child_process';
import { closeSync, existsSync, fstatSync, mkdirSync, openSync, readFileSync, readSync, writeFileSync, readdirSync, rmSync, renameSync, statSync } from 'node:fs';
import { connect } from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { shortId } from './util.js';

const SUPERVISOR_SOURCE = [
  '// 持久会话 supervisor：脱离 Hub 运行，把子进程输出写文件，退出时写 *.exit.json。',
  '// 由 SessionDaemon 首次使用时写到 <home>/sessions/supervisor.mjs，随 Hub 一起分发。',
  "import { spawn } from 'node:child_process';",
  "import { closeSync, createWriteStream, openSync, renameSync, writeFileSync } from 'node:fs';",
  "import { finished } from 'node:stream/promises';",
  "const a = process.argv.slice(2);",
  "const arg = (n) => { const i = a.indexOf('--' + n); return i >= 0 ? a[i + 1] : undefined; };",
  "const outPath = arg('out'), errPath = arg('err'), exitPath = arg('exit'), stdinPath = arg('stdin'), cwd = arg('cwd');",
  "const sep = a.indexOf('--');",
  "const cmd = a[sep + 1], args = a.slice(sep + 2);",
  "const out = createWriteStream(outPath, { flags: 'a' });",
  "const err = createWriteStream(errPath, { flags: 'a' });",
  "out.on('error', () => {}); err.on('error', () => {});",
  "let stdinFd = 'ignore';",
  "if (stdinPath) stdinFd = openSync(stdinPath, 'r');",
  "const child = spawn(cmd, args, { cwd, env: process.env, stdio: [stdinFd, 'pipe', 'pipe'] });",
  "if (typeof stdinFd === 'number') { try { closeSync(stdinFd); } catch {} }",
  "child.stdout.pipe(out);",
  "child.stderr.pipe(err);",
  "let done = false;",
  "function finish(code, signal) {",
  "  if (done) return; done = true;",
  "  const flushed = Promise.allSettled([finished(out), finished(err)]);",
  "  try { out.end(); } catch {}",
  "  try { err.end(); } catch {}",
  "  let published = false;",
  "  function publishExit() {",
  "    if (published) return; published = true;",
  "    try { writeFileSync(exitPath + '.tmp', JSON.stringify({ code, signal, endedAt: Date.now() })); renameSync(exitPath + '.tmp', exitPath); } catch {}",
  "    setTimeout(() => process.exit(0), 20);",
  "  }",
  "  const flushTimer = setTimeout(publishExit, 1000);",
  "  flushed.then(() => { clearTimeout(flushTimer); publishExit(); });",
  "}",
  "child.on('close', (code, signal) => finish(code, signal));",
  "child.on('error', (e) => { try { err.write('[spawn error] ' + String(e)); } catch {} finish(null, null); });",
  "for (const sig of ['SIGTERM', 'SIGINT', 'SIGHUP']) {",
  "  process.on(sig, () => { try { process.kill(-child.pid, 'SIGKILL'); } catch { try { child.kill('SIGKILL'); } catch {} } });",
  "}",
].join('\n');

export interface SessionInput {
  threadId: string;
  agentId: string;
  taskId?: string | null;
  command: string;
  args: string[];
  cwd: string;
  env: Record<string, string>;
  prompt: string;
  timeoutS: number;
  /** true 时用 node-pty 分配真实 TTY；需要 node-pty 原生模块可用。 */
  pty?: boolean;
  cols?: number;
  rows?: number;
}

export interface SessionRecord {
  id: string;
  threadId: string;
  agentId: string;
  taskId: string | null;
  command: string;
  args: string[];
  cwd: string;
  timeoutS: number;
  startedAt: number;
  supervisorPid: number;
  outPath: string;
  errPath: string;
  exitPath: string;
  promptPath: string;
  metaPath: string;
  socketPath?: string;
  pty?: boolean;
  status: 'running' | 'exited' | 'killed';
}

export interface SessionWaitResult {
  stdout: string;
  stderr: string;
  exitCode: number | null;
  timedOut: boolean;
  elapsedMs: number;
}

export class SessionDaemon {
  private dir: string;
  private supervisorPath: string;

  constructor(private home: string) {
    this.dir = join(home, 'sessions');
    mkdirSync(this.dir, { recursive: true });
    this.supervisorPath = join(this.dir, 'supervisor.mjs');
    if (!existsSync(this.supervisorPath) || readFileSync(this.supervisorPath, 'utf8') !== SUPERVISOR_SOURCE) {
      const tmp = this.supervisorPath + '.' + process.pid + '.tmp';
      try {
        writeFileSync(tmp, SUPERVISOR_SOURCE, { mode: 0o700 });
        renameSync(tmp, this.supervisorPath);
      } finally {
        try { rmSync(tmp, { force: true }); } catch {}
      }
    }
  }

  private paths(id: string) {
    return {
      metaPath: join(this.dir, id + '.json'),
      outPath: join(this.dir, id + '.out'),
      errPath: join(this.dir, id + '.err'),
      exitPath: join(this.dir, id + '.exit.json'),
      promptPath: join(this.dir, id + '.prompt'),
      socketPath: join(this.dir, id + '.sock'),
    };
  }

  start(input: SessionInput): SessionRecord {
    const id = shortId('sess');
    const p = this.paths(id);
    writeFileSync(p.promptPath, input.prompt, { mode: 0o600 });
    writeFileSync(p.outPath, '', { mode: 0o600 });
    writeFileSync(p.errPath, '', { mode: 0o600 });
    const ptyMode = input.pty === true;
    const ptyScript = join(dirname(fileURLToPath(import.meta.url)), 'pty-supervisor.js');
    const spawnArgs = ptyMode
      ? [ptyScript,
          '--out', p.outPath, '--err', p.errPath, '--exit', p.exitPath,
          '--sock', p.socketPath!, '--prompt', p.promptPath, '--cwd', input.cwd,
          '--cols', String(input.cols ?? 120), '--rows', String(input.rows ?? 40),
          '--', input.command, ...input.args]
      : [this.supervisorPath,
          '--out', p.outPath, '--err', p.errPath, '--exit', p.exitPath,
          '--stdin', p.promptPath, '--cwd', input.cwd,
          '--', input.command, ...input.args];
    const child = spawn(process.execPath, spawnArgs, { detached: true, stdio: 'ignore', env: input.env });
    child.unref();
    const rec: SessionRecord = {
      id, threadId: input.threadId, agentId: input.agentId, taskId: input.taskId ?? null,
      command: input.command, args: input.args, cwd: input.cwd, timeoutS: input.timeoutS,
      startedAt: Date.now(), supervisorPid: child.pid ?? 0,
      outPath: p.outPath, errPath: p.errPath, exitPath: p.exitPath, promptPath: p.promptPath, metaPath: p.metaPath,
      socketPath: ptyMode ? p.socketPath : undefined,
      pty: ptyMode,
      status: 'running',
    };
    this.writeMeta(rec);
    return rec;
  }

  private writeMeta(rec: SessionRecord): void {
    writeFileSync(rec.metaPath, JSON.stringify(rec, null, 2), { mode: 0o600 });
  }

  readRecord(id: string): SessionRecord | null {
    const meta = this.paths(id).metaPath;
    if (!existsSync(meta)) return null;
    try { return JSON.parse(readFileSync(meta, 'utf8')) as SessionRecord; } catch { return null; }
  }

  listRunning(): SessionRecord[] {
    if (!existsSync(this.dir)) return [];
    const out: SessionRecord[] = [];
    for (const f of readdirSync(this.dir)) {
      if (!f.endsWith('.json') || f.endsWith('.exit.json') || f === 'supervisor.mjs') continue;
      const id = f.slice(0, -'.json'.length);
      const rec = this.readRecord(id);
      if (!rec || rec.status !== 'running') continue;
      if (existsSync(rec.exitPath) && this.readExit(rec)) continue;
      if (this.alive(rec.supervisorPid)) out.push(rec);
    }
    return out;
  }

  private alive(pid: number): boolean {
    if (!pid) return false;
    try { process.kill(pid, 0); return true; } catch { return false; }
  }

  private groupAlive(pid: number): boolean {
    if (!pid) return false;
    try { process.kill(-pid, 0); return true; } catch { return false; }
  }

  private readExit(rec: SessionRecord): { code: number | null; endedAt: number } | null {
    try {
      const value = JSON.parse(readFileSync(rec.exitPath, 'utf8')) as { code?: unknown; endedAt?: unknown } | null;
      if (!value || typeof value !== 'object') return null;
      const code = value.code;
      const endedAt = value.endedAt;
      if (code !== null && typeof code !== 'number') return null;
      if (typeof code === 'number' && !Number.isFinite(code)) return null;
      if (typeof endedAt !== 'number' || !Number.isFinite(endedAt)) return null;
      return { code, endedAt };
    } catch { return null; }
  }

  private writeExit(rec: SessionRecord, exit: { code: number | null; signal: string | null; error: string; timedOut: boolean; endedAt: number }): void {
    try {
      writeFileSync(rec.exitPath + '.tmp', JSON.stringify(exit), { mode: 0o600 });
      renameSync(rec.exitPath + '.tmp', rec.exitPath);
    } catch {}
  }

  private async killAndWait(rec: SessionRecord): Promise<boolean> {
    this.kill(rec.id);
    const deadline = Date.now() + 2000;
    while (Date.now() < deadline && (this.alive(rec.supervisorPid) || this.groupAlive(rec.supervisorPid))) {
      await new Promise((r) => setTimeout(r, 50));
    }
    if (this.alive(rec.supervisorPid) || this.groupAlive(rec.supervisorPid)) {
      try { process.kill(-rec.supervisorPid, 'SIGKILL'); }
      catch { try { process.kill(rec.supervisorPid, 'SIGKILL'); } catch {} }
      const finalDeadline = Date.now() + 500;
      while (Date.now() < finalDeadline && (this.alive(rec.supervisorPid) || this.groupAlive(rec.supervisorPid))) {
        await new Promise((r) => setTimeout(r, 50));
      }
    }
    if (this.alive(rec.supervisorPid) || this.groupAlive(rec.supervisorPid)) return false;
    if (!existsSync(rec.exitPath)) {
      this.writeExit(rec, { code: null, signal: 'SIGKILL', error: 'session timeout', timedOut: true, endedAt: Date.now() });
    }
    return true;
  }

  async wait(id: string, timeoutS: number): Promise<SessionWaitResult> {
    const rec = this.readRecord(id);
    if (!rec) throw new Error('会话不存在: ' + id);
    const started = Date.now();
    const deadline = timeoutS > 0 ? started + timeoutS * 1000 : 0;
    let timedOut = false;
    let terminated = true;
    while (true) {
      if (existsSync(rec.exitPath)) {
        const exit = this.readExit(rec);
        if (exit) {
          return {
            stdout: readText(rec.outPath),
            stderr: readText(rec.errPath),
            exitCode: exit.code,
            timedOut: false, elapsedMs: Math.max(0, exit.endedAt - rec.startedAt),
          };
        }
        if (!this.alive(rec.supervisorPid)) {
          return { stdout: readText(rec.outPath), stderr: readText(rec.errPath) + '\n[退出标记损坏]', exitCode: null, timedOut: false, elapsedMs: Date.now() - rec.startedAt };
        }
      }
      if (!this.alive(rec.supervisorPid)) {
        return { stdout: readText(rec.outPath), stderr: readText(rec.errPath) + '\n[supervisor 已退出且未写退出标记]', exitCode: null, timedOut: false, elapsedMs: Date.now() - rec.startedAt };
      }
      if (deadline && Date.now() >= deadline) {
        timedOut = true;
        terminated = await this.killAndWait(rec);
        break;
      }
      await new Promise((r) => setTimeout(r, 50));
    }
    const exit = existsSync(rec.exitPath) ? this.readExit(rec) : null;
    const stderr = readText(rec.errPath) + (!terminated ? '\n[supervisor 终止未确认]' : exit ? '' : '\n[退出标记缺失或损坏]');
    return { stdout: readText(rec.outPath), stderr, exitCode: exit?.code ?? null, timedOut, elapsedMs: Date.now() - rec.startedAt };
  }

  kill(id: string): void {
    const rec = this.readRecord(id);
    if (!rec) return;
    try { process.kill(-rec.supervisorPid, 'SIGKILL'); }
    catch { try { process.kill(rec.supervisorPid, 'SIGKILL'); } catch {} }
    rec.status = 'killed';
    try { this.writeMeta(rec); } catch {}
  }

  finalize(id: string): void {
    const rec = this.readRecord(id);
    if (!rec) return;
    rec.status = 'exited';
    try { this.writeMeta(rec); } catch {}
    // 保留 stdout/stderr 供回放；prompt 含任务原文，回合结束后删掉。
    try { rmSync(rec.promptPath, { force: true }); } catch {}
  }

  /** 向 PTY 会话写输入（base64 之前先做 JSON 转义由调用方负责）。 */
  writeInput(id: string, text: string): Promise<void> {
    return this.command(id, 'WRITE ' + Buffer.from(text, 'utf8').toString('base64'));
  }

  /** 调整 PTY 窗口尺寸。 */
  resize(id: string, cols: number, rows: number): Promise<void> {
    return this.command(id, 'RESIZE ' + Math.max(20, cols) + ' ' + Math.max(5, rows));
  }

  /** 探测 PTY supervisor 是否仍可连接。 */
  ping(id: string): Promise<void> {
    return this.command(id, 'PING');
  }

  private async command(id: string, line: string): Promise<void> {
    const rec = this.readRecord(id);
    if (!rec?.pty || !rec.socketPath) return Promise.reject(new Error('PTY 会话不可连接: ' + id));
    // supervisor 是刚拉起的子进程：socket 要等它 listen 完才存在。
    // 这里等一小段（最多 ~1.5s），否则 start() 之后立刻 ping/write 会误判成不可连接。
    const sockPath = rec.socketPath;
    for (let i = 0; i < 30 && !existsSync(sockPath); i += 1) {
      if (existsSync(rec.exitPath)) break;
      await new Promise((r) => setTimeout(r, 50));
    }
    if (!existsSync(sockPath)) return Promise.reject(new Error('PTY 会话不可连接: ' + id));
    return new Promise((resolve, reject) => {
      const socket = connect(sockPath);
      let out = '';
      const timer = setTimeout(() => { socket.destroy(); reject(new Error('PTY 命令超时')); }, 2000);
      socket.on('connect', () => socket.write(line + '\n'));
      // supervisor 回一行就结束本次调用（它不会主动关连接），
      // 因此拿到整行响应就 resolve，不能等 'end' 否则永远超时。
      socket.on('data', (d) => {
        out += d.toString();
        if (out.includes('\n')) {
          clearTimeout(timer);
          socket.destroy();
          out.startsWith('ERR') ? reject(new Error(out.trim())) : resolve();
        }
      });
      socket.on('end', () => {
        clearTimeout(timer);
        out.startsWith('ERR') ? reject(new Error(out.trim())) : resolve();
      });
      socket.on('error', (err) => { clearTimeout(timer); reject(err); });
    });
  }

  /** 会话列表（含已完成），按启动时间倒序；status 由退出标记/进程存活实时推导。 */
  list(limit = 50): Array<SessionRecord & { runtimeStatus: 'running' | 'exited' | 'lost'; outputBytes: number }> {
    if (!existsSync(this.dir)) return [];
    const out: Array<SessionRecord & { runtimeStatus: 'running' | 'exited' | 'lost'; outputBytes: number }> = [];
    for (const f of readdirSync(this.dir)) {
      if (!f.endsWith('.json') || f.endsWith('.exit.json') || f === 'supervisor.mjs') continue;
      const rec = this.readRecord(f.slice(0, -'.json'.length));
      if (!rec) continue;
      const runtimeStatus = (existsSync(rec.exitPath) && this.readExit(rec)) ? 'exited' : (this.alive(rec.supervisorPid) ? 'running' : 'lost');
      let outputBytes = 0;
      try { outputBytes = statSync(rec.outPath).size; } catch { /* 已清理 */ }
      out.push({ ...rec, runtimeStatus, outputBytes });
    }
    out.sort((a, b) => b.startedAt - a.startedAt);
    return out.slice(0, Math.max(1, Math.min(500, limit)));
  }

  /** 按字节偏移读取 stdout 回放；offset 由调用方保存，nextOffset 用于续读。 */
  output(id: string, offset = 0, limit = 64 * 1024): { status: 'running' | 'exited' | 'lost'; text: string; nextOffset: number; size: number; eof: boolean } {
    const rec = this.readRecord(id);
    if (!rec) throw new Error('会话不存在: ' + id);
    const status = (existsSync(rec.exitPath) && this.readExit(rec)) ? 'exited' : (this.alive(rec.supervisorPid) ? 'running' : 'lost');
    const pageLimit = Math.max(1, Math.min(256 * 1024, Number.isFinite(limit) ? Math.floor(limit) : 64 * 1024));
    const requestedOffset = Number.isFinite(offset) ? Math.max(0, Math.floor(offset)) : 0;
    let size = 0;
    let base = 0;
    let rawStart = 0;
    let buf = Buffer.alloc(0);
    let fd: number | null = null;
    try {
      fd = openSync(rec.outPath, 'r');
      size = fstatSync(fd).size;
      rawStart = Math.min(size, requestedOffset);
      const rawEnd = Math.min(size, rawStart + pageLimit);
      base = Math.max(0, rawStart - 3);
      const readEnd = Math.min(size, rawEnd + 3);
      const length = Math.max(0, readEnd - base);
      buf = Buffer.alloc(length);
      let read = 0;
      while (read < length) {
        const n = readSync(fd, buf, read, length - read, base + read);
        if (n === 0) break;
        read += n;
      }
      buf = buf.subarray(0, read);
    } catch {
      buf = Buffer.alloc(0);
      base = 0;
      rawStart = 0;
    }
    finally {
      if (fd !== null) { try { closeSync(fd); } catch {} }
    }
    let start = Math.max(0, Math.min(buf.length, rawStart - base));
    while (start < buf.length && isUtf8Continuation(buf[start])) start++;
    let end = Math.max(start, Math.min(buf.length, start + pageLimit));
    if (end < buf.length) {
      while (end < buf.length && isUtf8Continuation(buf[end])) end++;
    }
    let decodeEnd = end;
    if (base + buf.length >= size && end === buf.length && end > 0) {
      const codePointStart = utf8CodePointStart(buf, end);
      const expected = utf8CodePointLength(buf[codePointStart]);
      if (end - codePointStart < expected) {
        decodeEnd = codePointStart;
        if (status === 'running') end = codePointStart;
      }
    }
    const nextOffset = base + end;
    return {
      status, text: buf.subarray(start, decodeEnd).toString('utf8'),
      nextOffset, size, eof: nextOffset >= size && status !== 'running',
    };
  }

  prune(olderThanDays = 7): number {
    if (!existsSync(this.dir)) return 0;
    const cutoff = Date.now() - olderThanDays * 86_400_000;
    let n = 0;
    for (const f of readdirSync(this.dir)) {
      if (f === 'supervisor.mjs') continue;
      const p = join(this.dir, f);
      try { if (statSync(p).mtimeMs < cutoff) { rmSync(p, { force: true }); n++; } } catch {}
    }
    return n;
  }
}

function readText(p: string): string {
  try { return readFileSync(p, 'utf8'); } catch { return ''; }
}

function isUtf8Continuation(byte: number): boolean {
  return (byte & 0xc0) === 0x80;
}

function utf8CodePointLength(byte: number): number {
  if (byte <= 0x7f) return 1;
  if (byte >= 0xc2 && byte <= 0xdf) return 2;
  if (byte >= 0xe0 && byte <= 0xef) return 3;
  if (byte >= 0xf0 && byte <= 0xf4) return 4;
  return 1;
}

function utf8CodePointStart(buf: Buffer, end: number): number {
  let start = end;
  while (start > 0 && isUtf8Continuation(buf[start - 1])) start--;
  return Math.max(0, start - 1);
}
