/**
 * CLI Agent 启动脚本：写入 $AGENT_HUB_HOME/launchers，路径与参数一律按 POSIX 单引号转义。
 */
import { chmodSync, existsSync, lstatSync, mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { execFile } from 'node:child_process';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { randomUUID } from 'node:crypto';

const execFileAsync = promisify(execFile);

const ALLOWED_DESKTOP_DEEP_LINK = /^(codex:\/\/threads\/[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}|dsh:\/\/open)$/;

export interface TerminalLaunchSpec {
  cwd: string;
  command: string;
  args: string[];
  title?: string;
}

/** 单引号包裹整串，内部的单引号按 POSIX 规则拆分转义。 */
export function posixQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

export function isAllowedDesktopDeepLink(url: string): boolean {
  return ALLOWED_DESKTOP_DEEP_LINK.test(url);
}

/** 返回写入的 .command 绝对路径；重复调用会覆盖并强制恢复 0700。 */
export function writeLauncherScript(home: string, id: string, spec: TerminalLaunchSpec): string {
  if (!spec.cwd || !String(spec.cwd).trim()) throw new Error('启动脚本缺少工作目录 cwd');
  if (!spec.command || !String(spec.command).trim()) throw new Error('启动脚本缺少 command');
  const dir = join(home, 'launchers');
  const safeId = id.replace(/[^A-Za-z0-9._-]/g, '_') || 'session';
  const file = join(dir, `attach-${safeId}.command`);
  const title = spec.title?.replace(/[\r\n]+/g, ' ').trim();
  const command = [spec.command, ...spec.args].map((part) => posixQuote(part)).join(' ');
  const lines = [
    '#!/bin/zsh -l',
    ...(title ? [`# ${title}`] : []),
    `cd ${posixQuote(spec.cwd)} || exit 1`,
    `exec ${command}`,
    '',
  ];
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  try { if (lstatSync(dir).isSymbolicLink()) throw new Error('启动脚本目录不能是符号链接'); } catch (err) { if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err; }
  const tmp = file + '.tmp.' + randomUUID();
  writeFileSync(tmp, lines.join('\n'), { mode: 0o700, flag: 'wx' });
  chmodSync(tmp, 0o700);
  renameSync(tmp, file);
  return file;
}

/** 终端 App 的 AppleScript 片段：新建 tab 并执行命令（不复用当前 tab）。 */
function terminalScript(terminalId: string, shellLine: string): string | null {
  const escaped = shellLine.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\r/g, '\\r').replace(/\n/g, '\\n');
  if (terminalId === 'iterm2') {
    return ['tell application "iTerm2"', '  activate', '  tell current window', '    create tab with default profile', '    tell current session', '      write text "' + escaped + '\\n"', '    end tell', '  end tell', 'end tell'].join('\n');
  }
  if (terminalId === 'terminal') {
    return ['tell application "Terminal"', '  activate', '  do script "' + escaped + '"', 'end tell'].join('\n');
  }
  // Warp / Ghostty / Wave 没有稳定的「新建 tab + 输入」AppleScript 接口：只激活，由调用方回退剪贴板。
  return null;
}

/** 在指定终端新建 tab 并执行 cwd + command；不支持时返回 ok:false 让调用方回退。 */
export async function openInTerminalTab(
  spec: TerminalLaunchSpec,
  terminalId?: string,
): Promise<{ok: boolean; terminal?: string; reason?: string}> {
  const dirs = ['/Applications', '/System/Applications', '/System/Applications/Utilities', join(homedir(), 'Applications')];
  const candidates: Array<{id: string; app: string; bundleId: string}> = [
    {id: 'iterm2', app: 'iTerm.app', bundleId: 'com.googlecode.iterm2'},
    {id: 'terminal', app: 'Terminal.app', bundleId: 'com.apple.Terminal'},
    {id: 'warp', app: 'Warp.app', bundleId: 'dev.warp.Warp-Stable'},
    {id: 'ghostty', app: 'Ghostty.app', bundleId: 'com.mitchellh.ghostty'},
    {id: 'wave', app: 'Wave.app', bundleId: 'dev.commandline.waveterm'},
  ];
  const order = terminalId ? [terminalId] : candidates.map((c) => c.id);
  const installed = order
    .map((id) => candidates.find((c) => c.id === id))
    .filter((c): c is {id: string; app: string; bundleId: string} => !!c && dirs.some((d) => existsSync(join(d, c.app))));
  for (const candidate of installed) {
    const shellLine = 'cd ' + posixQuote(spec.cwd) + ' && ' + [spec.command, ...spec.args].map(posixQuote).join(' ');
    const script = terminalScript(candidate.id, shellLine);
    if (!script) continue;
    try {
      await execFileAsync('/usr/bin/osascript', ['-e', script], {timeout: 10000});
      return {ok: true, terminal: candidate.id};
    } catch (err) {
      // 显式 terminalId 只有当前候选；未指定时才继续尝试下一个终端。
      void err;
    }
  }
  return {ok: false, reason: '本机没有支持「新建 tab + 自动输入」的终端（或缺少辅助功能权限）'};
}
