/**
 * 本机探测（Phase 1）：终端工具 + 已安装 Agent CLI。
 * 纯本地扫描，不连 Hub；结果内存缓存 30s（设置页与 CLI 都会调）。
 * 设计边界：只做"存在性 + 版本"探测，不读取任何 Agent 的凭据或会话内容。
 */
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export type TerminalId = 'warp' | 'iterm2' | 'ghostty' | 'wave' | 'terminal';

export interface TerminalInfo {
  id: TerminalId;
  name: string;
  appPath: string;
  installed: boolean;
}

export interface AgentProbe {
  id: string;
  command: string;
  installed: boolean;
  version?: string;
}

export interface HostScan {
  platform: string;
  terminals: TerminalInfo[];
  agents: AgentProbe[];
  defaultTerminal: TerminalId;
}

export const TERMINAL_IDS: TerminalId[] = ['warp', 'iterm2', 'ghostty', 'wave', 'terminal'];

export function isTerminalId(v: unknown): v is TerminalId {
  return typeof v === 'string' && (TERMINAL_IDS as string[]).includes(v);
}

/**
 * 终端目录：id → (显示名, .app 候选名，可多个)。
 * Warp 同时认 Warp.app 与 WarpOss.app（开源构建包名不同）。
 * Terminal.app 标准位置是 /System/Applications；个别机器可能没有，按 installed=false 呈现。
 */
const TERMINAL_CATALOG: Array<{ id: TerminalId; name: string; apps: string[] }> = [
  { id: 'warp', name: 'Warp', apps: ['Warp.app', 'WarpOss.app'] },
  { id: 'iterm2', name: 'iTerm2', apps: ['iTerm.app'] },
  { id: 'ghostty', name: 'Ghostty', apps: ['Ghostty.app'] },
  { id: 'wave', name: 'Wave', apps: ['Wave.app'] },
  { id: 'terminal', name: 'Terminal.app', apps: ['Terminal.app'] },
];

/** Agent CLI 目录：id → 命令名。版本探测统一走 --version（3s 超时）。 */
const AGENT_CATALOG: Array<{ id: string; command: string }> = [
  { id: 'claude', command: 'claude' },
  { id: 'codex', command: 'codex' },
  { id: 'opencode', command: 'opencode' },
  { id: 'pi', command: 'pi' },
  { id: 'dsh', command: 'dsh' },
  { id: 'gemini', command: 'gemini' },
  { id: 'qwen', command: 'qwen' },
  { id: 'crush', command: 'crush' },
];

function appDirs(): string[] {
  // /System/Applications/Utilities 是 macOS 自带 Terminal.app 的所在；漏扫会让它显示未安装
  const dirs = ['/Applications', '/System/Applications', '/System/Applications/Utilities', join(homedir(), 'Applications')];
  return dirs.filter((d) => existsSync(d));
}

export function scanTerminals(): TerminalInfo[] {
  const dirs = appDirs();
  return TERMINAL_CATALOG.map((t) => {
    const appPath = dirs
      .flatMap((d) => t.apps.map((app) => join(d, app)))
      .find((p) => existsSync(p)) ?? join('/Applications', t.apps[0]);
    return { id: t.id, name: t.name, appPath, installed: existsSync(appPath) };
  });
}

/** 探测 CLI：存在性 + --version 第一行。找不到命令时 installed=false，不抛错。 */
export function probeAgentCommand(command: string): { installed: boolean; version?: string } {
  const r = spawnSync(command, ['--version'], { timeout: 3000, encoding: 'utf8' });
  if (r.error || r.status === null) return { installed: false };
  const out = ((r.stdout ?? '') + '\n' + (r.stderr ?? '')).split('\n').map((l) => l.trim()).find(Boolean);
  return { installed: true, ...(out ? { version: out.slice(0, 60) } : {}) };
}

export function scanAgents(): AgentProbe[] {
  return AGENT_CATALOG.map((a) => ({ id: a.id, command: a.command, ...probeAgentCommand(a.command) }));
}

let cache: { at: number; scan: Omit<HostScan, 'defaultTerminal'> } | null = null;

/** 全量扫描（带 30s 缓存）。defaultTerminal 由调用方按配置注入。 */
export function scanHostsBase(): Omit<HostScan, 'defaultTerminal'> {
  const now = Date.now();
  if (cache && now - cache.at < 30_000) return cache.scan;
  const scan = {
    platform: process.platform,
    terminals: scanTerminals(),
    agents: scanAgents(),
  };
  cache = { at: now, scan };
  return scan;
}

export function scanHosts(defaultTerminal: TerminalId): HostScan {
  return { ...scanHostsBase(), defaultTerminal };
}
