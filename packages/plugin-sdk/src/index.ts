/**
 * @quorum/plugin-sdk
 *
 * Quorum 插件协议 v1：stdio + JSON Lines 的 JSON-RPC 2.0。
 * 只依赖 Node 标准库，兼容 Node >= 22.19 与 Bun 的 Node API 子集。
 */
import { createInterface } from 'node:readline';
import process from 'node:process';

export type AgentState = 'busy' | 'waiting' | 'idle';
export type JsonRpcId = string | number | null;

export interface PluginAgent {
  id: string;
  cwd?: string;
}

export interface StatusParams {
  now: string;
  agents: PluginAgent[];
}

export interface StatusResult {
  state: AgentState;
  since?: string;
  pid?: number;
  cwd?: string;
}

export interface InitializeParams {
  protocol: number;
  host?: string;
  version?: string;
  runtime?: string;
}

export interface InitializeResult {
  protocol: 1;
  runtime: string;
  capabilities: string[];
}

export interface JsonRpcRequest {
  jsonrpc: '2.0';
  id?: JsonRpcId;
  method: string;
  params?: unknown;
}

export interface JsonRpcError {
  code: number;
  message: string;
  data?: unknown;
}

export interface JsonRpcResponse {
  jsonrpc: '2.0';
  id: JsonRpcId;
  result?: unknown;
  error?: JsonRpcError;
}

export interface PluginDefinition {
  /** 必须与 plugin.json 的 runtime 完全一致。 */
  runtime: string;
  /** 默认 ['status']。 */
  capabilities?: string[];
  /** 处理 status；无法判断时返回 null，不要猜测。 */
  status: (params: StatusParams) => StatusResult | null | Promise<StatusResult | null>;
  /** 可选日志，只写 stderr，不污染 stdout 协议。 */
  log?: (message: string) => void;
  /** 可选：自定义 initialize 校验/回调。 */
  onInitialize?: (params: InitializeParams) => void | Promise<void>;
}

const PROTOCOL = 1;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function validId(value: unknown): value is JsonRpcId {
  return value === null || typeof value === 'string' || (typeof value === 'number' && Number.isFinite(value));
}

function requestId(msg: unknown): JsonRpcId {
  return isRecord(msg) && validId(msg.id) ? msg.id : null;
}

function validState(value: unknown): value is AgentState {
  return value === 'busy' || value === 'waiting' || value === 'idle';
}

/** RFC3339 时间戳；宿主会直接 time.Parse，畸形值应在这里就被拒绝。 */
const RFC3339 = /^\d{4}-\d{2}-\d{2}[Tt]\d{2}:\d{2}:\d{2}(\.\d+)?([Zz]|[+-]\d{2}:\d{2})$/;

function validSince(value: string): boolean {
  return RFC3339.test(value) && !Number.isNaN(Date.parse(value));
}

function validateResult(result: StatusResult | null): StatusResult | null {
  if (result === null || result === undefined) return null;
  if (!validState(result.state)) {
    throw new Error('status.state must be busy | waiting | idle');
  }
  if (result.since !== undefined && (typeof result.since !== 'string' || !validSince(result.since))) {
    throw new Error('status.since must be an RFC3339 timestamp');
  }
  if (result.pid !== undefined && (!Number.isSafeInteger(result.pid) || result.pid < 0)) {
    throw new Error('status.pid must be a non-negative safe integer');
  }
  if (result.cwd !== undefined && typeof result.cwd !== 'string') {
    throw new Error('status.cwd must be a string');
  }
  return result;
}

function errorResponse(id: JsonRpcId, code: number, message: string): JsonRpcResponse {
  return { jsonrpc: '2.0', id, error: { code, message } };
}

/** 纯函数：处理一条 JSON-RPC 消息，便于单测与自定义宿主复用。每条消息都会得到一条响应。 */
export async function handleMessage(def: PluginDefinition, msg: unknown): Promise<JsonRpcResponse> {
  if (!isRecord(msg)) return errorResponse(null, -32600, 'invalid request');
  const id = validId(msg.id) ? msg.id : null;
  if (msg.jsonrpc !== '2.0' || typeof msg.method !== 'string' || (msg.id !== undefined && !validId(msg.id))) {
    return errorResponse(id, -32600, 'invalid request');
  }
  if (msg.params !== undefined && !isRecord(msg.params)) {
    return errorResponse(id, -32602, 'params must be an object');
  }
  try {
    if (msg.method === 'initialize') {
      const params = (msg.params ?? {}) as unknown as InitializeParams;
      if (typeof params.protocol !== 'number' || !Number.isInteger(params.protocol) || params.protocol !== PROTOCOL) {
        return errorResponse(id, -32602, 'protocol mismatch: expected ' + PROTOCOL);
      }
      if (params.runtime !== undefined && (typeof params.runtime !== 'string' || params.runtime !== def.runtime)) {
        return errorResponse(id, -32602, 'runtime mismatch: expected ' + def.runtime);
      }
      await def.onInitialize?.(params);
      const result: InitializeResult = {
        protocol: 1,
        runtime: def.runtime,
        capabilities: def.capabilities ?? ['status'],
      };
      return { jsonrpc: '2.0', id, result };
    }
    if (msg.method === 'status') {
      const params = (msg.params ?? {}) as unknown as StatusParams;
      if (typeof params.now !== 'string' || !Array.isArray(params.agents)) {
        return errorResponse(id, -32602, 'params.now must be a string and params.agents must be an array');
      }
      const result = validateResult(await def.status({
        now: params.now,
        agents: params.agents,
      }));
      return { jsonrpc: '2.0', id, result };
    }
    if (msg.method === 'shutdown') {
      return { jsonrpc: '2.0', id, result: {} };
    }
    return errorResponse(id, -32601, 'method not found: ' + msg.method);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return errorResponse(id, -32000, message);
  }
}

function write(message: JsonRpcResponse): void {
  try {
    process.stdout.write(JSON.stringify(message) + '\n');
  } catch {
    // stdout 已关闭：宿主正在退出，异步错误由 stdout 的 error 处理。
  }
}

function isNotification(msg: unknown): boolean {
  return isRecord(msg) && msg.jsonrpc === '2.0' && typeof msg.method === 'string' && msg.id === undefined;
}

/**
 * 启动插件主循环：逐行读 stdin，处理后写 stdout。
 * 收到 shutdown 或 stdin EOF 后等待在途请求与 stdout 排空再退出，并设有兜底超时。
 */
export function runPlugin(def: PluginDefinition): void {
  const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
  let closed = false;
  let initialized = false;
  let shuttingDown = false;
  // 宿主一次只有一个在途调用：请求按到达顺序串行执行，回复也按同样顺序写出。
  // shutdown 必须等这条队列排空，否则排在前面的 status 回复会丢在退出之后。
  let queue: Promise<void> = Promise.resolve();
  const stop = (): void => {
    if (closed) return;
    closed = true;
    rl.close();
    let settled = false;
    const finish = (): void => {
      if (settled) return;
      settled = true;
      clearTimeout(fallback);
      process.exit(0);
    };
    // 兜底超时避免卡住的处理函数让 sidecar 无法退出。
    const fallback = setTimeout(finish, 1000);
    fallback.unref?.();
    void queue.then(() => {
      try {
        process.stdout.write('', () => finish());
      } catch {
        finish();
      }
    }, finish);
  };
  // EPIPE 等异步 stdout 错误不应变成未捕获异常。
  process.stdout.on('error', stop);
  rl.on('line', (line) => {
    if (shuttingDown) return;
    const trimmed = line.trim();
    if (!trimmed) return;
    let msg: unknown;
    let parseError = false;
    try {
      msg = JSON.parse(trimmed);
    } catch {
      parseError = true;
    }
    // The host has one pending call: execute and write replies in arrival order.
    queue = queue.then(async () => {
      if (shuttingDown) return;
      if (parseError) {
        write(errorResponse(null, -32700, 'parse error'));
        return;
      }
      // 宿主只发请求；没有 method 却带 result/error 的帧是宿主响应（本 SDK 从不发请求），
      // 直接丢弃，避免把 -32600 错误帧回灌进 stdout 污染协议。
      if (isRecord(msg) && typeof msg.method !== 'string' && ('result' in msg || 'error' in msg)) return;
      if (!initialized && isRecord(msg) && msg.jsonrpc === '2.0' && msg.method === 'status' && (msg.id === undefined || validId(msg.id))) {
        // JSON-RPC 通知（无 id）不回复。
        if (!isNotification(msg)) write(errorResponse(requestId(msg), -32002, 'server not initialized'));
        return;
      }
      let response: JsonRpcResponse;
      try {
        response = await handleMessage(def, msg);
      } catch (err) {
        response = errorResponse(requestId(msg), -32000, err instanceof Error ? err.message : String(err));
      }
      // 通知不产生任何 stdout 帧：宿主 readLoop 只把整数 id 匹配到在途请求，
      // 无 id 的帧一律丢弃（不是 fatal），回帧只会污染协议，所以这里不写。
      if (!isNotification(msg)) write(response);
      if (isRecord(msg) && msg.method === 'initialize' && response.result !== undefined) initialized = true;
      if (isRecord(msg) && msg.method === 'shutdown' && response.result !== undefined) {
        shuttingDown = true;
        stop();
      }
    });
  });
  rl.on('close', stop);
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}

/** 简写：定义一个只有 status 能力的插件并立即运行。 */
export function defineStatusPlugin(options: {
  runtime: string;
  status: PluginDefinition['status'];
  capabilities?: string[];
}): void {
  runPlugin({ runtime: options.runtime, status: options.status, capabilities: options.capabilities });
}