/**
 * Git Worktree 隔离（NEXT_PLAN Phase 5，借鉴 T3 Code isolation:'worktree'）。
 * 被委派的 Agent 在独立 worktree 里真改代码、跑测试，不弄脏主工作区。
 * 布局：<baseDir>/.agent-hub/worktrees/<taskId>，分支 quorum/<taskId>。
 *
 * 多宿主：传入远端 HostSpec 时，所有 git 命令改在远端执行（ssh），路径也是远端路径；
 * 本地宿主（或未传）走原来的 execFileSync 本机路径，行为不变。
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import type { HostSpec } from './types.js';
import { isRemote, sshArgv, remoteCommandLine } from './host-router.js';

export interface WorktreeInfo {
  path: string;
  branch: string;
  baseCommit: string;
}

export type WorktreeResult =
  | { ok: true; info: WorktreeInfo }
  | { ok: false; error: string };

/** 远端命令超时：git worktree add 在远端可能要拉大仓，给足 120s。 */
const REMOTE_GIT_TIMEOUT_MS = 120_000;

function git(cwd: string, args: string[], host?: HostSpec): string {
  if (isRemote(host)) {
    // 远端：复用 host-router 的 remoteCommandLine（cd + 引号转义 + ~/$HOME 处理与 delegate 一致），
    // 保证被测代码就是生产代码，不在 worktree 里重复一份易漂移的字符串拼接。
    const remote = remoteCommandLine(host as HostSpec, 'git', args, { cwd });
    return execFileSync('ssh', sshArgv(host as HostSpec, remote), {
      encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: REMOTE_GIT_TIMEOUT_MS,
    }).trim();
  }
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}


export function isGitRepo(dir: string, host?: HostSpec): boolean {
  try {
    return git(dir, ['rev-parse', '--is-inside-work-tree'], host) === 'true';
  } catch {
    return false;
  }
}

/** 基于当前 HEAD 切一个 detached worktree。任务结束后保留供人工检查（removeWorktree 显式清理）。 */
export function createWorktree(baseDir: string, taskId: string, host?: HostSpec): WorktreeResult {
  // 远端 ~ 开头无法安全拼 worktree 路径（join 出来的 ~ 不会被远端展开），先于任何探测拒绝。
  if (isRemote(host) && baseDir.startsWith('~')) {
    return { ok: false, error: '远端宿主 ' + (host as HostSpec).id + ' 的 cwd 不能用 ~ 开头，请配置绝对路径后再用 isolation:"worktree"' };
  }
  if (!isRemote(host) && !existsSync(baseDir)) return { ok: false, error: '工作目录不存在: ' + baseDir };
  if (!isGitRepo(baseDir, host)) {
    return { ok: false, error: baseDir + ' 不是 Git 仓库，无法使用 isolation:"worktree"（可改用 isolation:"shared"）' };
  }
  const path = join(baseDir, '.agent-hub', 'worktrees', taskId);
  const branch = 'quorum/' + taskId;
  try {
    if (isRemote(host)) {
      git(baseDir, ['worktree', 'add', '--detach', path, 'HEAD'], host);
    } else {
      mkdirSync(join(baseDir, '.agent-hub', 'worktrees'), { recursive: true });
      git(baseDir, ['worktree', 'add', '--detach', path, 'HEAD']);
    }
    const baseCommit = git(baseDir, ['rev-parse', 'HEAD'], host);
    return { ok: true, info: { path, branch, baseCommit } };
  } catch (err) {
    return { ok: false, error: 'git worktree add 失败: ' + String(err instanceof Error ? err.message : err) };
  }
}

/** 收尾时回收 worktree（任务取消或人工清理时调用）。 */
export function removeWorktree(baseDir: string, path: string, host?: HostSpec): { ok: boolean; error?: string } {
  try {
    git(baseDir, ['worktree', 'remove', '--force', path], host);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: String(err instanceof Error ? err.message : err) };
  }
}

/** 收集 worktree 里的改动概览：diff --stat + 改动文件清单（供委派方判断子任务产出）。 */
export function collectWorktreeDiff(path: string, host?: HostSpec): { stat: string; files: string[] } {
  try {
    const stat = git(path, ['diff', '--stat', 'HEAD'], host);
    const files = git(path, ['status', '--porcelain'], host)
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean)
      .map((l) => l.replace(/^[A-Z?! ]+\s+/, '').slice(0, 200));
    return { stat: stat.slice(0, 2000), files };
  } catch {
    return { stat: '', files: [] };
  }
}
