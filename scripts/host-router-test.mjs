#!/usr/bin/env node
/** 多宿主路由测试：本地零变化、远端命令包装与转义、宿主解析。 */
import assert from 'node:assert/strict';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const dist = join(here, '..', 'dist');
const { LOCAL_HOST, resolveHost, isRemote, wrapRemote, remoteCommandLine, sshArgv, probeHost } = await import('file://' + join(dist, 'host-router.js'));

let failures = 0;
function check(name, fn) {
  try { fn(); console.log('  PASS ' + name); }
  catch (e) { console.log('  FAIL ' + name + ' — ' + e.message); failures++; }
}

const remote = { id: 'build-box', kind: 'ssh', target: 'dev@10.0.0.5', cwd: '/srv/app' };

check('LOCAL_HOST 是 local 且 isRemote=false', () => {
  assert.equal(LOCAL_HOST.kind, 'local');
  assert.equal(isRemote(LOCAL_HOST), false);
});

check('本地宿主 wrapRemote 原样返回（零行为变化）', () => {
  const r = wrapRemote(LOCAL_HOST, 'claude', ['-p', 'hi']);
  assert.deepEqual(r, { command: 'claude', args: ['-p', 'hi'] });
});

check('未指定宿主时 resolveHost 回落 local', () => {
  assert.equal(resolveHost([LOCAL_HOST], undefined).id, 'local');
  assert.equal(resolveHost([LOCAL_HOST], '').id, 'local');
});

check('未知宿主 id 返回 null（不静默降级）', () => {
  assert.equal(resolveHost([LOCAL_HOST, remote], 'nope'), null);
});

check('远端宿主 resolveHost 命中', () => {
  const h = resolveHost([LOCAL_HOST, remote], 'build-box');
  assert.equal(h.kind, 'ssh');
  assert.equal(h.target, 'dev@10.0.0.5');
});

check('远端 wrapRemote 生成 ssh 命令', () => {
  const r = wrapRemote(remote, 'claude', ['-p', 'hi']);
  assert.equal(r.command, 'ssh');
  assert.ok(r.args.includes('BatchMode=yes'));
  const ti = r.args.indexOf('dev@10.0.0.5');
  assert.ok(ti > 0, 'target 应在参数里');
  // 关键：-- 必须在 target 之前（OpenSSH 遇首个非选项即停止解析，-- 放后面会被当远端命令）
  assert.equal(r.args[ti - 1], '--', '-- 必须紧邻 target 之前');
  assert.equal(r.args[r.args.length - 1], "cd '/srv/app' && 'claude' '-p' 'hi'");
});

check('sshArgv: -- 位于 target 之前', () => {
  const argv = sshArgv({ id: 'r', kind: 'ssh', target: 'u@h' }, 'echo hi');
  const ti = argv.indexOf('u@h');
  assert.equal(argv[ti - 1], '--');
  assert.equal(argv[ti + 1], 'echo hi');
});

check('sshArgv: target 以 - 开头时拒绝', () => {
  assert.throws(() => sshArgv({ id: 'r', kind: 'ssh', target: '-oProxyCommand=evil' }, 'echo hi'), /target 非法/);
});

check('远端 cwd 为 ~ 时用 $HOME 展开（仅 $HOME 裸露，其余单引号）', () => {
  const line = remoteCommandLine({ id: 'r', kind: 'ssh', target: 'u@h', cwd: '~/app' }, 'ls', []);
  assert.equal(line, "cd $HOME'/app' && 'ls'");
});

check('远端 cwd 含双引号不会被提前闭合（注入防护）', () => {
  const line = remoteCommandLine({ id: 'r', kind: 'ssh', target: 'u@h', cwd: '~/a"; rm -rf ~; "' }, 'ls', []);
  assert.ok(line.includes("$HOME'/a\"; rm -rf ~; \"'"), line);
});

check('远端 env 以 env K=V 前缀注入', () => {
  const line = remoteCommandLine({ id: 'r', kind: 'ssh', target: 'u@h', cwd: '/a' }, 'run', [], { env: { FOO: 'bar baz' } });
  assert.ok(line.includes("env 'FOO'='bar baz'"), line);
});

check('远端命令含空格与单引号被正确转义', () => {
  const line = remoteCommandLine(remote, 'echo', ["it's here", 'a b']);
  assert.equal(line, "cd '/srv/app' && 'echo' 'it'\\''s here' 'a b'");
});

check('无 cwd 的远端宿主不加 cd 前缀', () => {
  const h = { id: 'r2', kind: 'ssh', target: 'u@h' };
  assert.equal(remoteCommandLine(h, 'ls', ['-la']), "'ls' '-la'");
});

check('sshArgv 缺 target 时抛错', () => {
  assert.throws(() => sshArgv({ id: 'x', kind: 'ssh' }, 'echo hi'), /缺少 target/);
});

check('probeHost 对本地宿主恒 ok 且不发起连接', () => {
  const r = probeHost(LOCAL_HOST);
  assert.equal(r.ok, true);
  assert.equal(r.detail, 'local');
});

if (failures) { console.error(failures + ' 项失败'); process.exit(1); }
console.log('host-router-test: 全部通过');
