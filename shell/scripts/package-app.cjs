/**
 * 生成未签名 macOS .app（electron-packager）。
 * - 只带运行时需要的 node_modules：node-pty / node-addon-api / @xterm（xterm 运行时实际用 web/vendor 副本，保留依赖仅用于版本一致性）；
 * - web/ 复制到 app 根，window.ts 在打包后会读 app.asar/web；
 * - node-pty 的 .node 从 asar 解包；
 * - 只做 ad-hoc 签名（本机/受控分发能启动），不做公证：对外分发仍需自己的 Developer ID 重新签名 + notarize；
 * - codesign / hdiutil 任一步失败即非零退出，不产出"看起来成功"的半成品。
 */
const { packager } = require('@electron/packager');
const { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } = require('node:fs');
const { join, resolve } = require('node:path');
const { spawnSync } = require('node:child_process');

const shellRoot = resolve(__dirname, '..');
const repoRoot = resolve(shellRoot, '..');
const out = join(shellRoot, 'dist-app');
const stage = join(out, 'stage');
const pkg = JSON.parse(readFileSync(join(shellRoot, 'package.json'), 'utf8'));

// 只产出 macOS 包：非 darwin 上直接停手，避免把半成品当成成功结果。
if (process.platform !== 'darwin') {
  console.error('打包只支持 macOS（当前 ' + process.platform + '）');
  process.exit(1);
}
// packager 必须显式拿到 Electron 版本，否则它会去读暂存目录里那份最小 package.json，
// 而 devDependencies 已被剥掉 → 只能靠猜，产物可能是错误版本的 Electron。
const electronVersion = pkg.devDependencies?.electron;
if (!electronVersion) {
  console.error('shell/package.json 的 devDependencies 里没有 electron，无法确定要打包的 Electron 版本');
  process.exit(1);
}
// devDependencies 可能写 ^44.7.0，比对时取版本号本体
const electronVersionPin = String(electronVersion).replace(/^[\^~]/, '');
const arch = process.arch === 'arm64' ? 'arm64' : 'x64';
const dmgPath = join(out, 'Agent-Hub-' + pkg.version + '-' + arch + '.dmg');

/**
 * 离线打包通道：ELECTRON_ZIP_DIR 指向一个放着 electron-v<版本>-darwin-<arch>.zip 的目录。
 * 不设时 @electron/get 仍会去 github.com 拉 SHASUMS256.txt 校验缓存，本机网络到不了
 * github 就会整条链路失败；设了它则直接用本地 zip，不联网、不校验。
 */
const zipName = 'electron-v' + electronVersionPin + '-darwin-' + arch + '.zip';
const zipDir = process.env.ELECTRON_ZIP_DIR ? resolve(process.env.ELECTRON_ZIP_DIR) : '';
if (zipDir && !existsSync(join(zipDir, zipName))) {
  console.error('ELECTRON_ZIP_DIR 里没有 ' + zipName + '：' + zipDir);
  process.exit(1);
}

const required = [
  'node-pty',
  'node-addon-api',
  '@xterm',
];
const optional = ['@electron'];

rmSync(out, { recursive: true, force: true });
mkdirSync(join(stage, 'node_modules'), { recursive: true });

// 1. 入口与 UI
cpSync(join(shellRoot, 'dist-electron'), join(stage, 'dist-electron'), { recursive: true });
cpSync(join(repoRoot, 'web'), join(stage, 'web'), { recursive: true });
for (const name of required) {
  const from = join(shellRoot, 'node_modules', name);
  if (existsSync(from)) cpSync(from, join(stage, 'node_modules', name), { recursive: true });
}
for (const name of optional) {
  const from = join(shellRoot, 'node_modules', name);
  if (existsSync(from)) cpSync(from, join(stage, 'node_modules', name), { recursive: true });
}

// 2. 最小 package.json（不把 postinstall / devDependencies 带进 app）
const minimal = {
  name: pkg.name,
  version: pkg.version,
  description: pkg.description,
  main: pkg.main,
  private: true,
  dependencies: {
    'node-pty': pkg.dependencies['node-pty'],
    '@xterm/xterm': pkg.dependencies['@xterm/xterm'],
    '@xterm/addon-fit': pkg.dependencies['@xterm/addon-fit'],
  },
};
writeFileSync(join(stage, 'package.json'), JSON.stringify(minimal, null, 2) + '\n');

async function main() {
  const appPaths = await packager({
    dir: stage,
    name: 'Agent Hub',
    platform: 'darwin',
    arch,
    out,
    overwrite: true,
    asar: { unpackDir: 'node_modules/node-pty' },
    prune: false,
    osxSign: false,
    electronVersion: electronVersionPin,
    ...(zipDir ? { electronZipDir: zipDir } : {}),
    appVersion: pkg.version,
    buildVersion: pkg.version,
  });
  if (appPaths.length === 0) throw new Error('packager 没有产出任何 .app');
  console.log('PACKAGED ' + appPaths.join('\nPACKAGED '));
  for (const appPath of appPaths) {
    const bundle = join(appPath, 'Agent Hub.app');
    // 产物结构自检：入口二进制、asar、node-pty 解包目录缺一不可。
    const checks = [
      join(bundle, 'Contents', 'MacOS', 'Agent Hub'),
      join(bundle, 'Contents', 'Resources', 'app.asar'),
      join(bundle, 'Contents', 'Resources', 'app.asar.unpacked', 'node_modules', 'node-pty'),
    ];
    for (const p of checks) {
      if (!existsSync(p)) throw new Error('打包产物缺少 ' + p + '（.app 结构不完整，拒绝签名/出 dmg）');
    }
    // 版本回读：确认塞进 .app 的 Electron 就是 devDependencies 锁的那个版本，
    // 而不是 packager 在缺少 devDependencies 的暂存 package.json 上猜出来的。
    const fwPlist = join(bundle, 'Contents', 'Frameworks', 'Electron Framework.framework', 'Versions', 'A', 'Resources', 'Info.plist');
    if (!existsSync(fwPlist)) {
      throw new Error('找不到 ' + fwPlist + '（Electron Framework 布局与预期不符，无法回读版本）');
    }
    const fwVersion = (readFileSync(fwPlist, 'utf8').match(/<key>CFBundleVersion<\/key>\s*<string>([^<]+)<\/string>/) ?? [])[1] ?? '';
    if (fwVersion !== electronVersionPin) {
      throw new Error('产物里的 Electron 是 ' + (fwVersion || '未知') + '，与锁定的 ' + electronVersionPin + ' 不一致');
    }
    console.log('ELECTRON ' + fwVersion + ' · VERIFY ok');
    // 没有 Developer ID 时先做 ad-hoc 签名，保证本机/受控分发能启动；公证仍需证书。
    const sign = spawnSync('codesign', ['--force', '--deep', '--sign', '-', bundle], { encoding: 'utf8' });
    if (sign.status !== 0) {
      throw new Error('codesign 失败：' + String(sign.stderr || sign.stdout || 'unknown').slice(-500));
    }
    console.log('CODESIGN ' + bundle + ' ok (ad-hoc)');
    writeFileSync(join(appPath, 'README-FIRST.txt'), [
      'Agent Hub Shell ' + pkg.version,
      '',
      '前置条件：',
      '1. macOS（当前构建：' + process.arch + '）；',
      '2. Hub 已运行：node dist/main.js serve，或 agent-hub service install；',
      '3. 已配置 ~/.agent-hub/hub.json（human token）与所需模型凭据；',
      '4. 网页版登录态在专用 profile 中，第一次需要手工登录。',
      '',
      '已知限制：',
      '- 未签名/未公证（ad-hoc 签名）。首次打开如被 Gatekeeper 拦截，请右键 → 打开；',
      '- 对外分发前请用自己的 Developer ID 重新 codesign 并 notarize；',
      '- 桌面浮窗需要 macOS「辅助功能」权限；',
      '- CLI 面板只支持 claude / opencode / codex；网页版依赖各站点自己的登录。',
      '',
      '启动：双击 Agent Hub.app。',
    ].join('\n'));
    const dmg = dmgPath;
    const r = spawnSync('hdiutil', ['create', '-volname', 'Agent Hub', '-srcfolder', appPath, '-ov', '-format', 'UDZO', dmg], { encoding: 'utf8' });
    if (r.status !== 0 || !existsSync(dmg)) {
      throw new Error('dmg 生成失败：' + String(r.stderr || r.stdout || 'unknown').slice(-500));
    }
    console.log('DMG ' + dmg);
  }
}
main().catch((err) => {
  console.error(err);
  process.exit(1);
});
