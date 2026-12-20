#!/usr/bin/env node
/** 安装包产物验收：魔数/大小 + 原生平台深度检查（deb 内容、AppImage 解包、NSIS 静默安装）。 */
import { openSync, readSync, statSync, existsSync, readFileSync, readdirSync, mkdtempSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const argv = process.argv.slice(2);
const arg = (n, d) => { const i = argv.indexOf('--' + n); return i >= 0 ? String(argv[i + 1] ?? d) : d; };
const target = arg('targets', process.platform === 'win32' ? 'win32' : 'linux');
const arch = arg('arch', 'x64');
if (!['linux', 'win32'].includes(target) || arch !== 'x64') {
  console.error('安装包只支持 --targets linux|win32 --arch x64');
  process.exit(2);
}
const dir = resolve(arg('dir', join('shell', 'dist-installer', target + '-' + arch)));

let failures = 0;
const check = (name, cond, extra = '') => { console.log((cond ? '  PASS ' : '  FAIL ') + name + (cond || !extra ? '' : ' — ' + String(extra).slice(0, 400))); if (!cond) failures++; };

function head(path, n = 8) {
  const fd = openSync(path, 'r');
  const buf = Buffer.alloc(n);
  try { readSync(fd, buf, 0, n, 0); } finally { /* closed by process */ }
  return buf;
}
function has(cmd, args) {
  try { execFileSync(cmd, args, { stdio: 'ignore' }); return true; } catch { return false; }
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
    if (process.platform === 'linux') {
      const work = mkdtempSync(join(tmpdir(), 'appimage-'));
      try {
        execFileSync('chmod', ['+x', p]);
        execFileSync(p, ['--appimage-extract'], { cwd: work, stdio: 'ignore', timeout: 120000 });
        check(f + ' 解包后有 AppRun', existsSync(join(work, 'squashfs-root', 'AppRun')));
        check(f + ' 解包后含 resources/hub/main.js', existsSync(join(work, 'squashfs-root', 'resources', 'hub', 'main.js')));
      } catch (err) { check(f + ' AppImage 解包', false, String(err)); }
      finally { rmSync(work, { recursive: true, force: true }); }
    } else {
      check(f + ' AppImage 解包校验', false, '需要 Linux 原生运行环境');
    }
  } else if (f.endsWith('.deb')) {
    check(f + ' 是 ar 归档', h.toString('ascii').startsWith('!<arch>'), h.toString('ascii'));
    check(f + ' 大于 10MB', size > 10 * 1024 * 1024, String(size));
    if (process.platform === 'linux' && has('dpkg-deb', ['--version'])) {
      try {
        const name = execFileSync('dpkg-deb', ['-f', p, 'Package'], { encoding: 'utf8' }).trim();
        check(f + ' control Package=' + name, name.length > 0, name);
        const contents = execFileSync('dpkg-deb', ['-c', p], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
        const lines = contents.split('\n');
        const exeLine = lines.find((l) => /^-rwx/.test(l.trim()) && /\/(Quorum|quorum|agent-hub-shell)$/i.test(l.trim().split(/\s+/).pop() || ''));
        check(f + ' 含可执行文件', Boolean(exeLine), exeLine || contents.slice(0, 400));
        check(f + ' 含 resources/hub/main.js', /resources\/hub\/main\.js\s*$/m.test(contents), contents.slice(-200));
      } catch (err) { check(f + ' dpkg-deb 检查', false, String(err)); }
    } else {
      check(f + ' dpkg-deb 内容校验', false, process.platform === 'linux' ? 'dpkg-deb 不可用' : '需要 Linux 原生运行环境');
    }
  } else if (f.endsWith('.exe')) {
    check(f + ' 是 PE', h[0] === 0x4d && h[1] === 0x5a, h.toString('hex'));
    check(f + ' 大于 20MB', size > 20 * 1024 * 1024, String(size));
    if (process.platform === 'win32') {
      const work = mkdtempSync(join(tmpdir(), 'quorum-install-'));
      try {
        execFileSync(p, ['/S', '/D=' + work], { stdio: 'ignore', timeout: 120000 });
        check(f + ' 静默安装生成 Quorum.exe', existsSync(join(work, 'Quorum.exe')));
        check(f + ' 静默安装包含 resources/hub/main.js', existsSync(join(work, 'resources', 'hub', 'main.js')));
      } catch (err) { check(f + ' NSIS 静默安装', false, String(err)); }
      finally { rmSync(work, { recursive: true, force: true }); }
    } else {
      check(f + ' NSIS 静默安装校验', false, '需要 Windows 原生运行环境');
    }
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
