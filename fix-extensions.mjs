#!/usr/bin/env node
/**
 * 给转译产物补 ES module 的 .js 扩展名。
 *
 * tsc 的 moduleResolution:node 不补扩展名（Node CJS 风格），而浏览器
 * ESM 要求显式扩展名。每次重跑 tsc 后都要执行本脚本：
 *   node fix-extensions.mjs
 */
import { readdirSync, statSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const FIX = /(from\s+)(["'])([^"']+)(["'])/g;
let patched = 0;

function walk(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) { walk(p); continue; }
    if (!name.endsWith('.js')) continue;
    const before = readFileSync(p, 'utf8');
    const after = before.replace(FIX, (m, lead, q, path) =>
      path.startsWith('.') && !path.endsWith('.js') && !path.endsWith('.json')
        ? lead + q + path + '.js' + q
        : m);
    if (after !== before) { writeFileSync(p, after); patched++; }
  }
}

for (const dir of ['web/vendor/bots', 'web/vendor/hud']) walk(dir);
console.log('[fix-extensions] patched', patched, 'files');
