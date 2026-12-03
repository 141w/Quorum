/**
 * 从 shell/assets/Quorum-icon-source.png（1024×1024 纯白底）生成 macOS .icns。
 *
 * 用法：npm run make:icon
 *
 * 源图已合成白底，本脚本只负责按 macOS 规范切尺寸并 iconutil 打包；
 * 重复使用同一源图可稳定复现同一个 Quorum.icns。
 */
const { spawnSync } = require('node:child_process');
const { existsSync, mkdirSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join, resolve: rp } = require('node:path');

const shellRoot = rp(__dirname, '..');
const source = rp(process.argv[2] || join(shellRoot, 'assets', 'Quorum-icon-source.png'));
const out = rp(process.argv[3] || join(shellRoot, 'assets', 'Quorum.icns'));

if (!existsSync(source)) {
  console.error('找不到图标源图：' + source);
  process.exit(1);
}

const stage = join(tmpdir(), 'quorum-iconset-' + process.pid + '.iconset');
rmSync(stage, { recursive: true, force: true });
mkdirSync(stage, { recursive: true });

const sizes = [
  ['icon_16x16.png', 16],
  ['icon_16x16@2x.png', 32],
  ['icon_32x32.png', 32],
  ['icon_32x32@2x.png', 64],
  ['icon_128x128.png', 128],
  ['icon_128x128@2x.png', 256],
  ['icon_256x256.png', 256],
  ['icon_256x256@2x.png', 512],
  ['icon_512x512.png', 512],
  ['icon_512x512@2x.png', 1024],
];

function run(cmd, args) {
  const r = spawnSync(cmd, args, { encoding: 'utf8' });
  if (r.status !== 0) {
    console.error(cmd + ' 失败：' + String(r.stderr || r.stdout || 'unknown').trim().slice(-500));
    process.exit(1);
  }
}

try {
  for (const [name, size] of sizes) {
    run('sips', ['-z', String(size), String(size), source, '--out', join(stage, name)]);
  }
  run('iconutil', ['-c', 'icns', stage, '-o', out]);
  console.log('ICNS ' + out);
} finally {
  rmSync(stage, { recursive: true, force: true });
}
