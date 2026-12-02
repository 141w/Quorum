/**
 * 从已打好的 Quorum.app 生成 DMG（不重新打包）。
 *
 * 用法：
 *   node scripts/make-dmg.cjs [appDir] [out.dmg]
 * 默认：
 *   appDir = dist-app/Quorum-darwin-arm64（含 Quorum.app 的目录）
 *   out    = dist-app/Quorum-<version>-<arch>.dmg
 *
 * macOS 26 起 hdiutil create 已弃用，优先 diskutil image create from，
 * 失败回退 hdiutil；两者都失败则非零退出。
 */
const { spawnSync } = require('node:child_process');
const { existsSync, readFileSync } = require('node:fs');
const { join, resolve: rp } = require('node:path');

const shellRoot = rp(__dirname, '..');
const pkg = JSON.parse(readFileSync(join(shellRoot, 'package.json'), 'utf8'));
const PRODUCT_NAME = 'Quorum';
const arch = process.arch === 'arm64' ? 'arm64' : 'x64';

const appDir = rp(process.argv[2] || join(shellRoot, 'dist-app', PRODUCT_NAME + '-darwin-' + arch));
const out = rp(process.argv[3] || join(shellRoot, 'dist-app', PRODUCT_NAME + '-' + pkg.version + '-' + arch + '.dmg'));

if (!existsSync(appDir)) {
  console.error('找不到 app 目录：' + appDir + '\n先运行 npm run package:app 生成 .app。');
  process.exit(1);
}
if (!existsSync(join(appDir, PRODUCT_NAME + '.app'))) {
  console.error(appDir + ' 里没有 ' + PRODUCT_NAME + '.app');
  process.exit(1);
}

const attempts = [
  ['diskutil', ['image', 'create', 'from', '--format', 'UDZO', '--volumeName', PRODUCT_NAME, appDir, out]],
  ['hdiutil', ['create', '-volname', PRODUCT_NAME, '-srcfolder', appDir, '-ov', '-format', 'UDZO', out]],
];
const failures = [];
for (const [cmd, args] of attempts) {
  console.log('→ ' + cmd + ' ' + args.join(' '));
  const r = spawnSync(cmd, args, { encoding: 'utf8' });
  if (r.status === 0 && existsSync(out)) {
    console.log('DMG ' + out);
    process.exit(0);
  }
  failures.push(cmd + ': ' + String(r.stderr || r.stdout || 'unknown').trim().slice(-400));
}
console.error('DMG 生成失败（diskutil 与 hdiutil 均不可用）：\n' + failures.join('\n'));
process.exit(1);
