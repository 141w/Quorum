/**
 * Agent Hub — P0 最小 MVP 共享类型
 * 消息结构对齐方案 4.4；线程状态对齐 A2A Task 状态。
 */
import type { TerminalId } from './host-discovery.js';

/** Agent 运行时类型。第一版验证过：dsh（headless profile）、claude（-p 无头）、pi（源码构建）。 */
export type Runtime = 'dsh' | 'claude' | 'codex' | 'opencode' | 'pi' | 'generic' | 'human';

/** 唤醒模式：A=无头会诊实例（默认）；C=人工转发（网页版 AI）。 */
export type WakeMode = 'consult' | 'manual';

/**
 * 群聊角色：
 * - member：普通成员，只能求助/作答；
 * - quorum：群主 Quorum，可观察全局、派发任务、贴条、关闭线程；
 * - human：人类观察员，manual 模式的受信例外。
 *
 * 'steward' 是 quorum 的旧名，读旧 hub.json 时会在 makeAgent 归一成 'quorum'。
 */
export type AgentRole = 'member' | 'quorum' | 'human';

/** 是否群主角色（兼容旧值 'steward'） */
export function isQuorumRole(role: AgentRole | string): boolean {
  return role === 'quorum' || role === 'steward';
}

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
  /** steer 插话：true 表示该运行时可中途读 stdin（Waker 保持 stdin 打开） */
  steerable?: boolean;
  /** true 时用 node-pty 分配真实 TTY（需要原生模块可用） */
  pty?: boolean;
}

/** 能力声明：描述 Agent 运行时支持哪些编排动作（借鉴 T3 Code ProviderCapabilities）。 */
export interface AgentCapabilities {
  steer: boolean;
  sessionResume: boolean;
  worktree: boolean;
  structuredOutput: boolean;
  mcp: boolean;
  fork: boolean;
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
  /** 群聊角色（旧配置缺省时按 runtime/id 推断；旧值 steward 归一为 quorum） */
  role: AgentRole;
  /** 是否允许群主 Quorum 向它派发任务；默认 true */
  dispatchable: boolean;
  /** 显式能力声明；未提供时按 runtime/wakeMode/wake 推断 */
  capabilities?: Partial<AgentCapabilities>;
  /** 该 Agent 接入 Hub 所用的 token（install 时写入其 MCP 配置） */
  token: string;
  createdAt: string;
}

export type ThreadStatus = 'submitted' | 'working' | 'completed' | 'failed' | 'canceled';
export type MessageType = 'question' | 'answer' | 'note' | 'system';
export type MessageStatus = 'pending' | 'delivered' | 'answered' | 'expired' | 'blocked';
export type MessageSource = 'hub' | 'ledger-sync' | 'mcp-sync' | 'clipboard-sync';
export type SyncStrategy = 'ledger-auto' | 'mcp-assisted' | 'clipboard-manual';
export type AttachMode = 'desktop-hybrid' | 'cli-resume' | 'web-session' | 'desktop-manual' | 'detail';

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
  /** 提供方会话 id（如 claude -p 的 session_id）；thread_send 靠它 --resume 续接 */
  sessionId?: string;
  /** 委派链上的父线程（delegate_task 子线程指向发起线程） */
  parentThreadId?: string;
  /** 该线程所属工作区（项目视图的工作区会话）。 */
  workspaceId?: string;
  /** 线程真实工作目录；同步/还原原生会话时使用。 */
  cwd?: string;
  /** 账本增量游标，如 seq:12 / offset:4096。 */
  syncCursor?: string;
  /** 网页会话 URL。 */
  externalUrl?: string;
  /** 最近一次「查看 Agent」吸附时间。 */
  attachedAt?: string;
  /** 原生会话接力的接管时间：非空表示已移交原生窗口，Hub 不再假装同步。 */
  handoffAt?: string;
}

export interface AttachDescriptor {
  ok: boolean;
  mode: AttachMode;
  syncStrategy: SyncStrategy;
  threadId: string;
  workspaceId: string | null;
  agentId: string;
  displayName: string;
  runtime: string;
  cwd: string;
  sessionId: string | null;
  mcpInstalled: boolean;
  desktop?: {desktopKey: string; deepLink?: string; openCwd?: boolean};
  cli?: {command: string; args: string[]; sessionId?: string};
  webUrl?: string;
  handoffText?: string;
  warnings: string[];
  reason?: string;
}

/**
 * 工作区：一个目录 + 一组参与 Agent。
 * 对应 Orca 侧栏里的 worktree 卡片层——Orca 用 git worktree 隔离任务，
 * Quorum 没有 git 概念，用「目录 + Agent 集合」表达同一件事。
 */
export interface Workspace {
  id: string;
  name: string;
  /** 工作目录（绝对路径）；空串表示未指定。 */
  cwd: string;
  /** 参与该工作区的 Agent id 列表。 */
  agentIds: string[];
  createdAt: string;
  updatedAt: string;
}

/** delegate_task 的角色（T3 Code 同款六种）。 */
export type DelegationRole = 'implementation' | 'research' | 'review' | 'design' | 'test' | 'general';

/** 隔离级别：shared=共用父进程工作区；worktree=切独立 Git Worktree。 */
export type DelegationIsolation = 'shared' | 'worktree';

export type DelegationStatus = 'queued' | 'running' | 'completed' | 'failed' | 'canceled';

/** delegate_task 任务单（幂等键 = fromAgent + clientRequestId）。 */
export interface Delegation {
  id: string;
  threadId: string;
  childThreadId: string;
  parentThreadId: string | null;
  fromAgent: string;
  toAgent: string;
  role: DelegationRole;
  isolation: DelegationIsolation;
  status: DelegationStatus;
  clientRequestId: string | null;
  sessionId: string | null;
  /** submit_output 提交并通过校验的 JSON 原文 */
  outputJson: string | null;
  /** 最近一次校验失败的字段级错误 */
  outputError: string | null;
  worktreePath: string | null;
  /** worktree 创建时的 base 仓库目录（取消回收时用它，避免 host.cwd/agent.cwd 之后被改导致删错仓库） */
  worktreeBase?: string | null;
  /** 子任务反向提问上浮的负载（question/options） */
  pendingQuestionJson: string | null;
  /** 执行宿主 id（缺省 local）；远端宿主时子任务在 ssh 主机上跑 */
  host?: string | null;
  /** 调用方传入的 outputSchema（submit_output 校验依据） */
  outputSchemaJson?: string | null;
  /** 该任务累计消耗的 token 粗估值（委派限额用） */
  tokensUsed?: number;
  createdAt: string;
  updatedAt: string;
}

/** thread_send 的四态发送模式（T3 Code SendMode）。 */
export type SendMode = 'auto' | 'queue' | 'steer' | 'restart';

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
  /** 上游账本/MCP 幂等键。 */
  externalId?: string;
  /** 消息来源，Hub 自身或同步通道。 */
  source?: MessageSource;
}

/** 群聊频道消息（不属于任何线程，群主公告/人类发言） */
export interface GroupMessage {
  id: string;
  from: string;
  text: string;
  createdAt: string;
  /** 来源会诊线程（如果有）：前端据此显示「会诊详情」入口 */
  threadId?: string;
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
 * 群主 Quorum（原名 steward）配置。hub.json 里的键名为 quorum，旧的 steward 键仍能读取。
 * Quorum 只读群状态、输出结构化动作；真正执行动作的是 Hub，限额与校验也在 Hub。
 */
export interface QuorumConfig {
  enabled: boolean;
  /** 群主 Quorum 的 Agent id；默认 quorum */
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
  /** 每小时最多自动巡检次数；手动 review 不受阻断（仍计入窗口） */
  maxReviewsPerHour: number;
  /** 每小时最多 @Quorum 唤醒次数；单独计量，避免被群聊配额挤掉 */
  maxMentionsPerHour: number;
  /** 群聊 @ 别名表：agentId → 额外可命中的名字（改配置即可生效，无需重新构建） */
  aliases?: Record<string, string[]>;
  /** 同一目标 + 相近问题的派发冷却（秒） */
  dispatchCooldownS: number;
  /** 群内未结束线程超过这个数就不再派发，先让人处理 */
  maxOpenThreads: number;
  /** 快照最多带多少条线程 */
  maxSnapshotThreads: number;
  /** Quorum 所用 pi 的隔离配置目录；默认 <home>/pi-quorum */
  agentDir?: string;
  /** Quorum 的工作目录；默认 <home>/quorum-workspace（空目录，避免读到项目上下文） */
  cwd?: string;
  /**
   * 浏览器中继（方案 C：群主直连 chrome-devtools-mcp）。默认关闭。
   * 关闭是配置层的事实：Hub 会把 <agentDir>/mcp.json 里 chrome-devtools 条目的 enabled 置 false，
   * pi 连不上任何 MCP server，与提示词怎么写无关。
   */
  browse?: QuorumBrowseConfig;
}

/** 群主浏览器中继配置（方案 C）。默认全关；白名单与工具上限由 Hub/wrapper 强制，不靠模型听话。 */
export interface QuorumBrowseConfig {
  /** 总开关。false 时 mcp.json 条目被断开，pi 拿不到任何浏览器工具 */
  enabled: boolean;
  /** 允许导航的域名白名单；wrapper 在 MCP 进程外拦截，模型改写法也没用 */
  allowHosts: string[];
  /** 每小时最多几次“带浏览器的巡检” */
  maxPerHour: number;
  /** 单次巡检最多多少次 MCP 工具调用（wrapper 按进程强制） */
  maxToolCallsPerReview: number;
  /** Chrome 专用 profile 目录；绝不使用日常 profile */
  chromeProfileDir: string;
  /** 双档模型：非空时，需要上网的那次巡检临时换这个模型 */
  model?: string;
  provider?: string;
}

/** 执行宿主类型：local=本机；ssh=远端 SSH 主机（借鉴 Orca 的 local/ssh:/runtime: 宿主路由）。 */
export type HostKind = 'local' | 'ssh';

/** 执行宿主声明。id 唯一；local 保留给本机，不可被覆盖。 */
export interface HostSpec {
  id: string;
  kind: HostKind;
  /** ssh 目标（user@host 或 ~/.ssh/config 别名）；kind='local' 时忽略 */
  target?: string;
  /** 远端默认工作目录；kind='local' 时忽略 */
  cwd?: string;
  displayName?: string;
}

/** 壳与本机探测配置（NEXT_PLAN Phase 1）。 */
export interface ShellConfig {
  /** CLI 类 Agent 唤起时贴合的目标终端；默认 warp */
  defaultTerminal: TerminalId;
}

/** 外部平台连接器：共享密钥签名，只能以指定 Agent 身份执行 ask/delegate。 */
export interface ConnectorConfig {
  id: string;
  kind: 'webhook';
  /** 入站事件以哪个 Agent 身份执行（必须是已注册成员）。 */
  agentId: string;
  /** HMAC 共享密钥，至少 16 字符。 */
  secret: string;
  /**
   * 出站回帖地址（可选）。设置后，入站请求带 reply_ref 的线程产生答复时，
   * Hub 会用同一 secret 签名 POST 回这个地址。
   */
  replyUrl?: string;
}

export interface HubConfig {
  port: number;
  host: string;
  home: string;
  shell: ShellConfig;
  /** 执行宿主列表；首项恒为 local */
  hosts: HostSpec[];
  /** 内部字段：hub.json 的 mtime，用于热重载判断 */
  __mtime?: number;
  /** 内部字段：hub.json 指纹（mtime + size + 内容哈希），规避同 mtime tick 的漏检 */
  __stamp?: string;
  /** 内部字段：上次 load 时的配置快照，saveConfig 用它做三方合并，避免并发丢更新 */
  __baseline?: string;
  quorum: QuorumConfig;
  /** 外部平台连接器（可选，默认空） */
  connectors?: ConnectorConfig[];
  limits: {
    /** 线程跳数上限，默认 4（方案 5） */
    maxHops: number;
    /** 每线程 token 预算，默认 200000 */
    budgetTokens: number;
    /** 每个 Agent 每分钟求助次数上限，默认 10 */
    ratePerMin: number;
    /** 人类在群聊里显式 @ 成员时的每分钟上限，默认 30（比 ratePerMin 宽松） */
    humanMentionRatePerMin: number;
    /** 会诊实例默认超时（秒），默认 120 */
    consultTimeoutS: number;
    /** 每个 Agent 同时进行的会诊数上限，默认 1 */
    maxConcurrentPerAgent: number;
    /** 回复最大长度（字符），超出截断，默认 20000 */
    maxReplyChars: number;
  };
  agents: Agent[];
}
