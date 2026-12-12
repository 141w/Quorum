#!/usr/bin/env node
/**
 * 远端 worktree 命令构造测试。
 * 不断言真的连上远端（依赖环境），只断言：本地宿主路径不变、远端宿主命令被正确包装。
 */
import assert from 'node:assert/strict';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const dist = join(here, '..', 'dist');
const { isGitRepo, createWorktree } = await import('file://' + join(dist, 'worktree.js'));
const { LOCAL_HOST, wrapRemote, remoteCommandLine } = await import('file://' + join(dist, 'host-router.js'));

let failures = 0;
function check(name, fn) {
  try { fn(); console.log('  PASS ' + name); }
  catch (e) { console.log('  FAIL ' + name + ' — ' + e.message); failures++; }
}

check('本地宿主 isGitRepo 对非 git 目录返回 false（不抛）', () => {
  assert.equal(isGitRepo('/tmp'), false);
});

check('远端 worktree 命令被包成 ssh', () => {
  const host = { id: 'r', kind: 'ssh', target: 'u@h', cwd: '/srv/app' };
  const r = wrapRemote(host, 'git', ['worktree', 'add', '--detach', '/srv/app/.agent-hub/worktrees/t1', 'HEAD']);
  assert.equal(r.command, 'ssh');
  const last = r.args[r.args.length - 1];
  assert.ok(last.startsWith("cd '/srv/app' && 'git'"));
  assert.ok(last.includes("'--detach'"));
  assert.ok(last.includes("'/srv/app/.agent-hub/worktrees/t1'"));
});

check('本地宿主 git 命令不被包装', () => {
  const r = wrapRemote(LOCAL_HOST, 'git', ['status', '--porcelain']);
  assert.deepEqual(r, { command: 'git', args: ['status', '--porcelain'] });
});

check('远端路径含空格时整体加引号', () => {
  const host = { id: 'r', kind: 'ssh', target: 'u@h', cwd: '/srv/my app' };
  assert.equal(remoteCommandLine(host, 'ls', []), "cd '/srv/my app' && 'ls'");
});

check('远端 createWorktree 拒绝 ~ 开头的 cwd', () => {
  const r = createWorktree('~/repo', 't1', { id: 'r', kind: 'ssh', target: 'u@h', cwd: '~/repo' });
  assert.equal(r.ok, false);
  assert.match(r.error, /不能用 ~ 开头/);
});

if (failures) { console.error(failures + ' 项失败'); process.exit(1); }
console.log('worktree-host-test: 全部通过');
