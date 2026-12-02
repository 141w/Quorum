/**
 * DMG 生成公共实现（package-app.cjs 与 make-dmg.cjs 共用）。
 *
 * 按顺序尝试三条路，任一成功即返回：
 *   1) diskutil image create from —— macOS 26 起的推荐命令；
 *   2) hdiutil create -srcfolder —— 旧系统回退；
 *   3) hdiutil makehybrid(HFS+) → hdiutil convert(UDZO) —— 两步法，
 *      不依赖「创建并挂载空卷」，在受限沙箱/CI 里也能出包；
 *      HFS 混合镜像保留符号链接与可执行位（Electron .app 依赖这两样）；
 *      注意：makehybrid 会给镜像内文件写 com.apple.FinderInfo，
 *      `codesign --verify --strict` 可能因此告警，但不影响应用启动。
 * 三条都失败才抛错，并汇总各自原因。
 */
const { spawnSync } = require('node:child_process');
const { existsSync, unlinkSync } = require('node:fs');

function tail(text) {
  return String(text || 'unknown').trim().slice(-300);
}

function createDmg(sourceFolder, dest, productName = 'Quorum') {
  if (existsSync(dest)) {
    try { unlinkSync(dest); } catch { /* 交给命令覆盖 */ }
  }
  const failures = [];

  const attempt = (label, cmd, args) => {
    const r = spawnSync(cmd, args, { encoding: 'utf8' });
    if (r.status === 0 && existsSync(dest)) return true;
    failures.push(label + ': ' + tail(r.stderr || r.stdout));
    return false;
  };

  if (attempt('diskutil image create from', 'diskutil',
    ['image', 'create', 'from', '--format', 'UDZO', '--volumeName', productName, sourceFolder, dest])) return;
  if (attempt('hdiutil create -srcfolder', 'hdiutil',
    ['create', '-volname', productName, '-srcfolder', sourceFolder, '-ov', '-format', 'UDZO', dest])) return;

  const tmp = dest + '.hybrid.dmg';
  try {
    if (existsSync(tmp)) { try { unlinkSync(tmp); } catch { /* ignore */ } }
    // HFS 混合镜像会把 xattr 落成 resource fork，严格 codesign 校验会报
    // 「resource fork, Finder information, or similar detritus not allowed」。
    // provenance 等 xattr 对运行无影响，写入镜像前先清掉。
    spawnSync('xattr', ['-cr', sourceFolder], { encoding: 'utf8' });
    const hybrid = spawnSync('hdiutil',
      ['makehybrid', '-hfs', '-hfs-volume-name', productName, '-o', tmp, sourceFolder],
      { encoding: 'utf8' });
    if (hybrid.status !== 0 || !existsSync(tmp)) {
      failures.push('hdiutil makehybrid: ' + tail(hybrid.stderr || hybrid.stdout));
    } else {
      const conv = spawnSync('hdiutil',
        ['convert', tmp, '-format', 'UDZO', '-o', dest],
        { encoding: 'utf8' });
      if (conv.status === 0 && existsSync(dest)) return;
      failures.push('hdiutil convert: ' + tail(conv.stderr || conv.stdout));
    }
  } finally {
    if (existsSync(tmp)) { try { unlinkSync(tmp); } catch { /* ignore */ } }
  }

  throw new Error('dmg 生成失败（三条路径均不可用）：\n' + failures.join('\n'));
}

module.exports = { createDmg };
