/**
 * Hub 配置：<home>/hub.json 是唯一事实源（Agent 注册表 + 限额）。
 * home 默认 ~/.agent-hub，可用 --home 或 AGENT_HUB_HOME 覆盖。
 */
import { mkdirSync, readFileSync, writeFileSync, existsSync, statSync, chmodSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { newToken, nowIso } from './util.js';
import type { Agent, HubConfig, Runtime, StewardConfig, WakeSpec } from './types.js';

export const HUB_VERSION = '0.2.0';

export function defaultHome(): string {
  return process.env.AGENT_HUB_HOME ?? join(homedir(), '.agent-hub');
}

/**
 * 从源码构建的 pi CLI 路径（vendor/pi），不依赖本机全局安装的 pi。
 * 可用 AGENT_HUB_PI_CLI 覆盖（测试或换路径时用）。
 */
export function piCliPath(): string {
  if (process.env.AGENT_HUB_PI_CLI) return process.env.AGENT_HUB_PI_CLI;
  // 编译后文件在 <repo>/dist/config.js，向上一级是仓库根
  const here = dirname(fileURLToPath(import.meta.url));
  return join(here, '..', 'vendor', 'pi', 'packages', 'coding-agent', 'dist', 'bundle', 'cli.js');
}

export function defaultStewardConfig(home = defaultHome()): StewardConfig {
  return {
    enabled: false,
    agentId: 'steward',
    mode: 'auto',
    intervalS: 60,
    debounceMs: 3000,
    reviewTimeoutS: 180,
    maxActions: 3,
    maxDispatchesPerHour: 20,
    dispatchCooldownS: 600,
    maxOpenThreads: 20,
    maxSnapshotThreads: 30,
    agentDir: join(home, 'pi-steward'),
    cwd: join(home, 'steward-workspace'),
  };
}

export function defaultWakeSpec(runtime: Runtime): WakeSpec {
  switch (runtime) {
    case 'claude':
      // 已验证（本机，2026-10-25）：claude -p 无头模式经 stdin 收提示词，
      // --output-format json 返回 { result, total_cost_usd, usage... }；
      // --disallowedTools 关闭写/执行/联网，保证会诊实例只读。
      // --strict-mcp-config：忽略 ~/.claude.json 等全局 MCP 配置，会诊实例不挂任何 MCP。
      // 这是防失控的结构性闸门——否则会诊实例自己也会拿到 agenthub 工具，可能递归求助。
      return {
        command: 'claude',
        args: ['-p', '--output-format', 'json', '--strict-mcp-config', '--disallowedTools', 'Edit,Write,NotebookEdit,Bash,WebFetch,WebSearch', '--max-budget-usd', '0.5'],
        stdinPrompt: true,
        parse: 'claude-json',
      };
    case 'dsh':
      // dsh headless profile：任务文本经 stdin（-）送入，最终答案打到 stdout，诊断走 stderr。
      // 注意：需要该 profile 已配置可用模型凭据（见 README 待确认项）。
      return {
        command: 'dsh',
        args: ['headless', '-'],
        stdinPrompt: true,
        parse: 'raw',
      };
    case 'codex':
      return { command: 'codex', args: ['exec', '--full-auto'], stdinPrompt: true, parse: 'raw' };
    case 'opencode':
      return { command: 'opencode', args: ['run'], stdinPrompt: true, parse: 'raw' };
    case 'pi':
      // 从 vendor/pi 源码构建的 CLI；--print 走一次性、答案走 stdout。
      // 群主只做决策，不需要文件/命令工具，因此关闭工具、扩展与 MCP，
      // 既降低成本，也避免群状态里夹带的文本诱导它执行命令。
      return {
        command: piCliPath(),
        args: ['--print', '--no-session', '--no-tools', '--no-extensions', '--no-mcp'],
        stdinPrompt: true,
        parse: 'raw',
      };
    default:
      return { command: '', args: [], stdinPrompt: true, parse: 'raw' };
  }
}

export function makeAgent(partial: Partial<Agent> & { id: string; runtime: Runtime }): Agent {
  const wakeMode = partial.wakeMode ?? 'consult';
  const role = partial.role
    ?? (partial.runtime === 'human' || partial.id === 'human' ? 'human' : partial.id === 'steward' ? 'steward' : 'member');
  return {
    id: partial.id,
    runtime: partial.runtime,
    displayName: partial.displayName ?? partial.id,
    cwd: partial.cwd ?? process.cwd(),
    skills: partial.skills ?? [],
    wakeMode,
    wake: partial.wake ?? (wakeMode === 'consult' ? defaultWakeSpec(partial.runtime) : { command: '', args: [], stdinPrompt: true, parse: 'raw' }),
    role,
    dispatchable: partial.dispatchable ?? (role === 'member'),
    token: partial.token ?? newToken(),
    createdAt: partial.createdAt ?? nowIso(),
  };
}

export function defaultConfig(home: string): HubConfig {
  return {
    port: 7676,
    host: '127.0.0.1',
    home,
    steward: defaultStewardConfig(home),
    limits: {
      maxHops: 4,
      budgetTokens: 200000,
      ratePerMin: 10,
      consultTimeoutS: 120,
      maxConcurrentPerAgent: 1,
      maxReplyChars: 20000,
    },
    agents: [],
  };
}

export function configPath(home: string): string {
  return join(home, 'hub.json');
}

export function loadConfig(home: string): HubConfig {
  const p = configPath(home);
  if (!existsSync(p)) {
    const cfg = defaultConfig(home);
    mkdirSync(home, { recursive: true });
    writeFileSync(p, JSON.stringify(cfg, null, 2) + '\n');
    return cfg;
  }
  const raw = JSON.parse(readFileSync(p, 'utf8')) as Partial<HubConfig>;
  const cfg = defaultConfig(home);
  cfg.port = raw.port ?? cfg.port;
  cfg.host = raw.host ?? cfg.host;
  cfg.limits = { ...cfg.limits, ...(raw.limits ?? {}) };
  cfg.steward = { ...defaultStewardConfig(home), ...(raw.steward ?? {}), enabled: raw.steward?.enabled === true };
  cfg.agents = (raw.agents ?? []).map((a) => makeAgent(a as Agent));
  try { cfg.__mtime = statSync(p).mtimeMs; } catch { /* 忽略 */ }
  return cfg;
}

export function saveConfig(cfg: HubConfig): void {
  mkdirSync(cfg.home, { recursive: true });
  writeFileSync(configPath(cfg.home), JSON.stringify(cfg, null, 2) + '\n');
  try { chmodSync(configPath(cfg.home), 0o600); } catch { /* 忽略：文件系统不支持 */ }
}

/** 按 id / 运行时 / 显示名解析目标 Agent */
export function resolveAgent(cfg: HubConfig, ref: string): Agent | undefined {
  return cfg.agents.find((a) => a.id === ref)
    ?? cfg.agents.find((a) => a.runtime === ref)
    ?? cfg.agents.find((a) => a.displayName === ref);
}
