/**
 * 本机 ledger 会话接力：把 DSH / Claude 的本地 transcript 增量同步进 Hub 线程。
 * 第一阶段只认两种文件：session.v4.jsonl.zstd 与 projects/*.jsonl。
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import * as zlib from 'node:zlib';

type Runtime = 'dsh' | 'claude';
type Cursor = { kind: 'seq' | 'offset'; value: number };
type Role = 'user' | 'assistant';

const TOOL_BLOCK_TYPES = new Set(['tool-call', 'tool_call', 'tool-use', 'tool_use', 'tool-result', 'tool_result']);

/** DSH 的目录名规则：去掉首尾 /，其余 / -> -，非 [A-Za-z0-9._~-] 编码为 ~XXXX，两端再包 --。 */
export function encodeDshCwd(cwd: string): string {
  const core = cwd.replace(/^\/+|\/+$/g, '');
  let out = '--';
  for (let i = 0; i < core.length; i++) {
    const ch = core[i];
    if (ch === '/') out += '-';
    else if (/[A-Za-z0-9._~-]/.test(ch)) out += ch;
    else out += '~' + core.charCodeAt(i).toString(16).toUpperCase().padStart(4, '0');
  }
  return out + '--';
}

/** Claude 的目录名规则：/ 与空白都折叠成 -，两端各补一个 -。 */
export function encodeClaudeCwd(cwd: string): string {
  const core = cwd.replace(/^\/+|\/+$/g, '');
  return '-' + core.replace(/[\s/]+/g, '-');
}

function zstdDecompress(buf: Buffer): Buffer {
  const fn = (zlib as unknown as { zstdDecompressSync?: (input: Buffer) => Buffer }).zstdDecompressSync;
  if (typeof fn !== 'function') throw new Error('当前 Node 不支持 zstdDecompressSync，需要 Node >= 22.19');
  return fn(buf);
}

function parseCursor(raw: unknown): Cursor | null {
  if (typeof raw !== 'string') return null;
  const m = /^(seq|offset):(\d+)$/.exec(raw);
  if (!m) return null;
  const value = Number(m[2]);
  return Number.isFinite(value) ? { kind: m[1] as Cursor['kind'], value } : null;
}

function isToolBlock(block: unknown): boolean {
  return !!block && typeof block === 'object' && TOOL_BLOCK_TYPES.has(String((block as { type?: unknown }).type));
}

/** 只取 text 块；reasoning / thinking / tool 块不进 Hub 消息流。 */
function extractText(content: unknown, dropRecordIfTool: boolean): string | null {
  if (typeof content === 'string') return content.trim() ? content : null;
  if (!Array.isArray(content)) return null;
  if (dropRecordIfTool && content.some(isToolBlock)) return null;
  const parts: string[] = [];
  for (const block of content) {
    if (!block || typeof block !== 'object' || isToolBlock(block)) continue;
    const b = block as { text?: unknown; content?: unknown };
    const text = typeof b.text === 'string' ? b.text : typeof b.content === 'string' ? b.content : null;
    if (text && text.trim()) parts.push(text);
  }
  return parts.length ? parts.join('\n\n') : null;
}

function createdAtFrom(value: unknown, fallback: string): string {
  try {
    if (typeof value === 'number' && Number.isFinite(value)) return new Date(value).toISOString();
    if (typeof value === 'string' && value) {
      const d = new Date(value);
      if (!Number.isNaN(d.getTime())) return d.toISOString();
    }
  } catch { /* 坏时间戳回退到线程时间 */ }
  return fallback;
}

function isDuplicateError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /UNIQUE|duplicate|already exists|已存在/i.test(msg);
}

export interface TranscriptSyncResult {
  inserted: number;
  sessionId?: string | null;
}

const HUB_FRAME_RE = /Agent Hub 拉起的|<system-reminder>|^\s*\[Agent Hub/m;

export class TranscriptSyncer {
  private readonly store: any;
  private readonly getConfig: () => any;
  private readonly getPort: () => number;
  private readonly dshHome: string;
  private readonly claudeHome: string;
  /** 文件 mtime:size:cursor 未变则不做 read/decompress。/每线程一条。 */
  private statCache = new Map<string, string>();

  constructor(
    store: any,
    getConfig: () => any,
    getPort: () => number,
    overrides?: { dshHome?: string; claudeHome?: string },
  ) {
    this.store = store;
    this.getConfig = getConfig;
    this.getPort = getPort;
    this.dshHome = overrides?.dshHome ?? join(homedir(), '.dsh');
    this.claudeHome = overrides?.claudeHome ?? join(homedir(), '.claude');
  }

  syncThreadNow(threadId: string): TranscriptSyncResult {
    if (typeof this.store?.getThread !== 'function' ||
        typeof this.store?.updateThread !== 'function' ||
        typeof this.store?.insertSyncedMessage !== 'function') {
      throw new Error('等待主代理提供 Store.insertSyncedMessage / Store.updateThread(syncCursor)');
    }
    const thread = this.store.getThread(threadId);
    if (!thread) return { inserted: 0, sessionId: null };

    const cursor = parseCursor(thread.syncCursor);
    const fallbackCreatedAt = thread.updatedAt || new Date().toISOString();
    const cwds = this.cwdCandidates(thread);
    const ids = [thread.sessionId, thread.id].filter((id: unknown): id is string => typeof id === 'string' && !!id);
    if (!ids.length) return { inserted: 0, sessionId: thread.sessionId ?? null };

    const order: Runtime[] = this.runtimeHint(thread) === 'claude' ? ['claude', 'dsh'] : ['dsh', 'claude'];
    for (const runtime of order) {
      const found = runtime === 'dsh' ? this.findDsh(ids, cwds) : this.findClaude(ids, cwds);
      if (!found) continue;
      let mt = 0; let sz = 0;
      try { const st = statSync(found.path); mt = st.mtimeMs; sz = st.size; } catch { continue; }
      const sig = found.path + ':' + mt + ':' + sz + ':' + String(thread.syncCursor ?? '');
      if (this.statCache.get(threadId) === sig) return { inserted: 0, sessionId: found.sessionId ?? thread.sessionId ?? null };
      const result = runtime === 'dsh'
        ? this.syncDsh(thread, found.path, found.sessionId, cursor, fallbackCreatedAt)
        : this.syncClaude(thread, found.path, found.sessionId, cursor, fallbackCreatedAt);
      if (result.nextCursor) this.updateCursor(threadId, result.nextCursor);
      this.statCache.set(threadId, found.path + ':' + mt + ':' + sz + ':' + String(result.nextCursor ?? thread.syncCursor ?? ''));
      return { inserted: result.inserted, sessionId: found.sessionId ?? thread.sessionId ?? null };
    }
    return { inserted: 0, sessionId: thread.sessionId ?? null };
  }

  private cwdCandidates(thread: any): string[] {
    const cfg = this.getConfig?.() ?? {};
    const agents: any[] = Array.isArray(cfg.agents) ? cfg.agents : [];
    const ids = [thread.toAgent, thread.fromAgent].filter((id: unknown) => typeof id === 'string' && !!id);
    const out: string[] = [];
    for (const id of ids) {
      const agent = agents.find((a) => a && a.id === id);
      if (agent && typeof agent.cwd === 'string' && agent.cwd) out.push(agent.cwd);
    }
    if (typeof cfg.home === 'string' && cfg.home) out.push(cfg.home);
    out.push(process.cwd());
    return Array.from(new Set(out));
  }

  private runtimeHint(thread: any): Runtime | null {
    const cfg = this.getConfig?.() ?? {};
    const agents: any[] = Array.isArray(cfg.agents) ? cfg.agents : [];
    for (const id of [thread.toAgent, thread.fromAgent]) {
      const agent = agents.find((a) => a && a.id === id);
      if (agent?.runtime === 'dsh' || agent?.runtime === 'claude') return agent.runtime as Runtime;
    }
    return null;
  }

  private findDsh(ids: string[], cwds: string[]): { path: string; sessionId: string } | null {
    const root = join(this.dshHome, 'sessions');
    const encoded = cwds.map(encodeDshCwd);
    const dirs = (id: string) => [`session-${id}`, id];
    for (const id of ids) {
      for (const cwd of encoded) {
        for (const dir of dirs(id)) {
          const p = join(root, cwd, dir, 'session.v4.jsonl.zstd');
          if (existsSync(p)) return { path: p, sessionId: id };
        }
      }
    }
    let cwdDirs: string[] = [];
    try {
      cwdDirs = readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
    } catch { /* sessions 目录不存在 */ }
    for (const cwd of cwdDirs) {
      for (const id of ids) {
        for (const dir of dirs(id)) {
          const p = join(root, cwd, dir, 'session.v4.jsonl.zstd');
          if (existsSync(p)) return { path: p, sessionId: id };
        }
      }
    }
    return null;
  }

  private findClaude(ids: string[], cwds: string[]): { path: string; sessionId: string } | null {
    const root = join(this.claudeHome, 'projects');
    const encoded = cwds.map(encodeClaudeCwd);
    for (const id of ids) {
      for (const cwd of encoded) {
        const p = join(root, cwd, id + '.jsonl');
        if (existsSync(p)) return { path: p, sessionId: id };
      }
    }
    let projectDirs: string[] = [];
    try {
      projectDirs = readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
    } catch { /* projects 目录不存在 */ }
    for (const cwd of projectDirs) {
      for (const id of ids) {
        const p = join(root, cwd, id + '.jsonl');
        if (existsSync(p)) return { path: p, sessionId: id };
      }
    }
    return null;
  }

  private syncDsh(
    thread: any,
    path: string,
    sessionId: string,
    cursor: Cursor | null,
    fallbackCreatedAt: string,
  ): { inserted: number; nextCursor: string | null } {
    const text = zstdDecompress(readFileSync(path)).toString('utf8');
    const fromSeq = cursor?.kind === 'seq' ? cursor.value : 0;
    let maxSeq = fromSeq;
    let inserted = 0;
    for (const line of text.split('\n')) {
      if (!line.trim()) continue;
      let record: any;
      try { record = JSON.parse(line); } catch { continue; }
      if (!record || typeof record !== 'object') continue;
      const seq = Number(record.seq);
      if (Number.isFinite(seq) && seq > maxSeq) maxSeq = seq;
      if (!Number.isFinite(seq) || seq <= fromSeq) continue;
      let role: Role | null = null;
      if (record.type === 'user/message') role = 'user';
      else if (record.type === 'assistant/message') role = 'assistant';
      if (!role) continue;
      const content = role === 'user' ? record.data?.content : record.data?.message?.content;
      const body = extractText(content, role === 'assistant');
      if (!body) continue;
      // Hub 自己的会诊包装与系统提示也会写进账本；它们不是人类在原生窗口里说的话，回采会污染气泡。
      if (role === 'user' && HUB_FRAME_RE.test(body)) continue;
      inserted += this.insertOne(thread, role, body, createdAtFrom(record.time, fallbackCreatedAt), 'dsh:' + sessionId + ':seq:' + seq);
    }
    return { inserted, nextCursor: maxSeq > fromSeq ? 'seq:' + maxSeq : null };
  }

  private syncClaude(
    thread: any,
    path: string,
    sessionId: string,
    cursor: Cursor | null,
    fallbackCreatedAt: string,
  ): { inserted: number; nextCursor: string | null } {
    const buf = readFileSync(path);
    const fromOffset = cursor?.kind === 'offset' ? cursor.value : 0;
    let pos = Math.min(fromOffset, buf.length);
    if (pos > 0 && buf[pos - 1] !== 0x0a) {
      const nl = buf.indexOf(0x0a, pos);
      pos = nl === -1 ? buf.length : nl + 1;
    }
    let inserted = 0;
    while (pos < buf.length) {
      const nl = buf.indexOf(0x0a, pos);
      if (nl === -1) break;
      const lineStart = pos;
      const line = buf.subarray(pos, nl).toString('utf8');
      pos = nl + 1;
      if (!line.trim()) continue;
      let record: any;
      try { record = JSON.parse(line); } catch { continue; }
      if (!record || typeof record !== 'object' || record.isMeta === true) continue;
      const role: Role | null = record.type === 'user' ? 'user' : record.type === 'assistant' ? 'assistant' : null;
      if (!role) continue;
      const body = extractText(record.message?.content, role === 'assistant');
      if (!body) continue;
      inserted += this.insertOne(thread, role, body, createdAtFrom(record.timestamp, fallbackCreatedAt), 'claude:' + sessionId + ':offset:' + lineStart);
    }
    return { inserted, nextCursor: pos > fromOffset ? 'offset:' + pos : null };
  }

  private insertOne(thread: any, role: Role, text: string, createdAt: string, externalId: string): number {
    const toAgent = typeof thread.toAgent === 'string' && thread.toAgent ? thread.toAgent : 'unknown';
    const message = {
      id: 'sync:' + thread.id + ':' + externalId,
      threadId: thread.id,
      from: role === 'user' ? 'human' : toAgent,
      to: role === 'user' ? [toAgent] : ['human'],
      type: role === 'user' ? 'question' : 'answer',
      text,
      context: null,
      hop: 1,
      status: role === 'user' ? 'delivered' : 'answered',
      createdAt,
      externalId,
      source: 'ledger-sync',
    };
    try {
      const inserted = this.store.insertSyncedMessage(message);
      return inserted === false ? 0 : 1;
    } catch (err) {
      if (isDuplicateError(err)) return 0;
      throw err;
    }
  }

  private updateCursor(threadId: string, nextCursor: string): void {
    this.store.updateThread(threadId, { syncCursor: nextCursor });
    const after = this.store.getThread(threadId);
    if (!after || after.syncCursor !== nextCursor) {
      throw new Error('等待主代理提供 Store.updateThread 对 syncCursor 的支持');
    }
  }
}
