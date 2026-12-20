#!/usr/bin/env node
/** 便携目录结构验收：检查 Electron 可执行文件、app.asar、Hub、node-pty 与状态二进制（可选）。 */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

let failures = 0;

const ROOT = resolve('.');
const requireFromShell = createRequire(pathToFileURL(join(ROOT, 'shell/package.json')));
const asar = requireFromShell('@electron/asar');
const argv = process.argv.slice(2);
const dirArg = argv.indexOf('--dir');
const win32 = argv.includes('--win32');
const platform = win32 ? 'win32' : 'linux';
const defaultDir = join(ROOT, 'shell', 'dist-portable', platform + '-x64', 'Quorum-' + platform + '-x64');
const dir = resolve(dirArg >= 0 ? argv[dirArg + 1] : defaultDir);
const exe = win32 ? 'Quorum.exe' : 'Quorum';

const app = resolve(dir, exe);
const resources = resolve(dir, 'resources');
const hub = resolve(resources, 'hub', 'main.js');
const asarPath = resolve(resources, 'app.asar');
const bin = resolve(resources, 'app.asar.unpacked', 'bin');

check(exe + ' 存在', existsSync(app), app);
check('resources/hub/main.js 存在', existsSync(hub), hub);
check('resources/app.asar 存在', existsSync(asarPath), asarPath);

// Windows 上 listPackage 返回反斜杠分隔，先统一成 POSIX 再比对。
const entries = new Set(asar.listPackage(asarPath).map((p) => p.replace(/\\/g, '/')));
for (const p of ['/package.json', '/dist-electron/main/index.js', '/web/app.html', '/web/dist/app.js']) {
  check('asar 含 ' + p, entries.has(p));
}
const manifest = JSON.parse(asar.extractFile(asarPath, 'package.json').toString());
check('main 指向 dist-electron/main/index.js', manifest.main === 'dist-electron/main/index.js', String(manifest.main));

const nodePty = resolve(resources, 'hub', 'node_modules', 'node-pty');
check('hub 内包含 node-pty', existsSync(nodePty), nodePty);
const statusName = existsSync(resolve(bin, 'quorum-status.exe')) ? 'quorum-status.exe' : 'quorum-status';
const status = resolve(bin, statusName);
console.log((existsSync(status) ? '  PASS ' : '  WARN ') + '状态二进制' + (existsSync(status) ? '存在' : '缺失（便携目录可用，状态服务降级）'));

function check(name, cond, extra = '') {
  console.log((cond ? '  PASS ' : '  FAIL ') + name + (cond || !extra ? '' : ' — ' + extra));
  if (!cond) failures++;
}
if (failures) { console.error(failures + ' 项失败'); process.exit(1); }
console.log('portable-check: 结构可用 — ' + dir);
