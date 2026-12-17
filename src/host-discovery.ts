/**
 * 本机探测（Phase 1）：终端工具 + 已安装 Agent CLI。
 * 纯本地扫描，不连 Hub；结果内存缓存 30s（设置页与 CLI 都会调）。
 * 设计边界：只做"存在性 + 版本"探测，不读取任何 Agent 的凭据或会话内容。
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { homedir, platform } from 'node:os';
import { join } from 'node:path';
import { loadTrustedPlugins } from './plugins.js';
import { AGENT_CATALOG, detectCommand } from './agent-catalog.js';

export type CandidateKind = 'cli' | 'desktop';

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

/** 设置页「添加」候选项：稳定 id + 证据标记；installed 只由真实探测证据置位。 */
export interface AgentCandidate {
  id: string;
  name: string;
  kind: CandidateKind;
  installed: boolean;
  appPath?: string;
  bundleId?: string;
  version?: string;
  /** 插件候选：注册时应使用该 runtime，而不是候选 id。 */
  runtime?: string;
}

export interface HostScan {
  platform: string;
  terminals: TerminalInfo[];
  agents: AgentProbe[];
  candidates: AgentCandidate[];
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

/** Agent CLI 探测项：从声明式目录派生，探测参数由 detectCommand 决定。 */
const AGENT_PROBES = AGENT_CATALOG.map((e) => ({
  id: e.id,
  command: e.command,
  detectArgs: detectCommand(e).slice(1),
}));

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

/** 探测 CLI：存在性 + 探测参数输出的第一行。找不到命令时 installed=false，不抛错。 */
function probeCommandArgs(command: string, args: string[]): { installed: boolean; version?: string } {
  const r = spawnSync(command, args, { timeout: 3000, encoding: 'utf8' });
  if (r.error || r.status === null) return { installed: false };
  const out = ((r.stdout ?? '') + '\n' + (r.stderr ?? '')).split('\n').map((l) => l.trim()).find(Boolean);
  return { installed: true, ...(out ? { version: out.slice(0, 60) } : {}) };
}

/** 兼容旧调用：插件 detect.cli 没有目录条目，沿用 --version。 */
export function probeAgentCommand(command: string): { installed: boolean; version?: string } {
  return probeCommandArgs(command, ['--version']);
}

export function scanAgents(): AgentProbe[] {
  return AGENT_PROBES.map((a) => ({ id: a.id, command: a.command, ...probeCommandArgs(a.command, a.detectArgs) }));
}

/** 桌面应用探测目录：只读检查 bundle id / app bundle / 配置目录，不启动进程、不读凭据。 */
const DESKTOP_CANDIDATES: Array<{
  id: string;
  name: string;
  apps: string[];
  bundleIds: string[];
  processNames: string[];
  configDirs: string[];
}> = [
  {
    id: 'qoder',
    name: 'Qoder',
    apps: ['Qoder.app', 'Qoder CN.app'],
    bundleIds: ['com.qoder.desktop', 'com.alibaba.qoder', 'com.qodercn.app'],
    processNames: ['Qoder'],
    configDirs: ['.qoder', '.qoder-cn'],
  },
  {
    id: 'dsh-desktop',
    name: 'DSH Desktop',
    apps: ['DeepSeek Harness.app'],
    bundleIds: ['com.deepseek.dsh'],
    processNames: ['DeepSeek Harness'],
    configDirs: ['.dsh'],
  },
  {
    id: 'codex-desktop',
    name: 'Codex Desktop',
    apps: ['Codex.app'],
    bundleIds: ['com.openai.codex'],
    processNames: ['Codex'],
    configDirs: ['.codex'],
  },
];

/**
 * 正在运行的进程名（小写 basename）。走 ps 而不是 osascript：
 * System Events 查询会触发「自动化」授权弹窗，探测不该在扫描路径上打扰用户。
 */
function runningProcessNames(): Set<string> {
  if (platform() === 'win32') return new Set();
  const r = spawnSync('/bin/ps', ['-axo', 'comm='], { timeout: 3000, encoding: 'utf8' });
  if (r.error || r.status !== 0) return new Set();
  return new Set(String(r.stdout ?? '')
    .split('\n')
    .map((line) => line.trim().split('/').pop() ?? '')
    .filter(Boolean)
    .map((name) => name.toLowerCase()));
}

/** 只读解析 bundle 元数据：真实的 bundle id / 版本来自磁盘上的 Info.plist，不靠猜。 */
function readBundleMeta(appPath: string): { bundleId?: string; version?: string } {
  try {
    const text = readFileSync(join(appPath, 'Contents', 'Info.plist'), 'utf8');
    const id = text.match(/<key>CFBundleIdentifier<\/key>\s*<string>([^<]+)<\/string>/);
    const ver = text.match(/<key>CFBundleShortVersionString<\/key>\s*<string>([^<]+)<\/string>/);
    return {
      ...(id ? { bundleId: id[1].trim() } : {}),
      ...(ver ? { version: ver[1].trim().slice(0, 60) } : {}),
    };
  } catch {
    return {};
  }
}

function desktopEvidence(
  c: (typeof DESKTOP_CANDIDATES)[number],
  running: Set<string>,
): { appPath?: string; bundleId?: string; version?: string } {
  if (platform() === 'darwin') {
    const appPath = appDirs()
      .flatMap((d) => c.apps.map((app) => join(d, app)))
      .find((p) => existsSync(p));
    if (appPath) {
      const meta = readBundleMeta(appPath);
      // plist 读不到时用目录里那份 bundle id：目录已确证该 App 存在，不是臆测
      return { appPath, bundleId: meta.bundleId ?? c.bundleIds[0], ...(meta.version ? { version: meta.version } : {}) };
    }
    // 不在标准目录但在运行：只凭进程名确认「装过并跑着」，不编造路径
    const proc = c.processNames.find((name) => running.has(name.toLowerCase()));
    if (proc) return { bundleId: c.bundleIds[0] };
  }
  const configDir = c.configDirs.map((d) => join(homedir(), d)).find((p) => existsSync(p));
  if (configDir) return { appPath: configDir };
  return {};
}

export function scanDesktopCandidates(): AgentCandidate[] {
  const running = runningProcessNames();
  return DESKTOP_CANDIDATES.map((c) => {
    const evidence = desktopEvidence(c, running);
    return {
      id: c.id,
      name: c.name,
      kind: 'desktop' as const,
      installed: Object.keys(evidence).length > 0,
      ...evidence,
    };
  });
}

export function scanCandidates(): AgentCandidate[] {
  const agents = scanAgents();
  return [
    ...agents.map((a) => ({
      id: a.id,
      name: a.id,
      kind: 'cli' as const,
      installed: a.installed,
      ...(a.version ? { version: a.version } : {}),
    })),
    ...scanDesktopCandidates(),
  ];
}

function hubHome(home?: string): string {
  return home ?? process.env.AGENT_HUB_HOME ?? join(homedir(), '.agent-hub');
}

/** 插件 detect 候选：cli 走命令探测，desktop 走 .app / 配置目录证据。 */
function pluginDetectCandidates(home?: string): AgentCandidate[] {
  let plugins: ReturnType<typeof loadTrustedPlugins>;
  try { plugins = loadTrustedPlugins(hubHome(home)); } catch { return []; }
  const out: AgentCandidate[] = [];
  for (const plugin of plugins) {
    const detect = plugin.manifest.detect;
    if (!detect) continue;
    const id = plugin.manifest.id;
    const name = plugin.manifest.displayName || id;
    const runtime = plugin.manifest.runtime;
    if (typeof detect.cli === 'string' && detect.cli.trim()) {
      const probe = probeAgentCommand(detect.cli.trim());
      out.push({ id, name, kind: 'cli', installed: probe.installed, ...(probe.version ? { version: probe.version } : {}), runtime });
      continue;
    }
    const apps = Array.isArray(detect.apps) ? detect.apps : [];
    const configDirs = Array.isArray(detect.configDirs) ? detect.configDirs : [];
    const appPath = platform() === 'darwin'
      ? appDirs().flatMap((d) => apps.map((app) => join(d, app))).find((p) => existsSync(p))
      : undefined;
    const configDir = configDirs.map((d) => join(homedir(), d)).find((p) => existsSync(p));
    if (!appPath && !configDir) {
      out.push({ id, name, kind: 'desktop', installed: false, runtime });
      continue;
    }
    const nativeDesktop = (plugin.manifest.native as { desktop?: { bundleId?: string } } | undefined)?.desktop;
    const meta = appPath ? readBundleMeta(appPath) : {};
    out.push({
      id, name, kind: 'desktop', installed: true, runtime,
      ...(appPath ? { appPath } : {}),
      ...(meta.bundleId ?? nativeDesktop?.bundleId ? { bundleId: meta.bundleId ?? nativeDesktop?.bundleId } : {}),
      ...(meta.version ? { version: meta.version } : {}),
    });
  }
  return out;
}

let cache: { at: number; home: string; scan: Omit<HostScan, 'defaultTerminal'> } | null = null;

/** 全量扫描（带 30s 缓存）。defaultTerminal 由调用方按配置注入。 */
export function scanHostsBase(home?: string): Omit<HostScan, 'defaultTerminal'> {
  const now = Date.now();
  const homeKey = hubHome(home);
  if (cache && cache.home === homeKey && now - cache.at < 30_000) return cache.scan;
  const agents = scanAgents();
  const builtInCandidates: AgentCandidate[] = [
    ...agents.map((a) => ({
      id: a.id,
      name: a.id,
      kind: 'cli' as const,
      installed: a.installed,
      ...(a.version ? { version: a.version } : {}),
    })),
    ...scanDesktopCandidates(),
  ];
  const seen = new Set(builtInCandidates.map((c) => c.id));
  const candidates = [
    ...builtInCandidates,
    ...pluginDetectCandidates(home).filter((c) => !seen.has(c.id)),
  ];
  const scan = {
    platform: process.platform,
    terminals: scanTerminals(),
    agents,
    candidates,
  };
  cache = { at: now, home: homeKey, scan };
  return scan;
}

export function scanHosts(defaultTerminal: TerminalId, home?: string): HostScan {
  return { ...scanHostsBase(home), defaultTerminal };
}
