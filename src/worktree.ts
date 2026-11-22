/**
 * Git Worktree 隔离（NEXT_PLAN Phase 5，借鉴 T3 Code isolation:'worktree'）。
 * 被委派的 Agent 在独立 worktree 里真改代码、跑测试，不弄脏主工作区。
 * 布局：<baseDir>/.agent-hub/worktrees/<taskId>，分支 quorum/<taskId>。
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

export interface WorktreeInfo {
  path: string;
  branch: string;
  baseCommit: string;
}

export type WorktreeResult =
  | { ok: true; info: WorktreeInfo }
  | { ok: false; error: string };

function git(cwd: string, args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

export function isGitRepo(dir: string): boolean {
  try {
    return git(dir, ['rev-parse', '--is-inside-work-tree']) === 'true';
  } catch {
    return false;
  }
}

/** 基于当前 HEAD 切一个 detached worktree。任务结束后保留供人工检查（removeWorktree 显式清理）。 */
export function createWorktree(baseDir: string, taskId: string): WorktreeResult {
  if (!existsSync(baseDir)) return { ok: false, error: '工作目录不存在: ' + baseDir };
  if (!isGitRepo(baseDir)) {
    return { ok: false, error: baseDir + ' 不是 Git 仓库，无法使用 isolation:"worktree"（可改用 isolation:"shared"）' };
  }
  const path = join(baseDir, '.agent-hub', 'worktrees', taskId);
  const branch = 'quorum/' + taskId;
  try {
    mkdirSync(join(baseDir, '.agent-hub', 'worktrees'), { recursive: true });
    const baseCommit = git(baseDir, ['rev-parse', 'HEAD']);
    git(baseDir, ['worktree', 'add', '--detach', path, 'HEAD']);
    return { ok: true, info: { path, branch, baseCommit } };
  } catch (err) {
    return { ok: false, error: 'git worktree add 失败: ' + String(err instanceof Error ? err.message : err) };
  }
}

/** 收尾时回收 worktree（任务取消或人工清理时调用）。 */
export function removeWorktree(baseDir: string, path: string): { ok: boolean; error?: string } {
  try {
    git(baseDir, ['worktree', 'remove', '--force', path]);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: String(err instanceof Error ? err.message : err) };
  }
}

/** 收集 worktree 里的改动概览：diff --stat + 改动文件清单（供委派方判断子任务产出）。 */
export function collectWorktreeDiff(path: string): { stat: string; files: string[] } {
  try {
    const stat = git(path, ['diff', '--stat', 'HEAD']);
    const files = git(path, ['status', '--porcelain'])
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean)
      .map((l) => l.replace(/^[A-Z?! ]+\s+/, '').slice(0, 200));
    return { stat: stat.slice(0, 2000), files };
  } catch {
    return { stat: '', files: [] };
  }
}
