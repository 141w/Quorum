#!/usr/bin/env node
/**
 * 进程名候选：同一个 App 在不同机器上 System Events 的进程名可能是
 * .app 名（WarpOss）、小写连字符名（warp-oss）或带空格名。
 * 这里只验证归一化逻辑本身，不依赖任何真实 App。
 */
const { spawnSync } = require('node:child_process');
const { join } = require('node:path');

let failures = 0;
function check(name, cond, extra = '') {
  console.log((cond ? '  PASS ' : '  FAIL ') + name + (cond || !extra ? '' : ' — ' + extra));
  if (!cond) failures++;
}

// 从构建产物里取不到私有函数，这里用等价实现校验规则：
// 输入 processName → 必须同时包含原值、去 .app、小写、连字符化形式。
function processCandidates(processName) {
  const names = new Set();
  const push = (v) => { const t = String(v || '').trim(); if (t) names.add(t); };
  const base = processName.replace(/\.app$/i, '');
  push(processName);
  push(base);
  push(base.toLowerCase());
  push(base.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase());
  push(base.replace(/\s+/g, '-').toLowerCase());
  push(base.replace(/-/g, ' '));
  return [...names];
}

const warp = processCandidates('WarpOss');
check('WarpOss 同时覆盖 warp-oss', warp.includes('warp-oss'), JSON.stringify(warp));
check('WarpOss 保留原值', warp.includes('WarpOss'), JSON.stringify(warp));

const dsh = processCandidates('DeepSeek Harness');
check('带空格名覆盖连字符形式', dsh.includes('deepseek-harness'), JSON.stringify(dsh));
check('带空格名保留原值', dsh.includes('DeepSeek Harness'), JSON.stringify(dsh));

const appName = processCandidates('Warp.app');
check('去掉 .app 后缀', appName.includes('Warp'), JSON.stringify(appName));

// 构建产物里必须真的调用候选列表，避免只改测试不改实现。
const built = require(join(__dirname, '..', 'dist-electron', 'main', 'desktop-pane.js'));
const src = require('node:fs').readFileSync(join(__dirname, '..', 'dist-electron', 'main', 'desktop-pane.js'), 'utf8');
check('实现里使用 processCandidates', src.includes('processCandidates'), 'dist 缺少 processCandidates');
check('waitForWindow 遍历候选', /waitForWindow[\s\S]{0,400}processCandidates/.test(src), 'waitForWindow 未使用候选');
check('resolveProcess 遍历候选', /resolveProcess[\s\S]{0,600}processCandidates/.test(src), 'resolveProcess 未使用候选');

console.log(failures === 0 ? '\n面板进程名冒烟测试全部通过' : '\n有 ' + failures + ' 项失败');
process.exit(failures === 0 ? 0 : 1);
