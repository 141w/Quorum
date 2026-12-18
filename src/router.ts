/**
 * Router：ask_agent / reply / close_thread 的核心流程。
 * 负责任务：解析 @、建线程、跳数与预算控制、频率限制、拉起会诊实例、落库与事件广播。
 */
import { isQuorumRole } from './types.js';
import type { Agent, ContextPackage, GroupMessage, HubConfig, Message, Thread } from './types.js';
import type { Store } from './store.js';
import type { Waker } from './waker.js';
import { resolveAgent, resolveCapabilities } from './config.js';
import { canonicalRuntime, isDesktopSessionLocked } from './desktop-runtime.js';
import { buildHeadlessResumeArgs, extractProviderSessionId } from './session-extract.js';
import { normalizeContext, renderConsultPrompt } from './prompt.js';
import { clamp, estimateTokens, nowIso, shortId } from './util.js';

export type EventSink = (kind: string, threadId: string | null, agentId: string | null, detail: Record<string, unknown>) => void;

export class HubError extends Error {
  constructor(message: string, readonly code: string, readonly status = 400) {
    super(message);
  }
}

/** 人类显式 @ 成员时的每分钟上限：比 ratePerMin 宽松，避免连点几个 Agent 就被拒。 */
const HUMAN_MENTION_RATE_PER_MIN = 30;

export interface AskInput {
  to: string;
  question: string;
  context?: Partial<ContextPackage>;
  timeoutS?: number;
  /** 续接已有线程（跳数 +1） */
  threadId?: string;
  /** 是否阻塞等待会诊结果；false 时立即返回 pending 并后台执行 */
  wait?: boolean;
  /** 线程创建后立刻回调（用于先发占位消息再等答案） */
  onThreadCreated?: (threadId: string) => void;
  /** 人类在群聊里显式 @ 成员：放宽每分钟限流 */
  humanMention?: boolean;
  /** 线程所属工作区；工作区会话专用。 */
  workspaceId?: string;
  /** 工作区会话 cwd，覆盖 Agent 默认工作目录。 */
  cwd?: string;
}

export interface AskResult {
  threadId: string;
  status: string;
  answer: string | null;
  from: string;
  elapsedMs: number;
  tokensEstimated: number;
  messageId: string;
  /** true 表示已提交后台异步会诊（consult 模式 wait=false） */
  asyncConsult?: boolean;
}

export class Router {
  /** 每个 Agent 的求助时间戳滑窗（频率限制） */
  private askWindow = new Map<string, number[]>();

  constructor(
    private cfg: HubConfig,
    private store: Store,
    private waker: Waker,
    private emit: EventSink,
  ) {}

  setConfig(cfg: HubConfig): void {
    this.cfg = cfg;
  }

  agentByToken(token: string): Agent | undefined {
    return this.cfg.agents.find((a) => a.token === token);
  }

  // ---------------------------------------------------------------- ask_agent

  async ask(fromAgent: Agent, input: AskInput): Promise<AskResult> {
    const target = resolveAgent(this.cfg, input.to);
    if (!target) throw new HubError('找不到目标 Agent: ' + input.to + '（可用 id / 运行时 / 显示名）', 'agent_not_found', 404);
    if (target.id === fromAgent.id) throw new HubError('不能向自己求助', 'self_ask', 400);
    if (isQuorumRole(target.role)) {
      throw new HubError('群主 Quorum 不接受普通求助；请在群聊里 @Quorum（或 @steward）发言，由它巡检处理', 'steward_not_consultant', 400);
    }
    const question = (input.question ?? '').trim();
    if (!question) throw new HubError('question 不能为空', 'empty_question', 400);

    const timeoutS = Math.min(Math.max(1, input.timeoutS ?? this.cfg.limits.consultTimeoutS), 600);
    let effectiveCwd = String(input.cwd || target.cwd || '').trim();

    // 所有「会拒绝」的检查都必须在建线程之前：否则被拒的请求会留下一条
    // 永远 submitted 的孤儿线程（实测踩过：连问 4 次，前 3 次 429，日志里多 3 条没下文的线程）。
    if (target.wakeMode !== 'manual') {
      const active = this.waker.activeCount(target.id);
      if (active >= this.cfg.limits.maxConcurrentPerAgent) {
        throw new HubError('Agent ' + target.id + ' 正在会诊中（并发上限 ' + this.cfg.limits.maxConcurrentPerAgent + '），请稍后重试', 'agent_busy', 429);
      }
    }
    // 频率限制同样前置：放在建线程之后会让 429 留下僵尸线程。
    const humanSender = fromAgent.role === 'human' || fromAgent.id === 'human';
    if (!humanSender) this.checkRate(fromAgent.id, { humanMention: input.humanMention === true });

    // 线程：新建或续接
    let thread: Thread;
    let runTarget: Agent = target;
    if (input.threadId) {
      const existing = this.store.getThread(input.threadId);
      if (!existing) throw new HubError('线程不存在: ' + input.threadId, 'thread_not_found', 404);
      if (existing.status === 'canceled' || existing.status === 'failed') {
        throw new HubError('线程已结束，不能续接: ' + input.threadId, 'thread_closed', 400);
      }
      // 续接时 existing.cwd 优先于 target.cwd：否则不传 cwd 的续接会把工作区目录覆盖成 Agent 默认目录。
      effectiveCwd = String(input.cwd || existing.cwd || target.cwd || '').trim();
      const lockCwd = effectiveCwd;
      if (target.wakeMode !== 'manual' && existing.sessionId && resolveCapabilities(target).sessionResume) {
        const lock = isDesktopSessionLocked(target.runtime || target.id, lockCwd, existing.sessionId);
        if (lock.locked) throw new HubError(lock.reason || '桌面会话正在使用', 'desktop_session_locked', 409);
        const resumeArgs = buildHeadlessResumeArgs(target, existing.sessionId);
        if (resumeArgs) runTarget = {...target, wake: {...target.wake, args: resumeArgs, ...(canonicalRuntime(target.runtime) === 'codex' ? {parse: 'jsonl'} : {})}};
      }
      // 人类在工作区会话里连续追问不走「Agent 跳数」预算：hop 是给 Agent 委派链的。
      // 若把人类追问也累加，同一工作区会话四问后就 hop_limit 429 并 blockThread。
      const humanFollowUp = fromAgent.role === 'human' || fromAgent.id === 'human';
      const hop = humanFollowUp ? existing.hop : existing.hop + 1;
      if (!humanFollowUp && hop > this.cfg.limits.maxHops) {
        this.blockThread(existing, '跳数超限（>' + this.cfg.limits.maxHops + '），自动挂起并通知人');
        throw new HubError('线程跳数超过上限 ' + this.cfg.limits.maxHops + '，已挂起', 'hop_limit', 429);
      }
      thread = existing;
      this.store.updateThread(thread.id, { hop, status: 'working', cwd: lockCwd, updatedAt: nowIso() });
      thread.hop = hop;
    } else {
      thread = {
        id: shortId('thr'),
        fromAgent: fromAgent.id,
        toAgent: target.id,
        title: question.slice(0, 60),
        status: 'submitted',
        hop: 1,
        tokensUsed: 0,
        resolution: '',
        createdAt: nowIso(),
        updatedAt: nowIso(),
        workspaceId: input.workspaceId,
        cwd: effectiveCwd || undefined,
      };
      this.store.insertThread(thread);
      this.emit('thread.created', thread.id, fromAgent.id, { to: target.id, title: thread.title });
      // 线程已经落库，可以让调用方先发一条占位消息（带 threadId），再去等答案。
      try { input.onThreadCreated?.(thread.id); } catch { /* 回调失败不影响会诊 */ }
    }

    const ctx = normalizeContext(input.context, question);
    const msg: Message = {
      id: shortId('msg'),
      threadId: thread.id,
      from: fromAgent.id,
      to: [target.id],
      type: 'question',
      text: question,
      context: ctx,
      hop: thread.hop,
      status: 'pending',
      createdAt: nowIso(),
    };
    this.store.insertMessage(msg);
    this.emit('message.created', thread.id, fromAgent.id, { messageId: msg.id, type: 'question', to: target.id });

    // 预算检查（粗估）。需要 thread.id 才能估算 prompt，所以只能在建线程之后；
    // 但拒绝时用 blockThread 把状态落到 blocked 并通知人，不会留下永远 submitted 的僵尸线程。
    const estIn = estimateTokens(renderConsultPrompt({ from: fromAgent, target, question, context: ctx, threadId: thread.id }));
    if (thread.tokensUsed + estIn > this.cfg.limits.budgetTokens) {
      this.blockThread(thread, 'token 预算超限（>' + this.cfg.limits.budgetTokens + '），自动挂起并通知人');
      throw new HubError('线程 token 预算超限，已挂起', 'budget_limit', 429);
    }

    // 模式 C：人工转发（网页版 AI 等）——不阻塞，等人/其他 Agent  reply
    if (target.wakeMode === 'manual') {
      this.store.updateThread(thread.id, { status: 'working', updatedAt: nowIso() });
      this.emit('ask.pending_manual', thread.id, target.id, { note: '目标为 manual 模式，等待人工或其他 Agent 回复' });
      return { threadId: thread.id, status: 'pending', answer: null, from: target.id, elapsedMs: 0, tokensEstimated: 0, messageId: msg.id };
    }

    // 拉起会诊实例（方案 4.5 模式 A）——并发检查已在建线程前做过
    this.store.updateThread(thread.id, { status: 'working', updatedAt: nowIso() });
    this.store.updateMessageStatus(msg.id, 'delivered');
    this.emit('consult.started', thread.id, target.id, { agent: target.id, runtime: target.runtime, timeoutS });

    const prompt = renderConsultPrompt({ from: fromAgent, target, question, context: ctx, threadId: thread.id });

    if (input.wait === false) {
      void this.finishConsult(thread, msg, fromAgent, runTarget, prompt, timeoutS, effectiveCwd).catch((err) => {
        this.emit('consult.finished', thread.id, target.id, { ok: false, error: String(err) });
      });
      return { threadId: thread.id, status: 'pending', answer: null, from: target.id, elapsedMs: 0, tokensEstimated: 0, messageId: msg.id, asyncConsult: true };
    }

    return await this.finishConsult(thread, msg, fromAgent, runTarget, prompt, timeoutS, effectiveCwd);
  }

  private async finishConsult(
    thread: Thread,
    msg: Message,
    fromAgent: Agent,
    target: Agent,
    prompt: string,
    timeoutS: number,
    cwdOverride = '',
  ): Promise<AskResult> {
    const runCwd = cwdOverride || thread.cwd || target.cwd || '';
    const res = await this.waker.run(target, prompt, timeoutS, thread.id, runCwd ? { cwdOverride: runCwd } : undefined);

    // 取消检查必须在超时判断之前：用户取消会杀掉子进程，waker 往往以 timedOut 返回，
    // 先判 timedOut 会把 canceled 覆盖成 failed，取消按钮看起来「没生效」。
    const latest = this.store.getThread(thread.id);
    if (latest && latest.status === 'canceled') {
      this.store.updateMessageStatus(msg.id, 'expired');
      return {
        threadId: thread.id, status: 'canceled', answer: null, from: target.id,
        elapsedMs: res.elapsedMs, tokensEstimated: res.tokensEstimated, messageId: msg.id,
      };
    }

    if (res.timedOut) {
      this.store.updateMessageStatus(msg.id, 'expired');
      this.store.updateThread(thread.id, { status: 'failed', updatedAt: nowIso() });
      this.emit('consult.timeout', thread.id, target.id, { timeoutS });
      return { threadId: thread.id, status: 'expired', answer: null, from: target.id, elapsedMs: res.elapsedMs, tokensEstimated: res.tokensEstimated, messageId: msg.id };
    }

    // 无输出时不要把 stderr 拼进正文：stderr 可能很长、含路径或密钥片段，
    // 正文只给一句人能看懂的话，细节留给事件日志与会诊详情。
    const answer = clamp(
      res.text || ('执行失败（exit=' + String(res.exitCode) + '），详情见会诊。'),
      this.cfg.limits.maxReplyChars,
    );
    const sessionId = extractProviderSessionId(target, res.rawStdout ?? '');
    const answerMsg: Message = {
      id: shortId('msg'),
      threadId: thread.id,
      from: target.id,
      to: [fromAgent.id],
      type: 'answer',
      text: answer,
      context: null,
      hop: thread.hop,
      status: 'answered',
      createdAt: nowIso(),
    };
    this.store.insertMessage(answerMsg);
    this.store.updateMessageStatus(msg.id, 'answered');
    // 起不来 / 非零退出 / 空输出都算失败：线程记 failed，答案消息仍插入（让求助方看到失败原因）
    this.store.updateThread(thread.id, {
      status: res.ok ? 'completed' : 'failed',
      tokensUsed: thread.tokensUsed + res.tokensEstimated,
      ...(sessionId ? { sessionId } : {}),
      ...(runCwd ? { cwd: runCwd } : {}),
      updatedAt: nowIso(),
    });
    this.emit('consult.finished', thread.id, target.id, {
      ok: res.ok, elapsedMs: res.elapsedMs, tokensEstimated: res.tokensEstimated, exitCode: res.exitCode,
    });
    this.emit('message.created', thread.id, target.id, { messageId: answerMsg.id, type: 'answer', to: fromAgent.id });

    return {
      threadId: thread.id,
      status: res.ok ? 'answered' : 'failed',
      answer,
      from: target.id,
      elapsedMs: res.elapsedMs,
      tokensEstimated: res.tokensEstimated,
      messageId: answerMsg.id,
    };
  }

  // ---------------------------------------------------------------- reply

  reply(fromAgent: Agent, threadId: string, text: string): { ok: true; messageId: string } {
    const thread = this.store.getThread(threadId);
    if (!thread) throw new HubError('线程不存在: ' + threadId, 'thread_not_found', 404);
    // 身份校验：只有被求助方本人能作答。
    // manual 例外仅限 human 角色（人工 / 网页版 AI 代答）：桌面 Agent 没有 wake.command
    // 也会被归正为 manual，若照样放行，任何假身份都能代答别人的线程。
    const manualHuman = fromAgent.wakeMode === 'manual' && fromAgent.role === 'human';
    if (fromAgent.id !== thread.toAgent && !manualHuman) {
      throw new HubError('只有被求助方（' + thread.toAgent + '）能在本线程作答', 'not_participant', 403);
    }
    const body = (text ?? '').trim();
    if (!body) throw new HubError('text 不能为空', 'empty_text', 400);
    const clamped = clamp(body, this.cfg.limits.maxReplyChars);
    const msg: Message = {
      id: shortId('msg'),
      threadId,
      from: fromAgent.id,
      to: [thread.fromAgent, thread.toAgent],
      type: 'answer',
      text: clamped,
      context: null,
      hop: thread.hop,
      status: 'answered',
      createdAt: nowIso(),
    };
    this.store.insertMessage(msg);
    this.store.updateThread(threadId, { status: 'completed', updatedAt: nowIso() });
    this.emit('message.created', threadId, fromAgent.id, { messageId: msg.id, type: 'answer', manual: true });
    return { ok: true, messageId: msg.id };
  }

  // ---------------------------------------------------------------- Quorum 贴条

  /** Quorum 在某个线程里贴一条 note；不改线程状态，不冒充被求助方作答 */
  postNote(fromAgent: Agent, threadId: string, text: string): { ok: true; messageId: string } {
    const thread = this.store.getThread(threadId);
    if (!thread) throw new HubError('线程不存在: ' + threadId, 'thread_not_found', 404);
    const isParticipant = fromAgent.id === thread.fromAgent || fromAgent.id === thread.toAgent;
    if (!isParticipant && !isQuorumRole(fromAgent.role) && fromAgent.role !== 'human' && fromAgent.wakeMode !== 'manual') {
      throw new HubError('只有参与方、Quorum 或人类可以在本线程贴条', 'not_participant', 403);
    }
    const body = (text ?? '').trim();
    if (!body) throw new HubError('text 不能为空', 'empty_text', 400);
    const msg: Message = {
      id: shortId('msg'),
      threadId,
      from: fromAgent.id,
      to: [thread.fromAgent, thread.toAgent],
      type: 'note',
      text: clamp(body, this.cfg.limits.maxReplyChars),
      context: null,
      hop: thread.hop,
      status: 'delivered',
      createdAt: nowIso(),
    };
    this.store.insertMessage(msg);
    this.emit('message.created', threadId, fromAgent.id, {
      messageId: msg.id, type: 'note', text: msg.text, quorum: isQuorumRole(fromAgent.role),
    });
    return { ok: true, messageId: msg.id };
  }

  /** 群聊频道发言（不属于任何线程）；Quorum 公告、人类插话都走这里 */
  postGroupMessage(fromAgent: Agent, text: string, threadId?: string | null): GroupMessage {
    const body = (text ?? '').trim();
    if (!body) throw new HubError('text 不能为空', 'empty_text', 400);
    const msg: GroupMessage = {
      id: shortId('gmsg'),
      from: fromAgent.id,
      text: clamp(body, this.cfg.limits.maxReplyChars),
      createdAt: nowIso(),
      threadId: threadId || undefined,
    };
    this.store.insertGroupMessage(msg);
    // threadId 必须进事件 detail：SSE 客户端要靠它即时渲染「会诊详情」入口，
    // 只存库不带事件的话，页面得等下一次全量刷新才看得到。
    this.emit('group.message', null, fromAgent.id, {
      messageId: msg.id, text: msg.text, from: fromAgent.id,
      ...(msg.threadId ? { threadId: msg.threadId } : {}),
    });
    return msg;
  }

  // ---------------------------------------------------------------- close_thread

  closeThread(fromAgent: Agent, threadId: string, resolution: string): { ok: true } {
    const thread = this.store.getThread(threadId);
    if (!thread) throw new HubError('线程不存在: ' + threadId, 'thread_not_found', 404);
    if (thread.status === 'canceled' || thread.status === 'failed') {
      throw new HubError('线程已关闭（' + thread.status + '），不能重复关闭', 'already_closed', 400);
    }
    const closeManualHuman = fromAgent.wakeMode === 'manual' && fromAgent.role === 'human';
    if (fromAgent.id !== thread.fromAgent && fromAgent.id !== thread.toAgent && !closeManualHuman && !isQuorumRole(fromAgent.role)) {
      throw new HubError('只有线程参与方或 Quorum 可以关闭线程', 'not_participant', 403);
    }
    this.store.updateThread(threadId, { status: 'canceled', resolution, updatedAt: nowIso() });
    this.emit('thread.closed', threadId, fromAgent.id, { resolution });
    return { ok: true };
  }

  /**
   * 取消正在进行的会诊：杀掉子进程、吊销临时会话、把线程标为 canceled。
   * 与 closeThread 的区别：closeThread 只改状态，运行中的实例会继续跑到结束再回写；
   * cancelThread 会真正中断，避免「点了取消却还在烧 token」。
   */
  cancelThread(fromAgent: Agent, threadId: string): { ok: true; killed: number } {
    const thread = this.store.getThread(threadId);
    if (!thread) throw new HubError('线程不存在: ' + threadId, 'thread_not_found', 404);
    // 只有参与方、human 或 Quorum 能取消。这里不能用 wakeMode==='manual'：
    // 任何注册成 manual 的 Agent 都能据此杀掉别人的进程，影响比 closeThread 大得多。
    const isParticipant = fromAgent.id === thread.fromAgent || fromAgent.id === thread.toAgent;
    if (!isParticipant && fromAgent.role !== 'human' && !isQuorumRole(fromAgent.role)) {
      throw new HubError('只有线程参与方或 Quorum 可以取消线程', 'not_participant', 403);
    }
    // 只有运行中的线程才需要取消；completed 也必须拒绝，
    // 否则一次成功的会诊会被覆盖成 canceled，结果丢失。
    if (thread.status !== 'working' && thread.status !== 'submitted') {
      throw new HubError('线程已结束（' + thread.status + '），无需取消', 'already_closed', 400);
    }
    const killed = this.waker.stopThread(threadId);
    this.store.updateThread(threadId, { status: 'canceled', resolution: 'canceled-by-user', updatedAt: nowIso() });
    this.emit('thread.canceled', threadId, fromAgent.id, { killed });
    return { ok: true, killed };
  }

  // ---------------------------------------------------------------- 删除（不可恢复）

  /**
   * 删除线程：线程行、全部消息、相关事件一起删，不可恢复。
   * 会诊中（working）/ 已提交（submitted）的线程不让删——先急停或等它结束，
   * 否则删掉后台实例回写时会留下孤儿消息。
   */
  deleteThread(fromAgent: Agent, threadId: string): { ok: true; deleted: boolean } {
    const thread = this.store.getThread(threadId);
    if (!thread) throw new HubError('线程不存在: ' + threadId, 'thread_not_found', 404);
    if (thread.status === 'working' || thread.status === 'submitted') {
      throw new HubError('线程正在会诊中（' + thread.status + '），不能删除；请先急停或等待结束', 'thread_active', 409);
    }
    if (fromAgent.id !== thread.fromAgent && fromAgent.id !== thread.toAgent && fromAgent.wakeMode !== 'manual' && !isQuorumRole(fromAgent.role)) {
      throw new HubError('只有线程参与方或 Quorum 可以删除线程', 'not_participant', 403);
    }
    const deleted = this.store.deleteThread(threadId);
    this.emit('thread.deleted', threadId, fromAgent.id, {
      title: thread.title, from: thread.fromAgent, to: thread.toAgent,
    });
    return { ok: true, deleted };
  }

  /** 清空群聊频道消息（不可恢复）：人类 / Quorum / manual 身份可操作 */
  clearGroupMessages(fromAgent: Agent): { ok: true; cleared: number } {
    if (fromAgent.role !== 'human' && !isQuorumRole(fromAgent.role) && fromAgent.wakeMode !== 'manual') {
      throw new HubError('只有人类、Quorum 或 manual 身份可以清空频道', 'not_participant', 403);
    }
    const cleared = this.store.clearGroupMessages();
    this.emit('group.cleared', null, fromAgent.id, { cleared });
    return { ok: true, cleared };
  }

  // ---------------------------------------------------------------- 内部

  private blockThread(thread: Thread, reason: string): void {
    this.store.updateThread(thread.id, { status: 'failed', resolution: reason, updatedAt: nowIso() });
    this.emit('limit.hit', thread.id, thread.fromAgent, { reason, maxHops: this.cfg.limits.maxHops, budgetTokens: this.cfg.limits.budgetTokens });
  }

  private checkRate(agentId: string, opts?: { humanMention?: boolean }): void {
    const now = Date.now();
    const win = (this.askWindow.get(agentId) ?? []).filter((t) => now - t < 60_000);
    // 人类在群聊里显式 @ 成员时放宽：那是人主动发起的，不该被「每分钟求助次数」拦下。
    // 人类 @ 的放宽值走配置，运营可以调；未配置时回退到默认 30。
    const limit = opts?.humanMention
      ? (this.cfg.limits.humanMentionRatePerMin ?? HUMAN_MENTION_RATE_PER_MIN)
      : this.cfg.limits.ratePerMin;
    if (win.length >= limit) {
      throw new HubError('触发频率限制（' + limit + ' 次/分钟），已挂起并通知人', 'rate_limit', 429);
    }
    win.push(now);
    this.askWindow.set(agentId, win);
  }
}
