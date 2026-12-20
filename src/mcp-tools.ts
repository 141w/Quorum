/**
 * MCP 工具目录与分发（NEXT_PLAN Phase 4）。
 * /mcp（HTTP JSON-RPC）与 mcp-shim（stdio）共用同一份目录与分发逻辑，
 * 保证「同一个工具、两条传输、一样的行为」。
 */
import { HUB_VERSION, resolveCapabilities } from './config.js';
import { isQuorumRole } from './types.js';
import { buildHandoff } from './handoff.js';
import { clamp } from './util.js';
import { createHash } from 'node:crypto';
import { isSafeProviderSessionId } from './desktop-runtime.js';
import type { Agent, HubConfig, Thread } from './types.js';
import type { Store } from './store.js';
import type { Orchestrator } from './orchestration.js';
import type { Router } from './router.js';

export interface ToolDef {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  /** 调用所需能力（会话令牌按此校验；静态 token 视为全能力） */
  cap: 'read' | 'orchestrate' | 'submit' | 'write';
}

/** pending_request 的 read 与 respond 权限不同；目录仍声明 read，分发时按参数提权。 */
export function requiredToolCap(tool: ToolDef, args: Record<string, unknown>): ToolDef['cap'] {
  if (tool.name === 'pending_request' && args.action === 'respond') return 'submit';
  return tool.cap;
}

export interface McpContext {
  cfg: HubConfig;
  store: Store;
  router: Router;
  orchestrator: Orchestrator;
  agent: Agent;
  /** 会话令牌绑定的线程；任务图按此收窄，其余标识符由 HTTP 层统一校验。 */
  boundThread?: string | null;
}

export interface ToolOutcome {
  text: string;
  isError?: boolean;
}

/** 任务是否属于绑定线程本身或其委派子树。 */
export function taskInThreadScope(store: Store, taskId: string, threadId: string): boolean {
  const seen = new Set<string>();
  let delegation = store.getDelegation(taskId);
  while (delegation && !seen.has(delegation.id)) {
    if (delegation.childThreadId === threadId || delegation.parentThreadId === threadId) return true;
    seen.add(delegation.id);
    if (!delegation.parentThreadId) return false;
    delegation = store.getDelegationByChildThreadId(delegation.parentThreadId);
  }
  return false;
}

/** 收紧任务图，避免线程级会话令牌通过无 root 的查询看到其它任务。 */
export function scopeTaskGraph(
  store: Store,
  graph: { tasks: Array<Record<string, unknown>>; edges: Array<{ from: string; to: string; type: string }> },
  threadId: string,
): { tasks: Array<Record<string, unknown>>; edges: Array<{ from: string; to: string; type: string }> } {
  const tasks = graph.tasks.filter((task) => typeof task.taskId === 'string' && taskInThreadScope(store, task.taskId, threadId));
  const ids = new Set(tasks.map((task) => String(task.taskId)));
  return { tasks, edges: graph.edges.filter((edge) => ids.has(edge.from) && ids.has(edge.to)) };
}

const obj = (props: Record<string, unknown>, required: string[] = []): Record<string, unknown> => ({
  type: 'object', properties: props, required, additionalProperties: false,
});

/** 会话桥接工具共用：定位线程并校验调用方是否是该线程参与方（或 human/quorum 角色）。 */
function resolveSessionThread(
  ctx: McpContext,
  args: Record<string, unknown>,
  str: (v: unknown, dflt?: string) => string,
  opts: {requireToAgent?: boolean} = {},
): Thread {
  const explicitId = str(args.thread_id);
  const workspaceId = str(args.workspace_id) || undefined;
  let thread = explicitId
    ? ctx.store.getThread(explicitId)
    : ctx.store.getActiveAttachedThread(ctx.agent.id);
  if (!explicitId && workspaceId && thread && thread.workspaceId !== workspaceId) thread = null;
  // 显式 thread_id 不存在时不能静默回退到别的线程：调用方会写进无关线程。
  if (!thread && !explicitId) thread = ctx.store.findLatestThreadForAgent(ctx.agent.id, workspaceId);
  if (!thread) {
    throw new Error(explicitId
      ? '线程不存在: ' + explicitId
      : '未找到当前吸附线程；请传 thread_id 或 workspace_id');
  }
  if (workspaceId && thread.workspaceId !== workspaceId) {
    throw new Error('线程不属于工作区: ' + workspaceId);
  }
  // 会话工具只认线程参与方：privileged 角色也不能替别人写 sessionId / 回帖。
  const allowed = thread.toAgent === ctx.agent.id || (!opts.requireToAgent && thread.fromAgent === ctx.agent.id);
  if (!allowed) {
    throw new Error('无权访问线程: ' + thread.id);
  }
  return thread;
}

/** 原生会话 ID 必须过安全正则才允许写回 thread.sessionId。 */
function validatedProviderSessionId(
  args: Record<string, unknown>,
  str: (v: unknown, dflt?: string) => string,
): string | null {
  const raw = str(args.provider_session_id);
  if (!raw) return null;
  if (!isSafeProviderSessionId(raw)) {
    throw new Error('provider_session_id 不合法：只允许以字母或数字开头，随后最多 127 位字母、数字、点、下划线、冒号或连字符');
  }
  return raw;
}

export const MCP_TOOLS: ToolDef[] = [
  // ---- 兼容旧工具面（ask_agent 体系） ----
  {
    name: 'list_agents',
    description: '列出 Hub 上可以求助或委派的 Agent（id、运行时、擅长、唤醒模式、角色）。',
    inputSchema: obj({}),
    cap: 'read',
  },
  {
    name: 'ask_agent',
    description:
      '向另一个 Agent 求助（一次性问答，异步不阻塞：返回 thread_id 后用 check_thread 取结果）。' +
      '需要多轮追问、让子任务动手改代码时用 delegate_task。',
    inputSchema: obj({
      to: { type: 'string', description: '目标 Agent 的 id' },
      question: { type: 'string' },
      context: { type: 'object', description: '结构化上下文包 task_summary/question_focus/files/tried/constraints' },
      timeout_s: { type: 'number' },
      thread_id: { type: 'string', description: '续接已有线程时传入' },
    }, ['to', 'question']),
    cap: 'orchestrate',
  },
  {
    name: 'check_thread',
    description: '查询或长轮询指定线程的进度与结果（wait_s 最大 25 秒，0 表示立即返回）。',
    inputSchema: obj({ thread_id: { type: 'string' }, wait_s: { type: 'number' } }, ['thread_id']),
    cap: 'read',
  },
  {
    name: 'reply',
    description: '在指定线程里作答（被求助方本人，或人工把网页版 AI 的答案贴回来）。',
    inputSchema: obj({ thread_id: { type: 'string' }, text: { type: 'string' } }, ['thread_id', 'text']),
    cap: 'submit',
  },
  {
    name: 'post_message',
    description: '群聊频道发言；mentions 里写 quorum 会触发群主巡检。',
    inputSchema: obj({ text: { type: 'string' }, thread_id: { type: 'string' }, mentions: { type: 'array', items: { type: 'string' } } }, ['text']),
    cap: 'write',
  },
  {
    name: 'close_thread',
    description: '结束线程并记录结论（adopted / rejected / abandoned）。',
    inputSchema: obj({ thread_id: { type: 'string' }, resolution: { type: 'string' } }, ['thread_id']),
    cap: 'write',
  },

  // ---- 编排工具面（T3 Code Orchestrator 同款） ----
  {
    name: 'orchestrator_capabilities',
    description:
      '能力自省：本机已安装、已登录、可委派的 Agent 清单，各自支持的运行模式与推荐角色。' +
      '派单前先调它，避免把任务发给没配密钥或不支持委派的运行时。',
    inputSchema: obj({}),
    cap: 'read',
  },
  {
    name: 'delegate_task',
    description:
      '委派子任务：支持 role（implementation/research/review/design/test/general）、' +
      'isolation（shared/worktree，worktree 会切独立 Git Worktree 让子任务安全改代码）、' +
      'outputSchema（结构化结果契约）、clientRequestId（幂等键，重试返回原收据）、' +
      'mode（wait 阻塞到完成或超时——超时不杀任务，返回 wait_for_wakeup；async 立即返回）。',
    inputSchema: obj({
      to: { type: 'string', description: '目标 Agent 的 id' },
      task: { type: 'string', description: '任务描述（只传任务与角色，不拷贝父线程历史）' },
      role: { type: 'string', enum: ['implementation', 'research', 'review', 'design', 'test', 'general'] },
      isolation: { type: 'string', enum: ['shared', 'worktree'] },
      outputSchema: { type: 'object', description: 'JSON Schema；子任务结束前用 submit_output 提交' },
      clientRequestId: { type: 'string', description: '幂等键：同值重试返回原任务单' },
      mode: { type: 'string', enum: ['wait', 'async'] },
      timeout_s: { type: 'number' },
      parentThreadId: { type: 'string', description: '委派链上的父线程 id' },
      host: { type: 'string', description: '执行宿主 id（hub.json 的 hosts 里声明；缺省 local）' },
    }, ['to', 'task']),
    cap: 'orchestrate',
  },
  {
    name: 'task_status',
    description: '查询委派任务单：状态、答复、待决问题、结构化输出、worktree、session_id。',
    inputSchema: obj({ task_id: { type: 'string' } }, ['task_id']),
    cap: 'read',
  },
  {
    name: 'task_cancel',
    description: '取消委派任务：杀子进程、清队列、回收 worktree。',
    inputSchema: obj({ task_id: { type: 'string' } }, ['task_id']),
    cap: 'orchestrate',
  },
  {
    name: 'task_graph',
    description: '查询委派任务父子关系图：返回 tasks 与 parent→child 边；传 root_task_id 只看某条链。',
    inputSchema: obj({ root_task_id: { type: 'string' } }),
    cap: 'read',
  },
  {
    name: 'thread_send',
    description:
      '多轮追问，四态发送：auto（空闲直接发/运行中排队）、queue（排到当前轮之后）、' +
      'steer（运行中插话，运行时不支持时自动回落 queue 并如实告知）、restart（杀当前轮用新指令重开）。',
    inputSchema: obj({
      thread_id: { type: 'string' },
      message: { type: 'string' },
      sendMode: { type: 'string', enum: ['auto', 'queue', 'steer', 'restart'] },
    }, ['thread_id', 'message']),
    cap: 'orchestrate',
  },
  {
    name: 'thread_read',
    description: '按游标分页读取线程消息（cursor 取上一页的 nextCursor；被 handoff 省略的原文用它取回）。',
    inputSchema: obj({ thread_id: { type: 'string' }, cursor: { type: 'string' }, limit: { type: 'number' } }, ['thread_id']),
    cap: 'read',
  },
  {
    name: 'thread_wait',
    description: '长轮询等待线程到达终态（最多 25 秒）。子任务结束时 Hub 会主动唤醒，不要用 sleep 轮询。',
    inputSchema: obj({ thread_id: { type: 'string' }, wait_s: { type: 'number' } }, ['thread_id']),
    cap: 'read',
  },
  {
    name: 'submit_output',
    description: '提交结构化结果：按任务单的 outputSchema 校验，失败返回字段级错误可重交。',
    inputSchema: obj({ task_id: { type: 'string' }, output: { type: 'object' } }, ['task_id', 'output']),
    cap: 'submit',
  },
  {
    name: 'pending_request',
    description:
      '子任务反向提问的处理：read 取子任务卡住的问题；respond 代答并唤醒子任务续跑（需要 submit 能力）。',
    inputSchema: obj({
      task_id: { type: 'string' },
      action: { type: 'string', enum: ['read', 'respond'] },
      text: { type: 'string', description: 'respond 时的代答内容' },
    }, ['task_id']),
    cap: 'read',
  },
  {
    name: 'handoff_create',
    description:
      '生成跨厂商便携上下文包：16000 token 预算内确定性提取原始需求、最近问答、关键结果与文件清单，' +
      '附 <quorum-thread://thr_xxx> 引用；被省略的原文用 thread_read 取回。',
    inputSchema: obj({ thread_id: { type: 'string' }, budget: { type: 'number' } }, ['thread_id']),
    cap: 'read',
  },
  {
    name: 'session_bind',
    description:
      '【桌面端/原生会话桥接】拉取当前用户在 Quorum 中点击「查看 Agent」所吸附线程的上下文与工作目录，' +
      '并可将当前客户端的 provider_session_id 关联到该线程。不传 thread_id 时自动匹配当前吸附线程。',
    inputSchema: obj({
      thread_id: { type: 'string', description: '可选；缺省时自动取当前吸附给本 Agent 的活跃线程' },
      workspace_id: { type: 'string', description: '可选；按工作区筛选最近线程' },
      provider_session_id: { type: 'string', description: '可选；当前客户端的原生会话 ID' },
    }),
    cap: 'write',
  },
  {
    name: 'session_sync_turn',
    description:
      '【桌面端/原生会话桥接】当本客户端无共享本地账本时，将在原生窗口中继续对话的用户追问与本轮回答同步回 Quorum 线程（幂等去重）。',
    inputSchema: obj({
      thread_id: { type: 'string', description: '可选；缺省取当前吸附给本 Agent 的活跃线程' },
      user_message: { type: 'string', description: '可选；用户在原生窗口中新输入的追问原文' },
      assistant_message: { type: 'string', description: '本轮 Agent 的最终回复正文' },
      turn_id: { type: 'string', description: '可选幂等键' },
      provider_session_id: { type: 'string', description: '可选；顺带更新原生会话 ID' },
    }, ['assistant_message']),
    cap: 'submit',
  },
];

export function toolByName(name: string): ToolDef | undefined {
  return MCP_TOOLS.find((t) => t.name === name);
}

/** 工具分发：/mcp 与 stdio 垫片共用。返回 MCP content 文本；业务错误走 isError。 */
export async function callMcpTool(ctx: McpContext, name: string, args: Record<string, unknown>): Promise<ToolOutcome> {
  const { orchestrator, agent } = ctx;
  const str = (v: unknown, dflt = ''): string => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : dflt);
  try {
    switch (name) {
      case 'list_agents': {
        const agents = ctx.cfg.agents.map((a) => ({
          id: a.id, runtime: a.runtime, display_name: a.displayName, role: a.role,
          wake_mode: a.wakeMode, dispatchable: a.dispatchable, skills: a.skills,
        }));
        return { text: JSON.stringify(agents, null, 2) };
      }
      case 'orchestrator_capabilities': {
        const caps = {
          hub: { version: HUB_VERSION, home: ctx.cfg.home },
          agents: ctx.cfg.agents
            .filter((a) => !isQuorumRole(a.role))
            .map((a) => ({
              id: a.id, runtime: a.runtime, display_name: a.displayName,
              wake_mode: a.wakeMode, dispatchable: a.dispatchable, role: a.role,
              runtime_modes: a.wakeMode === 'consult' ? ['headless', 'delegate'] : ['manual-relay'],
              capabilities: resolveCapabilities(a),
              supports_steer: resolveCapabilities(a).steer,
              supports_session_resume: resolveCapabilities(a).sessionResume,
            })),
          limits: ctx.cfg.limits,
          recommended_roles: ['research', 'review', 'implementation', 'design', 'test', 'general'],
        };
        return { text: JSON.stringify(caps, null, 2) };
      }
      case 'ask_agent': {
        const r = await ctx.router.ask(agent, {
          to: str(args.to), question: str(args.question),
          context: args.context as never,
          timeoutS: typeof args.timeout_s === 'number' ? args.timeout_s : undefined,
          threadId: str(args.thread_id) || undefined,
          wait: false,
        });
        const text = r.asyncConsult
          ? '[' + r.threadId + '] 已异步提交给 ' + r.from + '。请用 check_thread 或 thread_wait 取结果；不要 sleep 轮询。'
          : '[' + r.threadId + '] 状态=' + r.status + (r.answer ? '\n' + r.answer : '');
        return { text };
      }
      case 'check_thread':
      case 'thread_wait': {
        const id = str(args.thread_id);
        if (!id) return { text: 'thread_id 不能为空', isError: true };
        const wantWait = name === 'thread_wait' ? 25 : 0;
        const waitS = Math.max(0, Math.min(25, Math.round(typeof args.wait_s === 'number' ? args.wait_s : wantWait)));
        const deadline = Date.now() + waitS * 1000;
        let thread = ctx.store.getThread(id);
        while (thread && (thread.status === 'submitted' || thread.status === 'working') && Date.now() < deadline) {
          await new Promise((r) => setTimeout(r, 250));
          thread = ctx.store.getThread(id);
        }
        if (!thread) return { text: '线程不存在: ' + id, isError: true };
        const msgs = ctx.store.listMessages(id);
        const last = [...msgs].reverse().find((m) => m.type === 'answer');
        const payload = {
          thread_id: id, status: thread.status, hop: thread.hop,
          answer: last ? last.text : null,
          messages: msgs.length,
          ...(thread.status === 'submitted' || thread.status === 'working' ? { next: 'wait_for_wakeup' } : {}),
        };
        return { text: JSON.stringify(payload, null, 2) };
      }
      case 'reply': {
        const r = ctx.router.reply(agent, str(args.thread_id), str(args.text));
        return { text: JSON.stringify(r) };
      }
      case 'post_message': {
        const mentions = Array.isArray(args.mentions) ? args.mentions.map(String) : [];
        let text = str(args.text);
        if (mentions.some((m) => /^(quorum|steward|群主)$/i.test(m)) && !/@(quorum|steward|群主)/i.test(text)) text = '@quorum ' + text;
        if (str(args.thread_id)) {
          const r = ctx.router.postNote(agent, str(args.thread_id), text);
          return { text: JSON.stringify(r) };
        }
        const msg = ctx.router.postGroupMessage(agent, text);
        return { text: JSON.stringify({ ok: true, message: msg }) };
      }
      case 'close_thread': {
        const r = ctx.router.closeThread(agent, str(args.thread_id), str(args.resolution, 'closed'));
        return { text: JSON.stringify(r) };
      }
      case 'delegate_task': {
        const r = await orchestrator.delegate(agent, {
          to: str(args.to), task: str(args.task),
          role: args.role as never,
          isolation: args.isolation as never,
          outputSchema: args.outputSchema as Record<string, unknown> | undefined,
          clientRequestId: str(args.clientRequestId) || undefined,
          mode: args.mode === 'async' ? 'async' : 'wait',
          timeoutS: typeof args.timeout_s === 'number' ? args.timeout_s : undefined,
          parentThreadId: str(args.parentThreadId) || undefined,
          host: str(args.host) || undefined,
        });
        return { text: JSON.stringify(r, null, 2) };
      }
      case 'task_status': {
        const st = orchestrator.taskStatus(str(args.task_id), agent.id);
        return st ? { text: JSON.stringify(st, null, 2) } : { text: '任务不存在: ' + str(args.task_id), isError: true };
      }
      case 'task_cancel':
        return { text: JSON.stringify(orchestrator.taskCancel(str(args.task_id)), null, 2) };
      case 'task_graph': {
        const graph = orchestrator.taskGraph(agent.id, str(args.root_task_id) || undefined);
        const scoped = ctx.boundThread ? scopeTaskGraph(ctx.store, graph, ctx.boundThread) : graph;
        return { text: JSON.stringify(scoped, null, 2) };
      }
      case 'thread_send': {
        const mode = str(args.sendMode, 'auto');
        const sendMode = mode === 'queue' || mode === 'steer' || mode === 'restart' ? mode : 'auto';
        const r = await orchestrator.threadSend(str(args.thread_id), str(args.message), sendMode, agent.id);
        return { text: JSON.stringify(r, null, 2) };
      }
      case 'thread_read': {
        const page = orchestrator.readThread(
          str(args.thread_id),
          str(args.cursor) || null,
          typeof args.limit === 'number' ? args.limit : 50,
        );
        return { text: JSON.stringify(page, null, 2) };
      }
      case 'submit_output': {
        const r = orchestrator.submitOutput(str(args.task_id), args.output);
        return r.ok ? { text: JSON.stringify(r) } : { text: JSON.stringify(r), isError: true };
      }
      case 'pending_request': {
        const action = str(args.action, 'read') === 'respond' ? 'respond' : 'read';
        const r = await orchestrator.pendingRequest(str(args.task_id), action, str(args.text) || undefined, agent.id);
        return { text: JSON.stringify(r, null, 2) };
      }
      case 'handoff_create': {
        const packet = orchestrator.createHandoff(
          str(args.thread_id),
          typeof args.budget === 'number' ? args.budget : undefined,
        );
        return { text: JSON.stringify(packet, null, 2) };
      }
      case 'session_bind': {
        const thread = resolveSessionThread(ctx, args, str, {requireToAgent: true});
        const providerSessionId = validatedProviderSessionId(args, str);
        const result = ctx.store.transaction(() => {
          const packet = buildHandoff(ctx.store, thread.id, 12000);
          const sessionId = providerSessionId && thread.toAgent === agent.id ? providerSessionId : thread.sessionId;
          if (sessionId !== thread.sessionId) ctx.store.updateThread(thread.id, { sessionId });
          return {
            thread_id: thread.id,
            workspace_id: thread.workspaceId ?? null,
            cwd: thread.cwd ?? null,
            sessionId: sessionId ?? null,
            context: packet,
          };
        });
        return { text: JSON.stringify(result, null, 2) };
      }
      case 'session_sync_turn': {
        const thread = resolveSessionThread(ctx, args, str, {requireToAgent: true});
        if (thread.fromAgent !== 'human' && thread.fromAgent !== 'quorum' && thread.fromAgent !== 'steward') {
          return {text: '不能向 Agent→Agent 线程写入人类消息: ' + thread.id, isError: true};
        }
        // 先校验、后变更：assistant_message 为空时不能已经改写 sessionId。
        const rawAssistantMessage = str(args.assistant_message);
        if (!rawAssistantMessage.trim()) return { text: 'assistant_message 不能为空', isError: true };
        const maxReplyChars = Number(ctx.cfg.limits?.maxReplyChars) || 8000;
        const assistantMessage = clamp(rawAssistantMessage, maxReplyChars);
        const rawTurnId = str(args.turn_id);
        if (rawTurnId && !isSafeProviderSessionId(rawTurnId)) {
          return { text: 'turn_id 不合法：只允许以字母或数字开头，随后最多 127 位字母、数字、点、下划线、冒号或连字符', isError: true };
        }
        const providerSessionId = validatedProviderSessionId(args, str);
        const userMessage = clamp(str(args.user_message), maxReplyChars);
        // 不传 turn_id 时按归一化消息内容生成确定性幂等键，避免网络重试产生重复气泡。
        const autoSeed = createHash('sha256').update(JSON.stringify([str(args.user_message), rawAssistantMessage])).digest('hex').slice(0, 24);
        const baseId = rawTurnId || 'auto-' + autoSeed;
        const createdAt = new Date().toISOString();
        const result = ctx.store.transaction(() => {
          const sessionId = providerSessionId && thread.toAgent === agent.id ? providerSessionId : thread.sessionId;
          if (sessionId !== thread.sessionId) ctx.store.updateThread(thread.id, { sessionId });
          let userInserted = false;
          if (userMessage.trim()) {
            userInserted = ctx.store.insertSyncedMessage({
              id: 'mcp_' + thread.id + '_' + baseId + '_user',
              threadId: thread.id,
              from: thread.fromAgent,
              to: [thread.toAgent],
              type: 'question',
              text: userMessage,
              context: null,
              hop: thread.hop,
              status: 'delivered',
              createdAt,
              externalId: 'mcp:' + baseId + ':user',
              source: 'mcp-sync',
            });
          }
          const assistantInserted = ctx.store.insertSyncedMessage({
            id: 'mcp_' + thread.id + '_' + baseId + '_assistant',
            threadId: thread.id,
            from: thread.toAgent,
            to: [thread.fromAgent],
            type: 'answer',
            text: assistantMessage,
            context: null,
            hop: thread.hop,
            status: 'answered',
            createdAt: new Date(Date.now() + 1).toISOString(),
            externalId: 'mcp:' + baseId + ':assistant',
            source: 'mcp-sync',
          });
          // 有新消息就 bump updatedAt（否则工作区 3s 轮询的 sig 不刷新、新消息不显示）；
          // 只有线程在途时才推进 completed；幂等重放（wroteNew=false）完全不动。
          const wroteNew = userInserted || assistantInserted;
          let status = thread.status;
          if (wroteNew) {
            const latest = ctx.store.getThread(thread.id);
            const inFlight = latest && (latest.status === 'submitted' || latest.status === 'working');
            ctx.store.updateThread(thread.id, { ...(inFlight ? { status: 'completed' } : {}), updatedAt: new Date().toISOString() });
            if (inFlight) status = 'completed';
          }
          return {
            thread_id: thread.id,
            turn_id: baseId,
            user_inserted: userInserted,
            assistant_inserted: assistantInserted,
            status: ctx.store.getThread(thread.id)?.status ?? status,
            sessionId: sessionId ?? null,
          };
        });
        return { text: JSON.stringify(result, null, 2) };
      }
      default:
        return { text: '未知工具: ' + name, isError: true };
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { text: msg, isError: true };
  }
}
