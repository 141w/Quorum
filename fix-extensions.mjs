#!/usr/bin/env node
/**
 * 给转译产物补 ES module 的 .js 扩展名。
 *
 * tsc 的 moduleResolution:node 不补扩展名（Node CJS 风格），而浏览器
 * ESM 要求显式扩展名。每次重跑 tsc 后都要执行本脚本：
 *   node fix-extensions.mjs
 */
import { existsSync, readdirSync, statSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

const DIRS = ['web/vendor/bots', 'web/vendor/hud'];
let patched = 0;

/**
 * './a' → './a.js'；'./dir' 指向目录时 → './dir/index.js'。
 * 只看磁盘上是否真有对应文件，所以带点的无扩展名模块（'./bot.v2'）也能补；
 * 已经有扩展名的（'./already.js'）不会命中，因为 'already.js.js' 不存在。
 */
function rewriteSpecifier(spec, file) {
  if (!spec.startsWith('.')) return spec;
  const match = spec.match(/^([^?#]*)([?#].*)?$/);
  if (!match) return spec;
  const [, pathname, suffix = ''] = match;
  if (!pathname || pathname.endsWith('/')) return spec;
  const base = resolve(dirname(file), pathname);
  if (existsSync(base + '.js')) return pathname + '.js' + suffix;
  if (existsSync(join(base, 'index.js'))) return pathname + '/index.js' + suffix;
  return spec;
}

const isWordStart = (c) => /[A-Za-z_$]/.test(c);
const isWordChar = (c) => /[A-Za-z0-9_$]/.test(c);

/** 字符串/模板字面量的结束下标（不含）；未闭合时返回行尾或文件尾。 */
function stringEnd(src, start) {
  const quote = src[start];
  for (let i = start + 1; i < src.length; i++) {
    const c = src[i];
    if (c === '\\') { i++; continue; }
    if (c === quote) return i + 1;
    if (quote !== '`' && c === '\n') return i;
  }
  return src.length;
}

/**
 * 只改写代码位置的模块说明符：注释、字符串、模板字面量的内容原样保留，
 * 所以注释里的 `from './x'` 示例、以及 new URL('./assets/x.json', import.meta.url)
 * 这类运行时 URL 都不会被当成 import 处理。
 * shortcut: 不解析正则字面量；vendor 产物里没有含引号的正则，出现时需升级为真正 tokenizer。
 */
function rewriteSource(src, file) {
  let out = '';
  let i = 0;
  // 上一个代码 token 是 from / import，则下一个字符串是模块说明符。
  let expect = false;
  while (i < src.length) {
    const c = src[i];
    if (c === '/' && src[i + 1] === '/') {
      const stop = src.indexOf('\n', i);
      const end = stop < 0 ? src.length : stop;
      out += src.slice(i, end);
      i = end;
      continue;
    }
    if (c === '/' && src[i + 1] === '*') {
      const stop = src.indexOf('*/', i + 2);
      const end = stop < 0 ? src.length : stop + 2;
      out += src.slice(i, end);
      i = end;
      continue;
    }
    if (c === '"' || c === "'" || c === '`') {
      const end = stringEnd(src, i);
      const closed = end > i + 1 && src[end - 1] === c;
      const spec = closed ? src.slice(i + 1, end - 1) : '';
      const rewritten = expect && closed && c !== '`' ? rewriteSpecifier(spec, file) : spec;
      out += rewritten === spec ? src.slice(i, end) : c + rewritten + c;
      expect = false;
      i = end;
      continue;
    }
    if (isWordStart(c)) {
      let j = i + 1;
      while (j < src.length && isWordChar(src[j])) j++;
      const word = src.slice(i, j);
      out += word;
      // obj.from('./x') 里的 from 是方法名，不是模块关键字。
      const before = src[i - 1] ?? '';
      expect = (word === 'from' || word === 'import') && before !== '.' && !isWordChar(before);
      i = j;
      continue;
    }
    out += c;
    // import( 与空白不打断；其它字符说明这个 from/import 不是模块说明符。
    expect = expect && (c === '(' || c === ' ' || c === '\t' || c === '\n' || c === '\r');
    i++;
  }
  return out;
}

function walk(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) { walk(p); continue; }
    if (!name.endsWith('.js')) continue;
    const before = readFileSync(p, 'utf8');
    const after = rewriteSource(before, p);
    if (after !== before) { writeFileSync(p, after); patched++; }
  }
}

for (const dir of DIRS) {
  // 全新 checkout（或 tarball 缺 ignored 产物）时目录可能不存在，跳过而不是抛 ENOENT。
  if (!existsSync(dir)) { console.warn('[fix-extensions] 跳过不存在的目录', dir); continue; }
  walk(dir);
}
console.log('[fix-extensions] patched', patched, 'files');
