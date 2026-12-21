#!/usr/bin/env node
/**
 * 声明式 Agent 目录单元测试（直接 import 编译产物，无第三方依赖）。
 * 运行：npm run build && node scripts/agent-catalog-test.mjs
 */
import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const dist = join(here, '..', 'dist', 'agent-catalog.js');
const { AGENT_CATALOG, findCatalogEntry, detectCommand } = await import(pathToFileURL(dist));

let failures = 0;
function check(name, fn) {
  try {
    fn();
    console.log('  PASS ' + name);
  } catch (err) {
    failures++;
    console.log('  FAIL ' + name + ' — ' + ((err && err.message) || err));
  }
}

check("findCatalogEntry('claude') 命中且 command 为 claude", () => {
  const entry = findCatalogEntry('claude');
  assert.ok(entry, '应找到 claude 条目');
  assert.equal(entry.command, 'claude');
});

check("别名 'claude-code' 解析到 claude", () => {
  const entry = findCatalogEntry('claude-code');
  assert.ok(entry, '应通过别名找到条目');
  assert.equal(entry.id, 'claude');
});

check("别名 'deepseek-harness' / 'opencode2' 均能解析", () => {
  assert.equal(findCatalogEntry('deepseek-harness').id, 'dsh');
  assert.equal(findCatalogEntry('opencode2').id, 'opencode');
});

check('未知 id / 大小写 / 前后空白均不命中（精确匹配契约）', () => {
  assert.equal(findCatalogEntry('unknown-agent'), undefined);
  assert.equal(findCatalogEntry('CLAUDE'), undefined);
  assert.equal(findCatalogEntry(' claude'), undefined);
  assert.equal(findCatalogEntry('claude '), undefined);
});

check("detectCommand(claude) 返回 ['claude', '--version']", () => {
  assert.deepEqual(detectCommand(findCatalogEntry('claude')), ['claude', '--version']);
});

check('AGENT_CATALOG 仅包含已支持 runtime 且 id 唯一', () => {
  const ids = AGENT_CATALOG.map((e) => e.id);
  assert.deepEqual(ids, ['claude', 'codex', 'opencode', 'pi', 'dsh']);
  assert.equal(new Set(ids).size, ids.length);
  // 编译产物没有类型保护，显式断言 runtime 属于 Runtime 联合类型里的已支持值，
  // 否则新增/拼错 runtime 仍会通过本测试。
  const supportedRuntimes = ['dsh', 'claude', 'codex', 'opencode', 'pi', 'generic', 'human'];
  for (const entry of AGENT_CATALOG) {
    assert.ok(supportedRuntimes.includes(entry.runtime), '未支持的 runtime: ' + entry.id + ' -> ' + String(entry.runtime));
  }
});

console.log(failures === 0 ? '\nagent-catalog-test: 全部通过' : '\nagent-catalog-test: ' + failures + ' 项失败');
// 用 exitCode 而非 exit()：让已缓冲的 stdout/stderr 在退出前刷完，避免 CI 失败输出被截断。
if (failures > 0) process.exitCode = 1;
