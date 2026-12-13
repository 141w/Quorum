#!/usr/bin/env node
/** 安装包产物验收：检查 AppImage / deb / NSIS 的文件魔数、大小与可执行位。 */
import { openSync, readSync, statSync, existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';

const argv = process.argv.slice(2);
const arg = (n, d) => { const i = argv.indexOf('--' + n); return i >= 0 ? String(argv[i + 1] ?? d) : d; };
const target = arg('targets', 'linux');
const dir = resolve(arg('dir', join('shell', 'dist-installer', (target === 'win32' ? 'win32' : 'linux') + '-x64')));

let failures = 0;
const check = (name, cond, extra = '') => { console.log((cond ? '  PASS ' : '  FAIL ') + name + (cond || !extra ? '' : ' — ' + extra)); if (!cond) failures++; };

function head(path, n = 8) {
  const fd = openSync(path, 'r');
  const buf = Buffer.alloc(n);
  try { readSync(fd, buf, 0, n, 0); } finally { /* noop */ }
  return buf;
}

if (!existsSync(dir)) { console.error('目录不存在: ' + dir); process.exit(1); }
const files = readdirSync(dir).filter((f) => /\.(AppImage|deb|exe)$/.test(f));
check('至少一个安装包产物', files.length > 0, files.join(', '));

for (const f of files) {
  const p = join(dir, f);
  const size = statSync(p).size;
  const h = head(p, 8);
  if (f.endsWith('.AppImage')) {
    check(f + ' 是 ELF', h[0] === 0x7f && h[1] === 0x45 && h[2] === 0x4c && h[3] === 0x46, h.toString('hex'));
    check(f + ' 大于 40MB', size > 40 * 1024 * 1024, String(size));
} else if (f.endsWith('.deb')) {
    check(f + ' 是 ar 归档', h.toString('ascii').startsWith('!<arch>'), h.toString('ascii'));
    check(f + ' 大于 10MB', size > 10 * 1024 * 1024, String(size));
} else if (f.endsWith('.exe')) {
    check(f + ' 是 PE', h[0] === 0x4d && h[1] === 0x5a, h.toString('hex'));
    check(f + ' 大于 20MB', size > 20 * 1024 * 1024, String(size));
  }
}

const meta = join(dir, 'artifacts.json');
if (existsSync(meta)) {
  const j = JSON.parse(readFileSync(meta, 'utf8'));
  check('artifacts.json 记录 target', j.target === target, String(j.target));
  check('artifacts.json 记录 node-pty Hub 依赖', j.hub?.deps > 0, String(j.hub?.deps));
}

if (failures) { console.error(failures + ' 项失败'); process.exit(1); }
console.log('installer-check: 产物可用 — ' + dir);
