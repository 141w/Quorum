/**
 * 多宿主路由（借鉴 Orca 的 local/ssh:/runtime: 宿主路由）。
 *
 * 只做「命令应该在哪台机器上跑」的决策与命令包装；不碰进程生命周期（那是 Waker 的事）。
 * 默认行为与只有本机时完全一致：LOCAL_HOST 的 wrapRemote 原样返回。
 */
import { execFileSync } from 'node:child_process';
import type { HostSpec } from './types.js';

/** 本机宿主：永远是列表首项，不可被配置覆盖。 */
export const LOCAL_HOST: HostSpec = { id: 'local', kind: 'local', displayName: '本机' };

/**
 * SSH 连接参数（对齐 vendor/pi 的硬化写法）：
 * - BatchMode：禁止交互式密码提示，连不上立即失败（不挂起巡检）
 * - ConnectTimeout：短超时
 * - StrictHostKeyChecking=accept-new：首次信任新主机键（MITM 权衡见 README）
 * - PermitLocalCommand=no / ClearAllForwardings=yes / ControlPath=none：禁止 ssh 配置里的本地命令与转发
 * - SendEnv=-*：默认不把本地环境泄漏到远端
 */
const SSH_OPTS = [
  '-o', 'BatchMode=yes',
  '-o', 'ConnectTimeout=5',
  '-o', 'StrictHostKeyChecking=accept-new',
  '-o', 'PermitLocalCommand=no',
  '-o', 'ClearAllForwardings=yes',
  '-o', 'ControlPath=none',
  '-o', 'SendEnv=-*',
];

export function isRemote(host: HostSpec | null | undefined): boolean {
  return !!host && host.kind === 'ssh';
}

/** 按 id 解析宿主；未指定 id 时回落本机；未知 id 返回 null（调用方据此报错，不静默降级）。 */
export function resolveHost(hosts: HostSpec[], id?: string): HostSpec | null {
  if (!id || id === LOCAL_HOST.id) return LOCAL_HOST;
  return hosts.find((h) => h.id === id) ?? null;
}

/** shell 单引号转义：把 ' 变成 '\\''，其余原样。 */
function shellQuote(s: string): string {
  return "'" + String(s).replace(/'/g, "'\\''") + "'";
}

/** 把可能以 ~ 开头的 cwd 展开成 $HOME 引用（仍需被引号包住以免提前展开）。 */
function expandCwd(cwd: string): string {
  if (cwd === '~') return '$HOME';
  if (cwd.startsWith('~/')) return '$HOME/' + cwd.slice(2);
  return cwd;
}

/**
 * 拼远端命令串：cd <cwd> && [env K=V ...] 'cmd' 'arg1' ...
 * cwd 必须是远端绝对路径或 ~ 开头；~ 展开为 $HOME 且不加引号以允许远端展开。
 */
export function remoteCommandLine(host: HostSpec, command: string, args: string[], opts?: { cwd?: string; env?: Record<string, string> }): string {
  const effectiveCwd = opts?.cwd ?? host.cwd;
  const parts: string[] = [];
  if (effectiveCwd) {
    const expanded = expandCwd(effectiveCwd);
    // 只让 $HOME 裸露以便远端展开；其余片段一律单引号，避免 $()/反引号/双引号被远端 shell 二次解析。
    const cwdRef = /^\$HOME($|\/)/.test(expanded) ? '$HOME' + shellQuote(expanded.slice('$HOME'.length)) : shellQuote(expanded);
    parts.push('cd ' + cwdRef);
  }
  const envPairs = Object.entries(opts?.env ?? {}).filter(([, v]) => v !== undefined && v !== null);
  const envPrefix = envPairs.length ? 'env ' + envPairs.map(([k, v]) => shellQuote(k) + '=' + shellQuote(String(v))).join(' ') + ' ' : '';
  const cmd = envPrefix + [shellQuote(command), ...args.map(shellQuote)].join(' ');
  parts.push(cmd);
  return parts.join(' && ');
}

/**
 * ssh 参数数组：['-o','BatchMode=yes',..., '--', target, remoteCommand]。
 * 注意 '--' 必须在 target 之前：OpenSSH 在遇到第一个非选项参数（target）后即停止解析选项，
 * 若把 '--' 放在 target 之后，它会被当作远端命令的第一个 token 而执行失败。
 */
export function sshArgv(host: HostSpec, remoteCommand: string): string[] {
  const target = (host.target ?? '').trim();
  if (!target) throw new Error('宿主 ' + host.id + ' 缺少 target（ssh user@host）');
  if (target.startsWith('-') || /[\s\x00-\x1f]/.test(target)) {
    throw new Error('宿主 ' + host.id + ' 的 target 非法（不能以 - 开头或含空白控制字符）: ' + target);
  }
  return [...SSH_OPTS, '--', target, remoteCommand];
}

/**
 * 把一次本地命令包装成「在某宿主上执行」。
 * 本地宿主：原样返回 { command, args }，调用方走原有 spawn 路径，零行为变化。
 * 远端宿主：返回 { command: 'ssh', args: [...sshArgv] }，远端 cwd/env 由命令串承担。
 */
export function wrapRemote(host: HostSpec | null | undefined, command: string, args: string[], opts?: { cwd?: string; env?: Record<string, string> }): { command: string; args: string[] } {
  if (!isRemote(host)) return { command, args };
  const h = host as HostSpec;
  return { command: 'ssh', args: sshArgv(h, remoteCommandLine(h, command, args, opts)) };
}

/** 探测宿主可达性：本地恒 ok；远端跑一次 echo，失败带上 stderr 尾部。 */
export function probeHost(host: HostSpec, timeoutMs = 5000): { ok: boolean; detail: string } {
  if (!isRemote(host)) return { ok: true, detail: 'local' };
  const h = host as HostSpec;
  try {
    // 连 cwd 一起探：真实执行总会 cd <cwd>，只测连通性会让「cwd 配错」的宿主误报 reachable。
    const probeCmd = h.cwd ? remoteCommandLine(h, 'echo', ['quorum-probe-ok']) : 'echo quorum-probe-ok';
    const out = execFileSync('ssh', sshArgv(h, probeCmd), {
      encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: timeoutMs,
    }).trim();
    return out.includes('quorum-probe-ok')
      ? { ok: true, detail: h.cwd ? 'reachable (cwd ok)' : 'reachable' }
      : { ok: false, detail: 'unexpected output: ' + out.slice(0, 120) };
  } catch (err) {
    const e = err as { stderr?: Buffer | string; message?: string };
    const tail = (e.stderr ? String(e.stderr) : e.message ?? '').trim().split('\n').slice(-2).join(' ');
    return { ok: false, detail: tail.slice(0, 240) || 'ssh failed' };
  }
}
