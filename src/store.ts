/**
 * SQLite 存储（node:sqlite，Node >= 22.5 内置，无原生依赖）。
 * 库文件：<home>/hub.db
 */
import { DatabaseSync } from 'node:sqlite';
import type { Delegation, GroupMessage, HubEvent, Message, MessageSource, Thread, Workspace } from './types.js';

export class Store {
  readonly db: DatabaseSync;
  private activeAttached = new Map<string, string>();
  private transactionDepth = 0;
  private savepointSeq = 0;
  private pendingMessageObservers: Array<() => void> = [];

  transaction<T>(fn: () => T): T {
    const outermost = this.transactionDepth === 0;
    const savepoint = 'quorum_sp_' + (++this.savepointSeq);
    this.db.exec(outermost ? 'BEGIN' : 'SAVEPOINT ' + savepoint);
    this.transactionDepth++;
    const observerMark = this.pendingMessageObservers.length;
    try {
      const result = fn();
      this.transactionDepth--;
      this.db.exec(outermost ? 'COMMIT' : 'RELEASE SAVEPOINT ' + savepoint);
      if (outermost) this.flushMessageObservers();
      return result;
    } catch (err) {
      this.transactionDepth--;
      if (outermost) {
        try { this.db.exec('ROLLBACK'); } catch { /* 保留原异常 */ }
        this.pendingMessageObservers = [];
      } else {
        try {
          this.db.exec('ROLLBACK TO SAVEPOINT ' + savepoint);
          this.db.exec('RELEASE SAVEPOINT ' + savepoint);
        } catch { /* 保留原异常 */ }
        this.pendingMessageObservers.length = observerMark;
      }
      throw err;
    }
  }

  private flushMessageObservers(): void {
    const pending = this.pendingMessageObservers;
    this.pendingMessageObservers = [];
    for (const notify of pending) {
      try { notify(); } catch { /* 观察者失败不影响已提交消息 */ }
    }
  }

  private notifyMessageInserted(message: Message): void {
    const observer = this.onMessageInserted;
    if (!observer) return;
    const notify = () => observer(message);
    if (this.transactionDepth > 0) this.pendingMessageObservers.push(notify);
    else { try { notify(); } catch { /* 事件写入失败不影响消息落库 */ } }
  }

  constructor(path: string) {
    this.db = new DatabaseSync(path);
    // 两个 Hub 同 home 同时启动时，建表 PRAGMA 会撞 database is locked；
    // 给 SQLite 一个等待窗口，让后到的那个在前者建完表后继续。
    this.db.exec('PRAGMA busy_timeout = 5000;');
    // busy_timeout 对 journal_mode=WAL 的头写不一定生效；同 home 双实例同时
    // 建库时这里仍可能 database is locked。启动阶段允许短重试（最多 2s）。
    let schemaErr: unknown = null;
    for (let attempt = 0; attempt < 20; attempt++) {
      try {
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
      CREATE TABLE IF NOT EXISTS delegations (
        id TEXT PRIMARY KEY,
        thread_id TEXT NOT NULL,
        child_thread_id TEXT NOT NULL,
        parent_thread_id TEXT,
        from_agent TEXT NOT NULL,
        to_agent TEXT NOT NULL,
        role TEXT NOT NULL DEFAULT 'general',
        isolation TEXT NOT NULL DEFAULT 'shared',
        status TEXT NOT NULL DEFAULT 'queued',
        client_request_id TEXT,
        session_id TEXT,
        output_json TEXT,
        output_error TEXT,
        worktree_path TEXT,
        pending_question_json TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_delegations_idem ON delegations(from_agent, client_request_id);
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
        created_at TEXT NOT NULL,
        thread_id TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_group_messages_created ON group_messages(created_at);
      CREATE TABLE IF NOT EXISTS workspaces (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        cwd TEXT NOT NULL DEFAULT '',
        agent_ids TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_workspaces_cwd ON workspaces(cwd);
        `);
        schemaErr = null;
        break;
      } catch (err) {
        if (!/database is locked|SQLITE_BUSY/i.test(String(err))) throw err;
        schemaErr = err;
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
      }
    }
    if (schemaErr) throw schemaErr;
    let syncErr: unknown = null;
    for (let attempt = 0; attempt < 20; attempt++) {
      try { this.ensureSyncSchema(); syncErr = null; break; }
      catch (err) { if (!/database is locked|SQLITE_BUSY/i.test(String(err))) throw err; syncErr = err; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100); }
    }
    if (syncErr) throw syncErr;
  }

  // ---- threads ----
  /** 老 home 升级：缺列就补（SQLite ADD COLUMN 幂等由 pragma 保证）。 */
  private ensureColumn(table: string, column: string, ddl: string): void {
    const cols = (this.db.prepare('PRAGMA table_info(' + table + ')').all() as Array<{ name: string }>).map((r) => r.name);
    if (!cols.includes(column)) {
      this.db.exec('ALTER TABLE ' + table + ' ADD COLUMN ' + column + ' ' + ddl);
    }
  }

  /** 会话接力新增列与全局幂等索引；所有入口都经过构造函数，重复执行安全。 */
  private syncSchemaReady = false;
  private ensureSyncSchema(): void {
    if (this.syncSchemaReady) return;
    this.ensureColumn('threads', 'workspace_id', 'TEXT');
    this.ensureColumn('threads', 'cwd', 'TEXT');
    this.ensureColumn('threads', 'sync_cursor', 'TEXT');
    this.ensureColumn('threads', 'external_url', 'TEXT');
    this.ensureColumn('threads', 'attached_at', 'TEXT');
    this.ensureColumn('threads', 'handoff_at', 'TEXT');
    this.ensureColumn('threads', 'session_id', 'TEXT');
    this.ensureColumn('threads', 'parent_thread_id', 'TEXT');
    this.ensureColumn('messages', 'external_id', 'TEXT');
    this.ensureColumn('messages', 'source', 'TEXT');
    this.db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_messages_external ON messages(thread_id, external_id) WHERE external_id IS NOT NULL');
    this.db.exec('CREATE INDEX IF NOT EXISTS idx_threads_workspace ON threads(workspace_id, created_at)');
    this.syncSchemaReady = true;
  }

  insertThread(t: Thread): void {
    this.ensureColumn('threads', 'session_id', 'TEXT');
    this.ensureColumn('threads', 'parent_thread_id', 'TEXT');
    this.ensureColumn('threads', 'workspace_id', 'TEXT');
    this.db.prepare('INSERT INTO threads ' +
      '(id, from_agent, to_agent, title, status, hop, tokens_used, resolution, created_at, updated_at, session_id, parent_thread_id, workspace_id, cwd, sync_cursor, external_url, attached_at) ' +
      'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
      t.id, t.fromAgent, t.toAgent, t.title, t.status, t.hop, t.tokensUsed, t.resolution, t.createdAt, t.updatedAt,
      t.sessionId ?? null, t.parentThreadId ?? null, t.workspaceId ?? null,
      t.cwd ?? null, t.syncCursor ?? null, t.externalUrl ?? null, t.attachedAt ?? null);
  }

  updateThread(id: string, patch: Partial<Pick<Thread, 'status' | 'hop' | 'tokensUsed' | 'resolution' | 'updatedAt' | 'sessionId' | 'parentThreadId' | 'workspaceId' | 'cwd' | 'syncCursor' | 'externalUrl' | 'attachedAt' | 'handoffAt'>>): void {
    const sets: string[] = [];
    const vals: unknown[] = [];
    if (patch.sessionId !== undefined) { sets.push('session_id = ?'); vals.push(patch.sessionId); }
    if (patch.parentThreadId !== undefined) { sets.push('parent_thread_id = ?'); vals.push(patch.parentThreadId); }
    if (patch.workspaceId !== undefined) { sets.push('workspace_id = ?'); vals.push(patch.workspaceId); }
    if (patch.cwd !== undefined) { sets.push('cwd = ?'); vals.push(patch.cwd); }
    if (patch.syncCursor !== undefined) { sets.push('sync_cursor = ?'); vals.push(patch.syncCursor); }
    if (patch.externalUrl !== undefined) { sets.push('external_url = ?'); vals.push(patch.externalUrl); }
    if (patch.attachedAt !== undefined) { sets.push('attached_at = ?'); vals.push(patch.attachedAt); }
    if (patch.handoffAt !== undefined) { this.ensureColumn('threads', 'handoff_at', 'TEXT'); sets.push('handoff_at = ?'); vals.push(patch.handoffAt); }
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

  /** 需要账本同步的线程：只取已吸附或有游标的，避免先 LIMIT 再内存过滤丢旧线程。 */
  listSyncableThreads(limit = 200, offset = 0): Thread[] {
    this.ensureSyncSchema();
    const rows = this.db.prepare('SELECT * FROM threads WHERE (sync_cursor IS NOT NULL OR attached_at IS NOT NULL) AND handoff_at IS NULL ORDER BY created_at DESC LIMIT ? OFFSET ?').all(limit, offset) as Record<string, unknown>[];
    return rows.map(rowToThread);
  }

  /** 工作区线程直接 SQL 过滤：不要先 listThreads(500) 再在内存过滤（>500 会静默丢历史）。 */
  listWorkspaceThreads(workspaceId: string, limit = 500): Thread[] {
    const rows = this.db.prepare('SELECT * FROM threads WHERE workspace_id = ? ORDER BY created_at DESC LIMIT ?').all(workspaceId, limit) as Record<string, unknown>[];
    return rows.map(rowToThread);
  }

  setActiveAttachedThread(agentId: string, threadId: string): void {
    this.ensureSyncSchema();
    const at = new Date().toISOString();
    this.activeAttached.set(agentId, threadId);
    this.updateThread(threadId, { attachedAt: at, updatedAt: at });
  }

  getActiveAttachedThread(agentId: string): Thread | null {
    this.ensureSyncSchema();
    const memId = this.activeAttached.get(agentId);
    if (memId) { const hit = this.getThread(memId); if (hit) return hit; }
    const row = this.db.prepare('SELECT * FROM threads WHERE to_agent = ? AND attached_at IS NOT NULL ORDER BY attached_at DESC LIMIT 1').get(agentId) as Record<string, unknown> | undefined;
    return row ? rowToThread(row) : null;
  }

  findLatestThreadForAgent(agentId: string, workspaceId?: string): Thread | null {
    const sql = workspaceId
      ? 'SELECT * FROM threads WHERE to_agent = ? AND workspace_id = ? AND status NOT IN (?, ?) AND handoff_at IS NULL ORDER BY updated_at DESC LIMIT 1'
      : 'SELECT * FROM threads WHERE to_agent = ? AND status NOT IN (?, ?) AND handoff_at IS NULL ORDER BY updated_at DESC LIMIT 1';
    const args = workspaceId ? [agentId, workspaceId, 'canceled', 'failed'] : [agentId, 'canceled', 'failed'];
    const row = this.db.prepare(sql).get(...args) as Record<string, unknown> | undefined;
    return row ? rowToThread(row) : null;
  }

  /** 删除线程及其消息、决策事件/回执和派生任务（不可恢复）。 */
  deleteThread(id: string): boolean {
    return this.transaction(() => {
      const hasTable = (name: string): boolean => Boolean(
        this.db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name),
      );
      const taskIds = new Set<string>(
        (this.db.prepare('SELECT id FROM delegations WHERE child_thread_id = ?').all(id) as Array<{ id: string }>).map((row) => String(row.id)),
      );
      if (hasTable('decision_events')) {
        const rows = this.db.prepare(`
          SELECT DISTINCT aggregate_id FROM decision_events
          WHERE aggregate_id = ?
             OR (CASE WHEN json_valid(payload_json) THEN json_extract(payload_json, '$.childThreadId') END) = ?
             OR (CASE WHEN json_valid(payload_json) THEN json_extract(payload_json, '$.threadId') END) = ?
        `).all(id, id, id) as Array<{ aggregate_id: string }>;
        for (const row of rows) taskIds.add(String(row.aggregate_id));
      }
      const aggregateIds = [id, ...taskIds];
      const marks = aggregateIds.map(() => '?').join(', ');
      if (hasTable('effect_outbox') && hasTable('decision_events')) {
        this.db.prepare('DELETE FROM effect_outbox WHERE event_seq IN (SELECT seq FROM decision_events WHERE aggregate_id IN (' + marks + '))').run(...aggregateIds);
      }
      if (hasTable('quorum_actions')) {
        this.db.prepare('DELETE FROM quorum_actions WHERE thread_id = ?').run(id);
        if (hasTable('decision_events')) {
          this.db.prepare('DELETE FROM quorum_actions WHERE event_seq IN (SELECT seq FROM decision_events WHERE aggregate_id IN (' + marks + '))').run(...aggregateIds);
        }
      }
      if (hasTable('decision_events')) {
        this.db.prepare('DELETE FROM decision_events WHERE aggregate_id IN (' + marks + ')').run(...aggregateIds);
      }
      if (hasTable('command_receipts')) {
        this.db.prepare('DELETE FROM command_receipts WHERE aggregate_id IN (' + marks + ')').run(...aggregateIds);
      }
      this.db.prepare('DELETE FROM delegations WHERE child_thread_id = ?').run(id);
      this.db.prepare('DELETE FROM messages WHERE thread_id = ?').run(id);
      this.db.prepare('DELETE FROM events WHERE thread_id = ?').run(id);
      const info = this.db.prepare('DELETE FROM threads WHERE id = ?').run(id);
      return Number(info.changes) > 0;
    });
  }

  // ---- messages ----
  /**
   * 消息落库后的可选观察者（事件内核埋点用）。
   * Store 不依赖事件内核，避免循环依赖：由 main.ts 注入一个把消息写成 thread.message 事件的回调。
   */
  onMessageInserted: ((m: Message) => void) | null = null;

  insertMessage(m: Message): void {
    this.ensureSyncSchema();
    const nm = (s: string) => s.replace(/\s+/g, ' ').trim();
    const targetNorm = nm(m.text);
    if (targetNorm) {
      const dup = this.db.prepare("SELECT text FROM messages WHERE thread_id = ? AND sender = ? AND type = ? AND source IS NOT NULL AND source <> 'hub'").all(m.threadId, m.from, m.type) as Array<{text: string}>;
      if (dup.some((r) => nm(r.text) === targetNorm)) return;
    }
    this.db.prepare('INSERT INTO messages ' +
      '(id, thread_id, sender, recipients, type, text, context_json, hop, status, created_at, external_id, source) ' +
      'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
      m.id, m.threadId, m.from, JSON.stringify(m.to), m.type, m.text,
      m.context ? JSON.stringify(m.context) : null, m.hop, m.status, m.createdAt, m.externalId ?? null, m.source ?? null);
    this.notifyMessageInserted(m);
  }

  /**
   * 同步通道幂等入库：external_id 唯一键 + 近邻同角色同类型文本指纹。
   * 返回 false 表示这条已经被 Hub / 另一通道写入，避免双气泡。
   */
  insertSyncedMessage(m: Message & {externalId: string; source: Exclude<MessageSource, 'hub'>}): boolean {
    this.ensureSyncSchema();
    const norm = (s: string) => s.replace(/\s+/g, ' ').trim();
    const targetNorm = norm(m.text);
    if (!targetNorm) return false;
    const dup = this.db.prepare("SELECT text FROM messages WHERE thread_id = ? AND sender = ? AND type = ? AND COALESCE(source,'hub') <> ?").all(m.threadId, m.from, m.type, m.source) as Array<{text: string}>;
    // 跨不同 source 的文本指纹去重覆盖整条线程（不再只看最近 6 条）；同源重复仍保留。
    if (dup.some((r) => norm(r.text) === targetNorm)) return false;
    const info = this.db.prepare('INSERT OR IGNORE INTO messages ' +
      '(id, thread_id, sender, recipients, type, text, context_json, hop, status, created_at, external_id, source) ' +
      'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
      m.id, m.threadId, m.from, JSON.stringify(m.to), m.type, m.text,
      m.context ? JSON.stringify(m.context) : null, m.hop, m.status, m.createdAt, m.externalId, m.source);
    const inserted = Number(info.changes) > 0;
    if (inserted) this.notifyMessageInserted(m);
    return inserted;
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
    this.ensureColumn('group_messages', 'thread_id', 'TEXT');
    this.db.prepare('INSERT INTO group_messages (id, sender, text, created_at, thread_id) VALUES (?, ?, ?, ?, ?)')
      .run(m.id, m.from, m.text, m.createdAt, m.threadId || null);
  }

  listGroupMessages(limit = 100): GroupMessage[] {
    this.ensureColumn('group_messages', 'thread_id', 'TEXT');
    const rows = this.db.prepare('SELECT * FROM group_messages ORDER BY created_at DESC LIMIT ?').all(limit) as Record<string, unknown>[];
    return rows.map((r) => ({
      id: String(r.id), from: String(r.sender), text: String(r.text), createdAt: String(r.created_at),
      ...(r.thread_id ? { threadId: String(r.thread_id) } : {}),
    })).reverse();
  }

  /** 清空群聊频道全部消息及其 group.message 事件（不可恢复）。返回删除的消息条数。 */
  /** F1：清空事件流（SSE 历史）。返回删除条数。 */
  clearDelegations(): number {
    const before = (this.db.prepare('SELECT COUNT(*) AS n FROM delegations').get() as { n: number }).n;
    this.db.exec('DELETE FROM delegations');
    return before;
  }

  clearEvents(): number {
    const before = (this.db.prepare('SELECT COUNT(*) AS n FROM events').get() as { n: number }).n;
    this.db.exec('DELETE FROM events');
    return before;
  }

  clearGroupMessages(): number {
    const info = this.db.prepare('DELETE FROM group_messages').run();
    this.db.prepare("DELETE FROM events WHERE kind = 'group.message'").run();
    return Number(info.changes);
  }

  // ---- delegations（delegate_task 任务单） ----
  insertDelegation(d: Delegation): void {
    this.ensureColumn('delegations', 'output_schema_json', 'TEXT');
    this.ensureColumn('delegations', 'host', 'TEXT');
    this.ensureColumn('delegations', 'worktree_base', 'TEXT');
    this.ensureColumn('delegations', 'tokens_used', 'INTEGER DEFAULT 0');
    this.db.prepare('INSERT INTO delegations ' +
      '(id, thread_id, child_thread_id, parent_thread_id, from_agent, to_agent, role, isolation, status, client_request_id, session_id, output_json, output_error, worktree_path, pending_question_json, output_schema_json, host, worktree_base, tokens_used, created_at, updated_at) ' +
      'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
      d.id, d.threadId, d.childThreadId, d.parentThreadId, d.fromAgent, d.toAgent, d.role, d.isolation, d.status,
      d.clientRequestId, d.sessionId, d.outputJson, d.outputError, d.worktreePath, d.pendingQuestionJson,
      d.outputSchemaJson ?? null, d.host ?? null, d.worktreeBase ?? null, d.tokensUsed ?? 0, d.createdAt, d.updatedAt);
  }

  updateDelegation(id: string, patch: Partial<Pick<Delegation, 'status' | 'sessionId' | 'outputJson' | 'outputError' | 'worktreePath' | 'pendingQuestionJson' | 'outputSchemaJson' | 'host' | 'tokensUsed' | 'updatedAt'>>): void {
    const sets: string[] = [];
    const vals: unknown[] = [];
    if (patch.status !== undefined) { sets.push('status = ?'); vals.push(patch.status); }
    if (patch.sessionId !== undefined) { sets.push('session_id = ?'); vals.push(patch.sessionId); }
    if (patch.outputJson !== undefined) { sets.push('output_json = ?'); vals.push(patch.outputJson); }
    if (patch.outputError !== undefined) { sets.push('output_error = ?'); vals.push(patch.outputError); }
    if (patch.worktreePath !== undefined) { sets.push('worktree_path = ?'); vals.push(patch.worktreePath); }
    if (patch.pendingQuestionJson !== undefined) { sets.push('pending_question_json = ?'); vals.push(patch.pendingQuestionJson); }
    if (patch.outputSchemaJson !== undefined) { sets.push('output_schema_json = ?'); vals.push(patch.outputSchemaJson); }
    if (patch.host !== undefined) { sets.push('host = ?'); vals.push(patch.host); }
    if (patch.tokensUsed !== undefined) { sets.push('tokens_used = ?'); vals.push(patch.tokensUsed); }
    sets.push('updated_at = ?'); vals.push(patch.updatedAt ?? new Date().toISOString());
    vals.push(id);
    this.db.prepare('UPDATE delegations SET ' + sets.join(', ') + ' WHERE id = ?').run(...(vals as never[]));
  }

  getDelegation(id: string): Delegation | null {
    const r = this.db.prepare('SELECT * FROM delegations WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    return r ? rowToDelegation(r) : null;
  }

  /** 按子线程 id 直查任务单（续接回合用，避免 listDelegations(200) 近似导致远端宿主丢失）。 */
  getDelegationByChildThreadId(childThreadId: string): Delegation | null {
    const r = this.db.prepare('SELECT * FROM delegations WHERE child_thread_id = ? ORDER BY created_at DESC LIMIT 1').get(childThreadId) as Record<string, unknown> | undefined;
    return r ? rowToDelegation(r) : null;
  }

  /** 幂等查询：同一发起方 + 同一 clientRequestId 只认第一单。 */
  getDelegationByRequestId(fromAgent: string, clientRequestId: string): Delegation | null {
    const r = this.db.prepare('SELECT * FROM delegations WHERE from_agent = ? AND client_request_id = ?').get(fromAgent, clientRequestId) as Record<string, unknown> | undefined;
    return r ? rowToDelegation(r) : null;
  }

  listDelegations(limit = 50): Delegation[] {
    const rows = this.db.prepare('SELECT * FROM delegations ORDER BY created_at DESC LIMIT ?').all(limit) as Record<string, unknown>[];
    return rows.map(rowToDelegation);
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

  // ---- workspaces ----
  listWorkspaces(): Workspace[] {
    const rows = this.db.prepare('SELECT * FROM workspaces ORDER BY created_at ASC').all() as Record<string, unknown>[];
    return rows.map(rowToWorkspace);
  }

  getWorkspace(id: string): Workspace | null {
    const row = this.db.prepare('SELECT * FROM workspaces WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    return row ? rowToWorkspace(row) : null;
  }

  insertWorkspace(w: Workspace): void {
    this.db.prepare('INSERT INTO workspaces (id, name, cwd, agent_ids, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)').run(
      w.id, w.name, w.cwd, JSON.stringify(w.agentIds), w.createdAt, w.updatedAt);
  }

  updateWorkspace(id: string, patch: Partial<Pick<Workspace, 'name' | 'cwd' | 'agentIds' | 'updatedAt'>>): void {
    const sets: string[] = [];
    const vals: unknown[] = [];
    if (patch.name !== undefined) { sets.push('name = ?'); vals.push(patch.name); }
    if (patch.cwd !== undefined) { sets.push('cwd = ?'); vals.push(patch.cwd); }
    if (patch.agentIds !== undefined) { sets.push('agent_ids = ?'); vals.push(JSON.stringify(patch.agentIds)); }
    if (patch.updatedAt !== undefined) { sets.push('updated_at = ?'); vals.push(patch.updatedAt); }
    if (!sets.length) return;
    vals.push(id);
    this.db.prepare('UPDATE workspaces SET ' + sets.join(', ') + ' WHERE id = ?').run(...(vals as Array<string | number>));
  }

  deleteWorkspace(id: string): void {
    this.ensureColumn('threads', 'workspace_id', 'TEXT');
    this.db.prepare('UPDATE threads SET workspace_id = NULL WHERE workspace_id = ?').run(id);
    this.db.prepare('DELETE FROM workspaces WHERE id = ?').run(id);
  }
  close(): void { this.db.close(); }
}

function rowToWorkspace(r: Record<string, unknown>): Workspace {
  let agentIds: string[] = [];
  try { agentIds = JSON.parse(String(r.agent_ids ?? '[]')) as string[]; } catch { agentIds = []; }
  return {
    id: String(r.id), name: String(r.name), cwd: String(r.cwd ?? ''),
    agentIds: Array.isArray(agentIds) ? agentIds.map(String) : [],
    createdAt: String(r.created_at), updatedAt: String(r.updated_at),
  };
}
function rowToThread(r: Record<string, unknown>): Thread {
  return {
    id: String(r.id), fromAgent: String(r.from_agent), toAgent: String(r.to_agent),
    title: String(r.title), status: String(r.status) as Thread['status'],
    hop: Number(r.hop), tokensUsed: Number(r.tokens_used), resolution: String(r.resolution ?? ''),
    createdAt: String(r.created_at), updatedAt: String(r.updated_at),
    sessionId: r.session_id == null ? undefined : String(r.session_id),
    parentThreadId: r.parent_thread_id == null ? undefined : String(r.parent_thread_id),
    workspaceId: r.workspace_id == null ? undefined : String(r.workspace_id),
    cwd: r.cwd == null ? undefined : String(r.cwd),
    syncCursor: r.sync_cursor == null ? undefined : String(r.sync_cursor),
    externalUrl: r.external_url == null ? undefined : String(r.external_url),
    attachedAt: r.attached_at == null ? undefined : String(r.attached_at),
    handoffAt: r.handoff_at == null ? undefined : String(r.handoff_at),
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
    externalId: r.external_id == null ? undefined : String(r.external_id),
    source: r.source == null ? undefined : String(r.source) as Message['source'],
  };
}

function rowToDelegation(r: Record<string, unknown>): Delegation {
  return {
    id: String(r.id), threadId: String(r.thread_id), childThreadId: String(r.child_thread_id),
    parentThreadId: r.parent_thread_id == null ? null : String(r.parent_thread_id),
    fromAgent: String(r.from_agent), toAgent: String(r.to_agent),
    role: String(r.role) as Delegation['role'], isolation: String(r.isolation) as Delegation['isolation'],
    status: String(r.status) as Delegation['status'],
    clientRequestId: r.client_request_id == null ? null : String(r.client_request_id),
    sessionId: r.session_id == null ? null : String(r.session_id),
    outputJson: r.output_json == null ? null : String(r.output_json),
    outputError: r.output_error == null ? null : String(r.output_error),
    worktreePath: r.worktree_path == null ? null : String(r.worktree_path),
    pendingQuestionJson: r.pending_question_json == null ? null : String(r.pending_question_json),
    outputSchemaJson: r.output_schema_json == null ? null : String(r.output_schema_json),
    host: r.host == null ? null : String(r.host),
    worktreeBase: r.worktree_base == null ? null : String(r.worktree_base),
    tokensUsed: Number(r.tokens_used ?? 0),
    createdAt: String(r.created_at), updatedAt: String(r.updated_at),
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
