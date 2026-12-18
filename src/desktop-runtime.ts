/**
 * 混合桌面端运行时归一、安全深链与写锁探测。
 * 只做本地只读判断，不启动进程、不修改桌面端账本。
 */
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

/** 将桌面派生 id/runtime 归一为核心引擎族。 */
export function canonicalRuntime(runtimeOrId: string): string {
  const raw = String(runtimeOrId || '').trim().toLowerCase();
  if (raw === 'dsh-desktop' || raw === 'dsh-main' || raw === 'deepseek-harness') return 'dsh';
  if (raw === 'codex-desktop' || raw === 'openai-codex') return 'codex';
  if (raw === 'qoder-cn' || raw === 'qoder-desktop') return 'qoder';
  return raw.replace(/-desktop$/, '');
}

/** 只允许安全 provider session id：字母数字起头，不含路径分隔符。 */
export function isSafeProviderSessionId(value: unknown): value is string {
  if (typeof value !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/.test(value)) return false;
  if (value.includes('..') || value.endsWith('.')) return false; // 阻断 session-.. / session-. 等路径穿越形态
  return true;
}

/** DSH 会话目录名规则（与 transcript-sync.encodeDshCwd 一致）：/ 与 [A-Za-z0-9._~-] 之外字符转 ~XXXX。 */
export function encodeDshCwdDir(cwd: string): string {
  const core = String(cwd || '').replace(/^\/+|\/+$/g, '');
  let out = '--';
  for (let i = 0; i < core.length; i++) {
    const ch = core[i];
    if (ch === '/') out += '-';
    else if (/[A-Za-z0-9._~-]/.test(ch)) out += ch;
    else out += '~' + core.charCodeAt(i).toString(16).toUpperCase().padStart(4, '0');
  }
  return out + '--';
}

/** DSH 会话根目录：DSH_HOME 优先，其次 ~/.dsh。锁检测与账本同步必须共用。 */
export function resolveDshHome(): string {
  const env = String(process.env.DSH_HOME || '').trim();
  return env || join(homedir(), '.dsh');
}

/** 随包 CLI 的候选路径（生产探测与测试共用，避免路径字面量漂移）。 */
export function bundledDesktopCliCandidates(runtimeOrId: string, homeOverride?: string): string[] {
  const family = canonicalRuntime(runtimeOrId);
  const home = homeOverride ?? homedir();
  if (family === 'dsh') {
    return ['/Applications', join(home, 'Applications')]
      .map((root) => join(root, 'DeepSeek Harness.app', 'Contents', 'Resources', 'runtime', 'cli', 'bin', 'dsh'));
  }
  if (family === 'qoder') {
    const out: string[] = [];
    for (const bin of ['qoderclicn', 'qodercli']) {
      for (const dir of [join(home, '.qoder-cn', 'bin'), join(home, '.qoder', 'bin'), '/usr/local/bin', '/opt/homebrew/bin']) out.push(join(dir, bin));
    }
    return out;
  }
  return [];
}

/** 探测随包 CLI；本机 DeepSeek Harness 有内置 dsh，不依赖全局 PATH。 */
export function resolveBundledDesktopCli(runtimeOrId: string, homeOverride?: string): string | null {
  // QUORUM_DESKTOP_CLI_PROBE=0/1 让测试确定性地覆盖「无/有随包 CLI」两个分支。
  const probe = String(process.env.QUORUM_DESKTOP_CLI_PROBE ?? '').trim();
  if (probe === '0') return null;
  if (probe === '1') return bundledDesktopCliCandidates(runtimeOrId, homeOverride)[0] ?? null;
  for (const p of bundledDesktopCliCandidates(runtimeOrId, homeOverride)) if (existsSync(p)) return p;
  return null;
}

/** 只允许白名单深链；sessionId 必过安全正则。 */
export function buildDesktopDeepLink(runtimeOrId: string, sessionId: string | null): string | null {
  const family = canonicalRuntime(runtimeOrId);
  if (family === 'codex') return isSafeProviderSessionId(sessionId) ? 'codex://threads/' + sessionId : null;
  if (family === 'dsh') return 'dsh://open';
  return null;
}

export const LOCAL_LEDGER_RUNTIMES = ['claude', 'dsh', 'qoder'] as const;

export function hasLocalLedgerSupport(runtimeOrId: string): boolean {
  const family = canonicalRuntime(runtimeOrId);
  return (LOCAL_LEDGER_RUNTIMES as readonly string[]).includes(family);
}

/** 桌面端是否正持有该会话写锁：防止 Hub 无头续接与前台窗口并发写坏账本。 */
export function isDesktopSessionLocked(
  runtimeOrId: string,
  cwd: string,
  sessionId: string,
  overrides?: { dshHome?: string; codexHome?: string },
): { locked: boolean; reason?: string } {
  if (!isSafeProviderSessionId(sessionId)) return { locked: true, reason: '会话 ID 不合法，拒绝继续在桌面端复用' };
  const family = canonicalRuntime(runtimeOrId);
  if (family === 'dsh') {
    const dshHome = overrides?.dshHome || resolveDshHome();
    const base = sessionId.replace(/^session-/, '');
    for (const dir of Array.from(new Set(['session-' + base, base]))) {
      const lock = join(dshHome, 'sessions', encodeDshCwdDir(cwd), dir, 'session.lock');
      if (existsSync(lock)) return { locked: true, reason: '该会话已在 DeepSeek Harness 桌面端打开并占用，请直接在吸附窗口继续输入' };
    }
  }
  if (family === 'codex') {
    const codexHome = overrides?.codexHome || process.env.CODEX_HOME || join(homedir(), '.codex');
    const lock = join(codexHome, 'thread-writer-locks', sessionId + '.lock');
    if (existsSync(lock)) return { locked: true, reason: '该会话已在 Codex 桌面端打开并锁定，请直接在吸附窗口继续输入' };
  }
  return { locked: false };
}
