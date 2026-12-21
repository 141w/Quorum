#!/usr/bin/env node
/** 能力驱动 Provider 声明测试：验证默认值推断、显式覆盖、目录声明与向后兼容。 */
import assert from 'node:assert/strict';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const dist = join(here, '..', 'dist');
const { makeAgent, resolveCapabilities } = await import(pathToFileURL(join(dist, 'config.js')));

let failures = 0;
function check(name, fn) {
  try { fn(); console.log('  PASS ' + name); }
  catch (e) { console.log('  FAIL ' + name + ' — ' + e.message); failures++; }
}

check('makeAgent 保留原始 capabilities（不固化推断默认值）', () => {
  const a = makeAgent({ id: 'c1', runtime: 'claude' });
  assert.equal(a.capabilities, undefined);
});

check('claude 默认 sessionResume=true / worktree=true / structuredOutput=true', () => {
  const a = makeAgent({ id: 'c1', runtime: 'claude' });
  const c = resolveCapabilities(a);
  assert.equal(c.sessionResume, true);
  assert.equal(c.worktree, true);
  assert.equal(c.structuredOutput, true);
  assert.equal(c.mcp, false); // consult 默认无 MCP 工具
  assert.equal(c.fork, false);
});

check('generic 运行时（consult）worktree=false / structuredOutput=true（显式覆盖可关闭）', () => {
  const a = makeAgent({ id: 'g1', runtime: 'generic' });
  const c = resolveCapabilities(a);
  assert.equal(c.worktree, false);
  assert.equal(c.structuredOutput, true);
  assert.equal(c.mcp, false); // consult 实例默认 --strict-mcp-config，无 MCP 工具
});

check('wake.steerable 推断 steer=true', () => {
  const a = makeAgent({ id: 's1', runtime: 'codex', wake: { command: 'codex', args: ['--listen'], stdinPrompt: true, parse: 'raw', steerable: true } });
  assert.equal(resolveCapabilities(a).steer, true);
});

check('显式 capabilities 覆盖目录与运行时默认值', () => {
  const a = makeAgent({ id: 'x1', runtime: 'claude', capabilities: { worktree: false, fork: true } });
  const c = resolveCapabilities(a);
  assert.equal(c.worktree, false);
  assert.equal(c.fork, true);
  assert.equal(c.sessionResume, true);
});

check('目录声明生效：codex sessionResume=true', () => {
  const a = makeAgent({ id: 'cx', runtime: 'codex' });
  assert.equal(resolveCapabilities(a).sessionResume, true);
});

if (failures) { console.error(failures + ' 项失败'); process.exit(1); }
console.log('capabilities-test: 全部通过');
