#!/usr/bin/env node
/**
 * 远端 worktree 生产路径测试。
 * 用假 ssh 在本机执行远端命令，覆盖 createWorktree/removeWorktree，而不只验证命令字符串包装。
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const ROOT = join(here, '..');
const dist = join(ROOT, 'dist');
const { isGitRepo, createWorktree, removeWorktree } = await import('file://' + join(dist, 'worktree.js'));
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

check('远端 createWorktree/removeWorktree 走生产 ssh 路径', () => {
  const home = mkdtempSync(join(tmpdir(), 'quorum-worktree-host-'));
  const oldPath = process.env.PATH;
  const oldLog = process.env.FAKE_SSH_ARGV_LOG;
  try {
    const repo = join(home, 'repo');
    mkdirSync(repo);
    execFileSync('git', ['init', '-q'], { cwd: repo });
    writeFileSync(join(repo, 'README.md'), 'worktree host test\n');
    execFileSync('git', ['add', '.'], { cwd: repo });
    execFileSync('git', ['-c', 'user.name=test', '-c', 'user.email=test@example.invalid', 'commit', '-q', '-m', 'init'], { cwd: repo });
    const head = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8' }).trim();

    const bin = join(home, 'bin');
    mkdirSync(bin);
    const log = join(home, 'ssh-argv.jsonl');
    const fixture = pathToFileURL(join(ROOT, 'scripts/fixtures/fake-ssh.mjs')).href;
    writeFileSync(join(bin, 'ssh'), [
      '#!/usr/bin/env node',
      "import { appendFileSync } from 'node:fs';",
      "appendFileSync(process.env.FAKE_SSH_ARGV_LOG, JSON.stringify(process.argv.slice(2)) + '\\n');",
      `await import(${JSON.stringify(fixture)});`
    ].join('\n'));
    chmodSync(join(bin, 'ssh'), 0o755);
    process.env.PATH = bin + delimiter + (oldPath ?? '');
    process.env.FAKE_SSH_ARGV_LOG = log;

    const host = { id: 'loopback', kind: 'ssh', target: 'localhost', cwd: repo };
    const created = createWorktree(repo, 'remote-t1', host);
    assert.equal(created.ok, true, created.error);
    assert.equal(created.info.path, join(repo, '.agent-hub', 'worktrees', 'remote-t1'));
    assert.equal(created.info.baseCommit, head);
    assert.equal(existsSync(created.info.path), true);
    const calls = () => readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map((line) => JSON.parse(line));
    const createCalls = calls();
    assert.ok(createCalls.every((args) => args.includes('localhost')));
    assert.ok(createCalls.some((args) => args.at(-1).includes("'worktree' 'add' '--detach'")));
    assert.ok(createCalls.some((args) => args.at(-1).includes("'" + created.info.path + "'")));

    const removed = removeWorktree(repo, created.info.path, host);
    assert.equal(removed.ok, true, removed.error);
    assert.equal(existsSync(created.info.path), false);
    assert.ok(calls().some((args) => args.at(-1).includes("'worktree' 'remove' '--force'")));

    const failed = createWorktree(repo, 'bad-target', { ...host, target: 'not-localhost' });
    assert.equal(failed.ok, false);
  } finally {
    if (oldPath === undefined) delete process.env.PATH; else process.env.PATH = oldPath;
    if (oldLog === undefined) delete process.env.FAKE_SSH_ARGV_LOG; else process.env.FAKE_SSH_ARGV_LOG = oldLog;
    rmSync(home, { recursive: true, force: true });
  }
});

if (failures) { console.error(failures + ' 项失败'); process.exit(1); }
console.log('worktree-host-test: 全部通过');
