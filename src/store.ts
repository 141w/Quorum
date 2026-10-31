/**
 * SQLite 存储（node:sqlite，Node >= 22.5 内置，无原生依赖）。
 * 库文件：<home>/hub.db
 */
import { DatabaseSync } from 'node:sqlite';
import type { GroupMessage, HubEvent, Message, Thread } from './types.js';

export class Store {
  readonly db: DatabaseSync;

  constructor(path: string) {
    this.db = new DatabaseSync(path);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS threads (
        id TEXT PRIMARY KEY,
        from_agent TEXT NOT NULL,
        to_agent TEXT NOT NULL,
        title TEXT NOT NULL,
        status TEXT NOT NULL,
        hop INTEGER NOT NULL DEFAULT 1,
        tokens_used INTEGER NOT NULL DEFAULT 0,
        resolution TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS messages (
        id TEXT PRIMARY KEY,
        thread_id TEXT NOT NULL,
        sender TEXT NOT NULL,
        recipients TEXT NOT NULL,
        type TEXT NOT NULL,
        text TEXT NOT NULL,
        context_json TEXT,
        hop INTEGER NOT NULL DEFAULT 1,
        status TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_messages_thread ON messages(thread_id, created_at);
      CREATE TABLE IF NOT EXISTS events (
        seq INTEGER PRIMARY KEY AUTOINCREMENT,
        ts TEXT NOT NULL,
        kind TEXT NOT NULL,
        thread_id TEXT,
        agent_id TEXT,
        detail_json TEXT NOT NULL DEFAULT '{}'
      );
      CREATE INDEX IF NOT EXISTS idx_events_seq ON events(seq);
      CREATE TABLE IF NOT EXISTS group_messages (
        id TEXT PRIMARY KEY,
        sender TEXT NOT NULL,
        text TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_group_messages_created ON group_messages(created_at);
    `);
  }

  // ---- threads ----
  insertThread(t: Thread): void {
    this.db.prepare('INSERT INTO threads ' +
      '(id, from_agent, to_agent, title, status, hop, tokens_used, resolution, created_at, updated_at) ' +
      'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
      t.id, t.fromAgent, t.toAgent, t.title, t.status, t.hop, t.tokensUsed, t.resolution, t.createdAt, t.updatedAt);
  }

  updateThread(id: string, patch: Partial<Pick<Thread, 'status' | 'hop' | 'tokensUsed' | 'resolution' | 'updatedAt'>>): void {
    const sets: string[] = [];
    const vals: unknown[] = [];
    if (patch.status !== undefined) { sets.push('status = ?'); vals.push(patch.status); }
    if (patch.hop !== undefined) { sets.push('hop = ?'); vals.push(patch.hop); }
    if (patch.tokensUsed !== undefined) { sets.push('tokens_used = ?'); vals.push(patch.tokensUsed); }
    if (patch.resolution !== undefined) { sets.push('resolution = ?'); vals.push(patch.resolution); }
    sets.push('updated_at = ?'); vals.push(patch.updatedAt ?? new Date().toISOString());
    vals.push(id);
    this.db.prepare('UPDATE threads SET ' + sets.join(', ') + ' WHERE id = ?').run(...(vals as never[]));
  }

  getThread(id: string): Thread | null {
    const r = this.db.prepare('SELECT * FROM threads WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    return r ? rowToThread(r) : null;
  }

  listThreads(limit = 50): Thread[] {
    const rows = this.db.prepare('SELECT * FROM threads ORDER BY created_at DESC LIMIT ?').all(limit) as Record<string, unknown>[];
    return rows.map(rowToThread);
  }

  /** 删除线程及其消息、相关事件（不可恢复）。返回是否真的删掉了线程行。 */
  deleteThread(id: string): boolean {
    const info = this.db.prepare('DELETE FROM threads WHERE id = ?').run(id);
    this.db.prepare('DELETE FROM messages WHERE thread_id = ?').run(id);
    this.db.prepare('DELETE FROM events WHERE thread_id = ?').run(id);
    return Number(info.changes) > 0;
  }

  // ---- messages ----
  insertMessage(m: Message): void {
    this.db.prepare('INSERT INTO messages ' +
      '(id, thread_id, sender, recipients, type, text, context_json, hop, status, created_at) ' +
      'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
      m.id, m.threadId, m.from, JSON.stringify(m.to), m.type, m.text,
      m.context ? JSON.stringify(m.context) : null, m.hop, m.status, m.createdAt);
  }

  updateMessageStatus(id: string, status: Message['status']): void {
    this.db.prepare('UPDATE messages SET status = ? WHERE id = ?').run(status, id);
  }

  listMessages(threadId: string): Message[] {
    const rows = this.db.prepare('SELECT * FROM messages WHERE thread_id = ? ORDER BY created_at ASC').all(threadId) as Record<string, unknown>[];
    return rows.map(rowToMessage);
  }

  /** 群聊合并视图用：跨线程的最近消息（按时间正序返回） */
  listRecentMessages(limit = 100): Message[] {
    const rows = this.db.prepare('SELECT * FROM messages ORDER BY created_at DESC LIMIT ?').all(limit) as Record<string, unknown>[];
    return rows.map(rowToMessage).reverse();
  }

  // ---- 群聊频道 ----
  insertGroupMessage(m: GroupMessage): void {
    this.db.prepare('INSERT INTO group_messages (id, sender, text, created_at) VALUES (?, ?, ?, ?)')
      .run(m.id, m.from, m.text, m.createdAt);
  }

  listGroupMessages(limit = 100): GroupMessage[] {
    const rows = this.db.prepare('SELECT * FROM group_messages ORDER BY created_at DESC LIMIT ?').all(limit) as Record<string, unknown>[];
    return rows.map((r) => ({
      id: String(r.id), from: String(r.sender), text: String(r.text), createdAt: String(r.created_at),
    })).reverse();
  }

  /** 清空群聊频道全部消息及其 group.message 事件（不可恢复）。返回删除的消息条数。 */
  clearGroupMessages(): number {
    const info = this.db.prepare('DELETE FROM group_messages').run();
    this.db.prepare("DELETE FROM events WHERE kind = 'group.message'").run();
    return Number(info.changes);
  }

  // ---- events（审计日志 + SSE 推送） ----
  insertEvent(kind: string, threadId: string | null, agentId: string | null, detail: Record<string, unknown>): HubEvent {
    const ts = new Date().toISOString();
    const info = this.db.prepare('INSERT INTO events (ts, kind, thread_id, agent_id, detail_json) VALUES (?, ?, ?, ?, ?)')
      .run(ts, kind, threadId, agentId, JSON.stringify(detail));
    return { seq: Number(info.lastInsertRowid), ts, kind, threadId, agentId, detail };
  }

  listEvents(sinceSeq = 0, limit = 200): HubEvent[] {
    const rows = this.db.prepare('SELECT * FROM events WHERE seq > ? ORDER BY seq ASC LIMIT ?').all(sinceSeq, limit) as Record<string, unknown>[];
    return rows.map(rowToEvent);
  }

  /** 最近事件（倒序取，再翻正），供群主 Quorum 快照使用 */
  listRecentEvents(limit = 50): HubEvent[] {
    const rows = this.db.prepare('SELECT * FROM events ORDER BY seq DESC LIMIT ?').all(limit) as Record<string, unknown>[];
    return rows.map(rowToEvent).reverse();
  }

  close(): void { this.db.close(); }
}

function rowToThread(r: Record<string, unknown>): Thread {
  return {
    id: String(r.id), fromAgent: String(r.from_agent), toAgent: String(r.to_agent),
    title: String(r.title), status: String(r.status) as Thread['status'],
    hop: Number(r.hop), tokensUsed: Number(r.tokens_used), resolution: String(r.resolution ?? ''),
    createdAt: String(r.created_at), updatedAt: String(r.updated_at),
  };
}

function rowToMessage(r: Record<string, unknown>): Message {
  return {
    id: String(r.id), threadId: String(r.thread_id), from: String(r.sender),
    to: JSON.parse(String(r.recipients)) as string[],
    type: String(r.type) as Message['type'], text: String(r.text),
    context: r.context_json ? JSON.parse(String(r.context_json)) as Message['context'] : null,
    hop: Number(r.hop), status: String(r.status) as Message['status'],
    createdAt: String(r.created_at),
  };
}

function rowToEvent(r: Record<string, unknown>): HubEvent {
  return {
    seq: Number(r.seq), ts: String(r.ts), kind: String(r.kind),
    threadId: r.thread_id == null ? null : String(r.thread_id),
    agentId: r.agent_id == null ? null : String(r.agent_id),
    detail: JSON.parse(String(r.detail_json ?? '{}')) as Record<string, unknown>,
  };
}
