/**
 * 声明式 Agent 目录：唯一事实来源。
 *
 * host-discovery 的 CLI 探测从此派生；新增一种 Agent 只需在此追加一条。
 */
export interface AgentCatalogEntry {
  id: string;
  command: string;
  aliases: string[];
  runtime: string;
  displayName: string;
  /** 版本探测参数；缺省时 detectCommand 回退到 ['--version']。 */
  detectArgs?: string[];
  capabilities?: {
    /** 仅展示用；是否真的可 steer 以 wake.steerable / 显式 capabilities.steer 为准。 */
    steer?: boolean;
    sessionResume?: boolean;
    worktree?: boolean;
  };
}

export const AGENT_CATALOG: AgentCatalogEntry[] = [
  {
    id: 'claude',
    command: 'claude',
    aliases: ['claude-code'],
    runtime: 'claude',
    displayName: 'Claude Code',
    capabilities: { sessionResume: true, steer: true },
  },
  {
    id: 'codex',
    command: 'codex',
    aliases: ['openai-codex'],
    runtime: 'codex',
    displayName: 'Codex',
    capabilities: { sessionResume: true, steer: true },
  },
  {
    id: 'opencode',
    command: 'opencode',
    aliases: ['opencode2'],
    runtime: 'opencode',
    displayName: 'OpenCode',
    capabilities: { steer: true },
  },
  {
    id: 'pi',
    command: 'pi',
    aliases: [],
    runtime: 'pi',
    displayName: 'Pi',
    capabilities: { steer: true },
  },
  {
    id: 'dsh',
    command: 'dsh',
    aliases: ['deepseek-harness'],
    runtime: 'dsh',
    displayName: 'DeepSeek Harness',
    capabilities: { sessionResume: true, steer: true },
  },
  {
    id: 'gemini',
    command: 'gemini',
    aliases: ['gemini-cli'],
    runtime: 'gemini',
    displayName: 'Gemini CLI',
    capabilities: { steer: true },
  },
  {
    id: 'qwen',
    command: 'qwen',
    aliases: ['qwen-code'],
    runtime: 'qwen',
    displayName: 'Qwen Code',
    capabilities: { steer: true },
  },
  {
    id: 'crush',
    command: 'crush',
    aliases: [],
    runtime: 'crush',
    displayName: 'Crush',
    capabilities: { steer: true },
  },
];

/** 按 id 或别名查找目录条目。 */
export function findCatalogEntry(id: string): AgentCatalogEntry | undefined {
  return AGENT_CATALOG.find((e) => e.id === id || e.aliases.includes(id));
}

/** 版本探测的完整命令行：[command, ...detectArgs]。 */
export function detectCommand(entry: AgentCatalogEntry): string[] {
  return [entry.command, ...(entry.detectArgs ?? ['--version'])];
}
