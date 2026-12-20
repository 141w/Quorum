/**
 * 本机 ledger 会话接力：把 DSH / Claude 的本地 transcript 增量同步进 Hub 线程。
 * 第一阶段只认两种文件：session.v4.jsonl.zstd 与 projects/*.jsonl。
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { homedir } from 'node:os';
import { join } from 'node:path';
import * as zlib from 'node:zlib';
import type { Store } from './store.js';
import type { HubConfig, Message, Thread } from './types.js';
import { canonicalRuntime, encodeDshCwdDir, isSafeProviderSessionId, resolveDshHome } from './desktop-runtime.js';

type LedgerRuntime = 'dsh' | 'claude' | 'qoder';
type LedgerRecord = {seq?: unknown; type?: unknown; isMeta?: boolean; time?: unknown; timestamp?: unknown; message?: {content?: unknown}; data?: {content?: unknown; message?: {content?: unknown}}; [key: string]: unknown};
type Cursor = { kind: 'seq' | 'offset'; value: number };
type Role = 'user' | 'assistant';

const TOOL_BLOCK_TYPES = new Set(['tool-call', 'tool_call', 'tool-use', 'tool_use', 'tool-result', 'tool_result']);

export const encodeDshCwd = encodeDshCwdDir;

/** Claude 的目录名规则：/ 与空白都折叠成 -，两端各补一个 -。 */
export function encodeClaudeCwd(cwd: string): string {
  const core = cwd.replace(/^\/+|\/+$/g, '');
  return '-' + core.replace(/[\s/]+/g, '-');
}

function zstdDecompress(buf: Buffer): Buffer {
  const fn = (zlib as unknown as { zstdDecompressSync?: (input: Buffer, options?: { maxOutputLength?: number }) => Buffer }).zstdDecompressSync;
  if (typeof fn !== 'function') throw new Error('当前 Node 不支持 zstdDecompressSync，需要 Node >= 22.19');
  return fn(buf, { maxOutputLength: MAX_DECOMPRESSED_LEDGER_BYTES });
}

function parseCursor(raw: unknown): Cursor | null {
  if (typeof raw !== 'string') return null;
  const m = /^(seq|offset):(\d+)$/.exec(raw);
  if (!m) return null;
  const value = Number(m[2]);
  return Number.isSafeInteger(value) ? { kind: m[1] as Cursor['kind'], value } : null;
}

function parseDshSeq(value: unknown): number | null {
  const candidate = typeof value === 'string' && /^[0-9]+$/.test(value) ? Number(value) : value;
  return typeof candidate === 'number' && Number.isSafeInteger(candidate) && candidate >= 0 ? candidate : null;
}

function isToolBlock(block: unknown): boolean {
  return !!block && typeof block === 'object' && TOOL_BLOCK_TYPES.has(String((block as { type?: unknown }).type));
}

/** 只取 text 块；reasoning / thinking / tool 块不进 Hub 消息流。 */
function extractText(content: unknown, dropRecordIfTool: boolean): string | null {
  if (typeof content === 'string') return content.trim() ? content : null;
  if (!Array.isArray(content)) return null;
  void dropRecordIfTool; // 同条消息可能 text + tool 混合：逐块跳过 tool，不整条丢弃文本
  const parts: string[] = [];
  for (const block of content) {
    if (!block || typeof block !== 'object' || isToolBlock(block)) continue;
    const blockType = (block as {type?: unknown}).type;
    if (blockType === 'reasoning' || blockType === 'thinking') continue;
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
  /** 是否找到了对应 ledger 文件。false 供调用方做未解析退避。 */
  matched?: boolean;
  /** 文件过大而暂缓同步，避免在事件循环内解压超大账本。 */
  deferred?: boolean;
  reason?: string;
}

const MAX_LEDGER_BYTES = 16 * 1024 * 1024;
const MAX_DECOMPRESSED_LEDGER_BYTES = 64 * 1024 * 1024;

const HUB_FRAME_RE = /^\s*(?:Agent Hub 拉起的|你是 Agent Hub 委派的子任务执行者|续接线程 |Hub 已通过 --resume|<system-reminder>|\[Agent Hub)/;

export class TranscriptSyncer {
  private readonly store: Store;
  private readonly getConfig: () => HubConfig;
  private readonly getPort: () => number;
  private readonly dshHome: string;
  private readonly claudeHome: string;
  /** 文件 mtime:size:cursor 未变则不做 read/decompress。/每线程一条。 */
  private statCache = new Map<string, string>();
  private fileHeadCache = new Map<string, string>();
  private resolvedCache = new Map<string, {path: string; sessionId: string; runtime: LedgerRuntime}>();

  constructor(
    store: Store,
    getConfig: () => HubConfig,
    getPort: () => number,
    overrides?: { dshHome?: string; claudeHome?: string },
  ) {
    this.store = store;
    this.getConfig = getConfig;
    this.getPort = getPort;
    this.dshHome = overrides?.dshHome ?? resolveDshHome();
    this.claudeHome = overrides?.claudeHome ?? join(homedir(), '.claude');
  }

  syncThreadNow(threadId: string): TranscriptSyncResult {
    if (typeof this.store?.getThread !== 'function' ||
        typeof this.store?.updateThread !== 'function' ||
        typeof this.store?.insertSyncedMessage !== 'function') {
      throw new Error('等待主代理提供 Store.insertSyncedMessage / Store.updateThread(syncCursor)');
    }
    const thread = this.store.getThread(threadId);
    if (!thread) return { inserted: 0, sessionId: null, matched: false };
    if (thread.handoffAt != null) return { inserted: 0, sessionId: thread.sessionId ?? null, matched: false };

    let cursor = parseCursor(thread.syncCursor);
    const fallbackCreatedAt = thread.updatedAt || new Date().toISOString();
    const cwds = this.cwdCandidates(thread);
    const hint = this.runtimeHint(thread);
    const safeSessionId = typeof thread.sessionId === 'string' && isSafeProviderSessionId(thread.sessionId) ? thread.sessionId : null;
    const safeThreadId = isSafeProviderSessionId(thread.id) ? thread.id : null;
    let ids = [safeSessionId, safeThreadId].filter((id: unknown): id is string => typeof id === 'string' && !!id);
    if (!ids.length) {
      // 设计中的后置认领：attachedAt 之后新出现的 provider session 文件自动回填 sessionId。
      const discovered = this.discoverSession(thread, hint);
      if (!discovered) return { inserted: 0, sessionId: null, matched: false };
      this.store.updateThread(thread.id, { sessionId: discovered.sessionId, syncCursor: 'seq:0' });
      thread.sessionId = discovered.sessionId;
      thread.syncCursor = 'seq:0';
      cursor = parseCursor(thread.syncCursor);
      ids = [discovered.sessionId, safeThreadId].filter((id: unknown): id is string => typeof id === 'string' && !!id);
    }
    const order: LedgerRuntime[] = hint === 'dsh' ? ['dsh', 'claude', 'qoder']
      : hint === 'claude' ? ['claude', 'qoder', 'dsh']
      : hint === 'qoder' ? ['qoder', 'claude', 'dsh']
      : ['dsh', 'claude', 'qoder'];
    let found: {path: string; sessionId: string; runtime: LedgerRuntime} | null = null;
    const cached = this.resolvedCache.get(threadId);
    if (cached && existsSync(cached.path) && (!thread.sessionId || cached.sessionId === thread.sessionId)) {
      found = cached;
    } else {
      this.resolvedCache.delete(threadId);
      for (const runtime of order) {
        const f = runtime === 'dsh' ? this.findDsh(ids, cwds) : this.findClaude(ids, cwds);
        if (f) { found = {...f, runtime}; this.resolvedCache.set(threadId, found); break; }
      }
    }
    if (!found) return { inserted: 0, sessionId: thread.sessionId ?? null, matched: false };
    let mt = 0; let sz = 0;
    try { const st = statSync(found.path); mt = st.mtimeMs; sz = st.size; } catch { this.resolvedCache.delete(threadId); return { inserted: 0, sessionId: found.sessionId ?? thread.sessionId ?? null, matched: false }; }
    if (sz > MAX_LEDGER_BYTES) return { inserted: 0, sessionId: found.sessionId ?? thread.sessionId ?? null, matched: true, deferred: true, reason: 'ledger_too_large' };
    const sig = found.path + ':' + mt + ':' + sz + ':' + String(thread.syncCursor ?? '');
    if (this.statCache.get(threadId) === sig) return { inserted: 0, sessionId: found.sessionId ?? thread.sessionId ?? null, matched: true };
    const result: { inserted: number; nextCursor: string | null; deferred?: boolean; reason?: string } = found.runtime === 'dsh'
      ? this.syncDsh(thread, found.path, found.sessionId, cursor, fallbackCreatedAt)
      : this.syncClaude(thread, found.path, found.sessionId, cursor, fallbackCreatedAt);
    if (result.nextCursor) this.updateCursor(threadId, result.nextCursor);
    this.statCache.set(threadId, found.path + ':' + mt + ':' + sz + ':' + String(result.nextCursor ?? thread.syncCursor ?? ''));
    return { inserted: result.inserted, sessionId: found.sessionId ?? thread.sessionId ?? null, matched: true, ...(result.deferred ? {deferred: true, reason: result.reason} : {}) };
  }

  private claimedSessionIds(): Set<string> {
    const out = new Set<string>();
    try { for (const t of this.store.listThreads(500)) { if (t.sessionId) out.add(t.sessionId); } } catch { /* 读失败不阻塞认领 */ }
    return out;
  }

  private discoverSession(thread: Thread, hint: LedgerRuntime | null): { sessionId: string } | null {
    if (thread.sessionId || !thread.attachedAt || !thread.cwd) return null;
    const attachedAt = Date.parse(thread.attachedAt);
    if (!Number.isFinite(attachedAt)) return null;
    const cutoff = attachedAt - 2000;
    const claimed = this.claimedSessionIds();
    const cwd = String(thread.cwd || '');
    const candidates: Array<{ sessionId: string; path: string; mtimeMs: number }> = [];
    if (!hint || hint === 'dsh') {
      const dshRoot = join(this.dshHome, 'sessions', encodeDshCwdDir(cwd));
      if (existsSync(dshRoot)) {
        for (const entry of readdirSync(dshRoot, { withFileTypes: true })) {
          if (!entry.isDirectory()) continue;
          const p = join(dshRoot, entry.name, 'session.v4.jsonl.zstd');
          if (!existsSync(p)) continue;
          try { const st = statSync(p); if (st.mtimeMs < cutoff) continue; const sessionId = entry.name.startsWith('session-') ? entry.name.slice('session-'.length) : entry.name; if (!isSafeProviderSessionId(sessionId) || claimed.has(sessionId)) continue; candidates.push({ sessionId, path: p, mtimeMs: st.mtimeMs }); } catch { /* continue */ }
        }
      }
    }
    if (!hint || hint === 'claude' || hint === 'qoder') {
      const encoded = encodeClaudeCwd(cwd);
      const roots = !hint
        ? [
            join(this.claudeHome, 'projects'),
            join(homedir(), '.qoder', 'projects'),
            join(homedir(), '.qoder-cn', 'projects'),
          ]
        : hint === 'claude'
          ? [join(this.claudeHome, 'projects')]
          : [
              join(homedir(), '.qoder', 'projects'),
              join(homedir(), '.qoder-cn', 'projects'),
           ];
      for (const root of roots) {
        const dir = join(root, encoded);
        if (!existsSync(dir)) continue;
        for (const entry of readdirSync(dir, { withFileTypes: true })) {
          if (!entry.isFile() || !entry.name.endsWith('.jsonl')) continue;
          const p = join(dir, entry.name);
          try { const st = statSync(p); if (st.mtimeMs < cutoff) continue; const sessionId = entry.name.slice(0, -'.jsonl'.length); if (!isSafeProviderSessionId(sessionId) || claimed.has(sessionId)) continue; candidates.push({ sessionId, path: p, mtimeMs: st.mtimeMs }); } catch { /* continue */ }
        }
      }
    }
    return candidates.sort((a, b) => b.mtimeMs - a.mtimeMs)[0] ?? null;
  }

  private cwdCandidates(thread: Thread): string[] {
    const cfg = this.getConfig?.() ?? {} as HubConfig;
    const agents = Array.isArray(cfg.agents) ? cfg.agents : [];
    const ids = [thread.toAgent, thread.fromAgent].filter((id: unknown) => typeof id === 'string' && !!id);
    const out: string[] = [];
    if (thread.cwd) out.push(thread.cwd);
    for (const id of ids) {
      const agent = agents.find((a) => a && a.id === id);
      if (agent && typeof agent.cwd === 'string' && agent.cwd) out.push(agent.cwd);
    }
    if (typeof cfg.home === 'string' && cfg.home) out.push(cfg.home);
    out.push(process.cwd());
    return Array.from(new Set(out));
  }

  private runtimeHint(thread: Thread): LedgerRuntime | null {
    const cfg = this.getConfig?.() ?? {} as HubConfig;
    const agents = Array.isArray(cfg.agents) ? cfg.agents : [];
    for (const id of [thread.toAgent, thread.fromAgent]) {
      const agent = agents.find((a) => a && a.id === id);
      const family = canonicalRuntime(agent?.runtime || '');
      if (family === 'dsh' || family === 'claude' || family === 'qoder') return family as LedgerRuntime;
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
    const roots = [
      join(this.claudeHome, 'projects'),
      join(homedir(), '.qoder', 'projects'),
      join(homedir(), '.qoder-cn', 'projects'),
    ];
    const encoded = cwds.map(encodeClaudeCwd);
    for (const root of roots) {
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
    }
    return null;
  }

  private syncDsh(
    thread: Thread,
    path: string,
    sessionId: string,
    cursor: Cursor | null,
    fallbackCreatedAt: string,
  ): { inserted: number; nextCursor: string | null; deferred?: boolean; reason?: string } {
    let text: string;
    try { text = zstdDecompress(readFileSync(path)).toString('utf8'); }
    catch { return { inserted: 0, nextCursor: null, deferred: true, reason: 'ledger_decompress_failed_or_too_large' }; }
    const fromSeq = cursor?.kind === 'seq' ? cursor.value : 0;
    let maxSeq = fromSeq;
    let inserted = 0;
    for (const line of text.split('\n')) {
      if (!line.trim()) continue;
      let record: LedgerRecord;
      try { record = JSON.parse(line); } catch { continue; }
      if (!record || typeof record !== 'object') continue;
      const seq = parseDshSeq(record.seq);
      if (seq !== null && seq > maxSeq) maxSeq = seq;
      if (seq !== null && seq <= fromSeq) continue;
      let role: Role | null = null;
      if (record.type === 'user/message') role = 'user';
      else if (record.type === 'assistant/message') role = 'assistant';
      if (!role) continue;
      const content = role === 'user' ? record.data?.content : record.data?.message?.content;
      const body = extractText(content, role === 'assistant');
      if (!body) continue;
      // Hub 自己的会诊包装与系统提示也会写进账本；它们不是人类在原生窗口里说的话，回采会污染气泡。
      if (role === 'user' && HUB_FRAME_RE.test(body)) continue;
      // 非数字 seq 仍可能是有效消息：用稳定行哈希导入，数字游标只跟真实 seq。
      const key = seq === null
        ? 'raw:' + createHash('sha256').update(line).digest('hex').slice(0, 20)
        : 'seq:' + seq;
      inserted += this.insertOne(thread, role, body, createdAtFrom(record.time, fallbackCreatedAt), 'dsh:' + sessionId + ':' + key);
    }
    return { inserted, nextCursor: maxSeq > fromSeq ? 'seq:' + maxSeq : null };
  }

  private syncClaude(
    thread: Thread,
    path: string,
    sessionId: string,
    cursor: Cursor | null,
    fallbackCreatedAt: string,
  ): { inserted: number; nextCursor: string | null } {
    const buf = readFileSync(path);
    const rawFromOffset = cursor?.kind === 'offset' ? cursor.value : 0;
    // 文件被截断/轮转：从 0 重读（external_id 唯一索引防重复），并把游标写回新位置。
    const firstNl = buf.indexOf(0x0a);
    const head = createHash('sha256').update(buf.subarray(0, firstNl < 0 ? buf.length : firstNl)).digest('hex').slice(0, 20);
    const prevHead = this.fileHeadCache.get(thread.id);
    const rotated = prevHead != null && prevHead !== head;
    this.fileHeadCache.set(thread.id, head);
    const fromOffset = (rotated || rawFromOffset > buf.length) ? 0 : rawFromOffset;
    let pos = fromOffset;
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
      let record: LedgerRecord;
      try { record = JSON.parse(line); } catch { continue; }
      if (!record || typeof record !== 'object' || record.isMeta === true) continue;
      const role: Role | null = record.type === 'user' ? 'user' : record.type === 'assistant' ? 'assistant' : null;
      if (!role) continue;
      const body = extractText(record.message?.content, role === 'assistant');
      if (!body) continue;
      // 与 syncDsh 一致：Hub 自己写进 transcript 的提示词不是人类在原生窗口说的话，不能回采。
      if (role === 'user' && HUB_FRAME_RE.test(body)) continue;
      const contentHash = createHash('sha256').update(body).digest('hex').slice(0, 20);
      const key = record.uuid ? 'uuid:' + String(record.uuid) : 'ts:' + String(record.timestamp ?? '') + ':' + contentHash;
      inserted += this.insertOne(thread, role, body, createdAtFrom(record.timestamp, fallbackCreatedAt), 'claude:' + sessionId + ':' + key);
    }
    return { inserted, nextCursor: pos > fromOffset ? 'offset:' + pos : null };
  }

  private insertOne(thread: Thread, role: Role, text: string, createdAt: string, externalId: string): number {
    const toAgent = typeof thread.toAgent === 'string' && thread.toAgent ? thread.toAgent : 'unknown';
    const message: Message & {externalId: string; source: 'ledger-sync'} = {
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
  }
}
