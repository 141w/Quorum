/**
 * Agent Hub — P0 最小 MVP 共享类型
 * 消息结构对齐方案 4.4；线程状态对齐 A2A Task 状态。
 */

/** Agent 运行时类型。第一版验证过：dsh（headless profile）、claude（-p 无头）、pi（源码构建）。 */
export type Runtime = 'dsh' | 'claude' | 'codex' | 'opencode' | 'pi' | 'generic' | 'human';

/** 唤醒模式：A=无头会诊实例（默认）；C=人工转发（网页版 AI）。 */
export type WakeMode = 'consult' | 'manual';

/**
 * 群聊角色：
 * - member：普通成员，只能求助/作答；
 * - steward：群主，可观察全局、派发任务、贴条、关闭线程；
 * - human：人类观察员，manual 模式的受信例外。
 */
export type AgentRole = 'member' | 'steward' | 'human';

/** 会诊实例输出的解析方式。 */
export type ParseMode = 'raw' | 'claude-json' | 'jsonl';

export interface WakeSpec {
  /** 可执行命令，如 claude / dsh / codex */
  command: string;
  /** 命令参数；问题文本默认经 stdin 送入（见 stdinPrompt） */
  args: string[];
  /** 是否把会诊提示词写到 stdin */
  stdinPrompt: boolean;
  /** 输出解析方式 */
  parse: ParseMode;
  /** 附加环境变量 */
  env?: Record<string, string>;
}

export interface Agent {
  id: string;
  runtime: Runtime;
  displayName: string;
  cwd: string;
  /** 擅长什么，供 list_agents 展示 */
  skills: string[];
  wakeMode: WakeMode;
  wake: WakeSpec;
  /** 群聊角色（旧配置缺省时按 runtime/id 推断） */
  role: AgentRole;
  /** 是否允许群主向它派发任务；默认 true */
  dispatchable: boolean;
  /** 该 Agent 接入 Hub 所用的 token（install 时写入其 MCP 配置） */
  token: string;
  createdAt: string;
}

export type ThreadStatus = 'submitted' | 'working' | 'completed' | 'failed' | 'canceled';
export type MessageType = 'question' | 'answer' | 'note' | 'system';
export type MessageStatus = 'pending' | 'delivered' | 'answered' | 'expired' | 'blocked';

/** 结构化上下文包（方案 4.3） */
export interface ContextPackage {
  task_summary: string;
  question_focus: string;
  files: string[];
  tried: string[];
  constraints: string[];
}

export interface Thread {
  id: string;
  fromAgent: string;
  toAgent: string;
  title: string;
  status: ThreadStatus;
  hop: number;
  tokensUsed: number;
  resolution: string;
  createdAt: string;
  updatedAt: string;
}

export interface Message {
  id: string;
  threadId: string;
  from: string;
  to: string[];
  type: MessageType;
  text: string;
  context: ContextPackage | null;
  hop: number;
  status: MessageStatus;
  createdAt: string;
}

/** 群聊频道消息（不属于任何线程，群主公告/人类发言） */
export interface GroupMessage {
  id: string;
  from: string;
  text: string;
  createdAt: string;
}

/** 审计事件（也推给 Web UI / SSE） */
export interface HubEvent {
  seq: number;
  ts: string;
  kind: string;
  threadId: string | null;
  agentId: string | null;
  detail: Record<string, unknown>;
}

/**
 * 群主（steward）配置。
 * 群主只读群状态、输出结构化动作；真正执行动作的是 Hub，限额与校验也在 Hub。
 */
export interface StewardConfig {
  enabled: boolean;
  /** 群主 Agent 的 id，默认 steward */
  agentId: string;
  /** auto=直接执行动作；suggest=只记录建议，不派发/不代答 */
  mode: 'auto' | 'suggest';
  /** 传给 pi 的模型（如 anthropic/claude-sonnet-4-5）与 provider；留空用 pi 自身配置 */
  model?: string;
  provider?: string;
  /** 定时巡检间隔（秒）；只在有未结束线程时触发 */
  intervalS: number;
  /** 事件触发后的防抖（毫秒），避免一次求助引发多轮巡检 */
  debounceMs: number;
  /** 单次巡检的超时（秒） */
  reviewTimeoutS: number;
  /** 单次巡检最多执行的动作数 */
  maxActions: number;
  /** 每小时最多派发次数 */
  maxDispatchesPerHour: number;
  /** 同一目标 + 相近问题的派发冷却（秒） */
  dispatchCooldownS: number;
  /** 群内未结束线程超过这个数就不再派发，先让人处理 */
  maxOpenThreads: number;
  /** 快照最多带多少条线程 */
  maxSnapshotThreads: number;
  /** pi 的隔离配置目录；默认 <home>/pi-steward */
  agentDir?: string;
  /** 群主的工作目录；默认 <home>/steward-workspace（空目录，避免读到项目上下文） */
  cwd?: string;
}

export interface HubConfig {
  port: number;
  host: string;
  home: string;
  /** 内部字段：hub.json 的 mtime，用于热重载判断 */
  __mtime?: number;
  steward: StewardConfig;
  limits: {
    /** 线程跳数上限，默认 4（方案 5） */
    maxHops: number;
    /** 每线程 token 预算，默认 200000 */
    budgetTokens: number;
    /** 每个 Agent 每分钟求助次数上限，默认 10 */
    ratePerMin: number;
    /** 会诊实例默认超时（秒），默认 120 */
    consultTimeoutS: number;
    /** 每个 Agent 同时进行的会诊数上限，默认 1 */
    maxConcurrentPerAgent: number;
    /** 回复最大长度（字符），超出截断，默认 20000 */
    maxReplyChars: number;
  };
  agents: Agent[];
}
