/**
 * MCP stdio 垫片：任何支持 MCP 的 Agent（dsh / Warp 内的 CLI / claude / opencode）
 * 通过它获得 Hub 的求助、群聊与编排能力。垫片本身不存状态、不重复实现工具，
 * 全部转发给本地 Hub 的 /mcp HTTP 端点（同一份工具目录与分发逻辑）。
 *
 * 环境变量：AGENT_HUB_URL（默认 http://127.0.0.1:7676）、AGENT_HUB_TOKEN（该 Agent 的 token）。
 */
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';
import { MCP_TOOLS } from './mcp-tools.js';
import { HUB_VERSION } from './config.js';

const HUB_URL = (process.env.AGENT_HUB_URL ?? 'http://127.0.0.1:7676').replace(/\/+$/, '');
const TOKEN = process.env.AGENT_HUB_TOKEN ?? '';

/** 转发一次 JSON-RPC 调用到 Hub 的 /mcp 端点。 */
async function hubRpc(method: string, params: unknown, signal?: AbortSignal): Promise<Record<string, unknown>> {
  if (!TOKEN) throw new Error('缺少 AGENT_HUB_TOKEN 环境变量（该 Agent 接入 Hub 的凭证）');
  const res = await fetch(HUB_URL + '/mcp', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer ' + TOKEN,
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: Date.now() % 2147483647, method, params }),
    signal,
  });
  const text = await res.text();
  let body: { result?: Record<string, unknown>; error?: { message?: string } };
  try {
    body = JSON.parse(text) as typeof body;
  } catch {
    throw new Error('Hub 返回了非 JSON 响应（' + res.status + '）：' + text.slice(0, 200));
  }
  if (body.error) throw new Error(body.error.message ?? 'Hub MCP 错误');
  return body.result ?? {};
}

const server = new Server(
  { name: 'agent-hub', version: HUB_VERSION },
  { capabilities: { tools: {} } },
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: MCP_TOOLS }));

server.setRequestHandler(CallToolRequestSchema, async (request, extra) => {
  const name = request.params.name;
  const args = (request.params.arguments ?? {}) as Record<string, unknown>;
  try {
    const result = await hubRpc('tools/call', { name, arguments: args }, extra.signal);
    const content = Array.isArray(result.content) ? result.content : [];
    return {
      content: content as Array<{ type: 'text'; text: string }>,
      ...(result.isError ? { isError: true } : {}),
    };
  } catch (err) {
    return { content: [{ type: 'text', text: String(err instanceof Error ? err.message : err) }], isError: true };
  }
});

const transport = new StdioServerTransport();
await server.connect(transport);
console.error('[agent-hub] MCP stdio 垫片已启动（转发 ' + HUB_URL + '/mcp，工具 ' + MCP_TOOLS.length + ' 个）');
