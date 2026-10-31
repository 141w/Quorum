/**
 * MCP stdio 垫片：任何支持 MCP 的 Agent（dsh / Warp 内的 CLI / claude / opencode）
 * 通过它获得 Hub 的求助与群聊能力。垫片本身不存状态，全部转发给本地 Hub 守护进程。
 *
 * 环境变量：AGENT_HUB_URL（默认 http://127.0.0.1:7676）、AGENT_HUB_TOKEN（该 Agent 的 token）。
 */
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';

const HUB_URL = (process.env.AGENT_HUB_URL ?? 'http://127.0.0.1:7676').replace(/\/+$/, '');
const TOKEN = process.env.AGENT_HUB_TOKEN ?? '';

const TOOLS = [
  {
    name: 'list_agents',
    description: '列出 Agent Hub 上可以求助的其他 Agent（id、运行时、擅长、唤醒模式）。',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'ask_agent',
    description:
      '向另一个 Agent 求助并阻塞等待答复。上下文包要结构化（task_summary / question_focus / files / tried / constraints），' +
      '不要只丢一句问题。manual 模式的 Agent（如网页版 AI）不会阻塞，返回 pending，之后用 reply 或 check 线程。',
    inputSchema: {
      type: 'object',
      properties: {
        to: { type: 'string', description: '目标 Agent 的 id（可用 list_agents 查看）' },
        question: { type: 'string', description: '要问的问题' },
        context: {
          type: 'object',
          description: '结构化上下文包',
          properties: {
            task_summary: { type: 'string' },
            question_focus: { type: 'string' },
            files: { type: 'array', items: { type: 'string' } },
            tried: { type: 'array', items: { type: 'string' } },
            constraints: { type: 'array', items: { type: 'string' } },
          },
        },
        timeout_s: { type: 'number', description: '超时秒数，默认 120，最大 600' },
        thread_id: { type: 'string', description: '续接已有线程时传入' },
      },
      required: ['to', 'question'],
      additionalProperties: false,
    },
  },
  {
    name: 'reply',
    description: '在指定线程里回复（被求助方作答，或人工把网页版 AI 的答案贴回来）。',
    inputSchema: {
      type: 'object',
      properties: {
        thread_id: { type: 'string' },
        text: { type: 'string' },
      },
      required: ['thread_id', 'text'],
      additionalProperties: false,
    },
  },
  {
    name: 'post_message',
    description:
      '在群聊里发言：带 thread_id 时贴到该线程（note，不冒充被求助方作答），不带时发到群聊频道。' +
      'mentions 里写 quorum（或 steward）会触发群主 Quorum 巡检；Quorum 负责分诊与派发任务。',
    inputSchema: {
      type: 'object',
      properties: {
        text: { type: 'string', description: '发言内容' },
        thread_id: { type: 'string', description: '可选；贴到指定线程' },
        mentions: { type: 'array', items: { type: 'string' }, description: '要 @ 的对象，如 ["quorum"]' },
      },
      required: ['text'],
      additionalProperties: false,
    },
  },
  {
    name: 'close_thread',
    description: '结束线程并记录结论（adopted / rejected / abandoned），用于统计采纳率。',
    inputSchema: {
      type: 'object',
      properties: {
        thread_id: { type: 'string' },
        resolution: { type: 'string', description: 'adopted | rejected | abandoned 或自定义说明' },
      },
      required: ['thread_id'],
      additionalProperties: false,
    },
  },
];

async function hubFetch(path: string, init: RequestInit = {}): Promise<unknown> {
  if (!TOKEN) throw new Error('缺少 AGENT_HUB_TOKEN 环境变量（该 Agent 接入 Hub 的凭证）');
  const res = await fetch(HUB_URL + path, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer ' + TOKEN,
      ...(init.headers ?? {}),
    },
  });
  const text = await res.text();
  let body: unknown = text;
  try { body = JSON.parse(text); } catch { /* 保留原文 */ }
  if (!res.ok) {
    const msg = (body as { error?: string })?.error ?? text;
    throw new Error('Hub 返回 ' + res.status + ': ' + msg);
  }
  return body;
}

const server = new Server(
  { name: 'agent-hub', version: '0.2.0' },
  { capabilities: { tools: {} } },
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: TOOLS }));

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const name = request.params.name;
  const args = (request.params.arguments ?? {}) as Record<string, unknown>;
  try {
    if (name === 'list_agents') {
      const r = (await hubFetch('/v1/agents')) as { agents: unknown[] };
      return { content: [{ type: 'text', text: JSON.stringify(r.agents, null, 2) }] };
    }
    if (name === 'ask_agent') {
      const r = await hubFetch('/v1/ask', {
        method: 'POST',
        body: JSON.stringify({
          to: args.to,
          question: args.question,
          context: args.context,
          timeout_s: args.timeout_s,
          thread_id: args.thread_id,
        }),
      });
      const out = r as { threadId: string; status: string; answer: string | null; from: string; elapsedMs: number };
      const text = out.status === 'answered'
        ? '[' + out.from + ' 的答复 · ' + out.threadId + ' · ' + out.elapsedMs + 'ms]\n' + out.answer
        : '[' + out.threadId + '] 状态=' + out.status + '（未拿到答复；manual 模式的目标稍后会 reply）';
      return { content: [{ type: 'text', text }] };
    }
    if (name === 'reply') {
      const r = await hubFetch('/v1/reply', {
        method: 'POST',
        body: JSON.stringify({ thread_id: args.thread_id, text: args.text }),
      });
      return { content: [{ type: 'text', text: JSON.stringify(r) }] };
    }
    if (name === 'post_message') {
      const mentions = Array.isArray(args.mentions) ? args.mentions.map(String) : [];
      let text = String(args.text ?? '');
      if (mentions.some((m) => /^(quorum|steward|群主)$/i.test(m)) && !/@(quorum|steward|群主)/i.test(text)) {
        text = '@quorum ' + text;
      }
      const r = args.thread_id
        ? await hubFetch('/v1/threads/' + encodeURIComponent(String(args.thread_id)) + '/note', {
            method: 'POST', body: JSON.stringify({ text }),
          })
        : await hubFetch('/v1/group/messages', { method: 'POST', body: JSON.stringify({ text }) });
      return { content: [{ type: 'text', text: JSON.stringify(r) }] };
    }
    if (name === 'close_thread') {
      const r = await hubFetch('/v1/threads/' + encodeURIComponent(String(args.thread_id)) + '/close', {
        method: 'POST',
        body: JSON.stringify({ resolution: args.resolution ?? 'closed' }),
      });
      return { content: [{ type: 'text', text: JSON.stringify(r) }] };
    }
    return { content: [{ type: 'text', text: '未知工具: ' + name }], isError: true };
  } catch (err) {
    return { content: [{ type: 'text', text: String(err instanceof Error ? err.message : err) }], isError: true };
  }
});

const transport = new StdioServerTransport();
await server.connect(transport);
console.error('[agent-hub] MCP stdio 垫片已启动，Hub: ' + HUB_URL);
