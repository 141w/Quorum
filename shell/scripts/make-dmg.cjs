/**
 * 从已打好的 Quorum.app 生成 DMG（不重新打包）。
 *
 * 用法：
 *   node scripts/make-dmg.cjs [appDir] [out.dmg]
 * 默认：
 *   appDir = dist-app/Quorum-darwin-arm64（含 Quorum.app 的目录）
 *   out    = dist-app/Quorum-<version>-<arch>.dmg
 *
 * 生成策略见 scripts/dmg-lib.cjs：diskutil 优先，hdiutil 回退，
 * 最后用 makehybrid(HFS+) → convert(UDZO) 两步法兜底。
 */
const { existsSync, readFileSync } = require('node:fs');
const { join, resolve: rp } = require('node:path');
const { createDmg } = require('./dmg-lib.cjs');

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

try {
  createDmg(appDir, out, PRODUCT_NAME);
  console.log('DMG ' + out);
} catch (err) {
  console.error(String((err && err.message) || err));
  process.exit(1);
}
