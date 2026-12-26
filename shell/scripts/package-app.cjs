/** 生成未签名 macOS .app（electron-packager）。
 * - 纯 JS 应用：不再携带 node-pty / @xterm 等原生模块，app.asar 完整自包含；
 * - web/ 复制到 app 根，window.ts 在打包后读 app 根下的 web/app.html；
 * - 只做 ad-hoc 签名（本机/受控分发能启动），不做公证：对外分发仍需自己的 Developer ID 重新签名 + notarize；
 * - codesign / hdiutil 任一步失败即非零退出，不产出「看起来成功」的半成品。
 */
const { packager } = require('@electron/packager');
const { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } = require('node:fs');
const { join, resolve } = require('node:path');
const { spawnSync } = require('node:child_process');
const { createDmg } = require('./dmg-lib.cjs');
const { numericBuildVersion, stageStatusVersion } = require('./stage-app.cjs');

const shellRoot = resolve(__dirname, '..');
const repoRoot = resolve(shellRoot, '..');
const out = join(shellRoot, 'dist-app');
const stage = join(out, 'stage');
const pkg = JSON.parse(readFileSync(join(shellRoot, 'package.json'), 'utf8'));

/** 产品名：产物 .app / dmg 都叫 Quorum。 */
const PRODUCT_NAME = 'Quorum';

const checkRequested = process.argv.includes('--check');
const reportedPlatform = checkRequested && process.env.QUORUM_PACKAGE_PLATFORM
  ? String(process.env.QUORUM_PACKAGE_PLATFORM)
  : process.platform;
const arch = process.arch === 'arm64' ? 'arm64' : 'x64';

// packager 必须显式拿到 Electron 版本，否则它会去读暂存目录里那份最小 package.json，
// 而 devDependencies 已被剥掉 → 只能靠猜，产物可能是错误版本的 Electron。
const electronVersion = pkg.devDependencies?.electron;
if (!electronVersion) {
  console.error('shell/package.json 的 devDependencies 里没有 electron，无法确定要打包的 Electron 版本');
  process.exit(1);
}
// devDependencies 可能写 ^44.7.0，比对时取版本号本体
const electronVersionPin = String(electronVersion).replace(/^[\^~]/, '');
const buildVersion = numericBuildVersion(pkg.version);

/**
 * 跨平台预检（--check）：只验证构建产物与打包元数据，不产出安装包、不下载 Electron。
 * 非 darwin 目前没有完整打包实现（Windows/Linux 安装包仍排期），所以 supported=false，
 * 但预检本身通过——CI 用它确认三平台都能构建出可打包的产物。
 */
if (checkRequested) {
  const artifacts = {
    shellEntry: join(shellRoot, 'dist-electron', 'main', 'index.js'),
    webEntry: join(repoRoot, 'web', 'app.html'),
    webBundle: join(repoRoot, 'web', 'dist', 'app.js'),
  };
  const hints = {
    shellEntry: 'npm --prefix shell run build',
    webEntry: 'git checkout / 检查 web/app.html',
    webBundle: 'npm run build:web',
  };
  const missing = [];
  const present = {};
  for (const [name, file] of Object.entries(artifacts)) {
    const ok = existsSync(file);
    present[name] = ok;
    if (!ok) missing.push({ artifact: name, file, hint: hints[name] });
  }
  const supported = reportedPlatform === 'darwin';
  console.log(JSON.stringify({
    mode: 'package-check',
    platform: reportedPlatform,
    hostPlatform: process.platform,
    arch,
    supported,
    electronVersion: electronVersionPin,
    buildVersion,
    productName: PRODUCT_NAME,
    artifacts: present,
    missing,
    note: supported ? 'macOS 打包可用' : '当前平台尚无完整安装包实现：预检通过，打包仍排期',
  }, null, 2));
  process.exit(missing.length ? 1 : 0);
}

// 只产出 macOS 包：非 darwin 上直接停手，避免把半成品当成成功结果。
if (process.platform !== 'darwin') {
  console.error('打包只支持 macOS（当前 ' + process.platform + '）');
  process.exit(1);
}
const dmgPath = join(out, PRODUCT_NAME + '-' + pkg.version + '-' + arch + '.dmg');
/** 可选 .icns 图标（有就带上，没有不阻塞打包）。 */
const iconPath = join(shellRoot, 'assets', PRODUCT_NAME + '.icns');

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

// 纯 JS 应用：不再需要任何原生模块（node-pty / @xterm 已在 T7 剥离）。
const required = [];
const optional = [];

rmSync(out, { recursive: true, force: true });
mkdirSync(join(stage, 'node_modules'), { recursive: true });

// 1. 入口与 UI
cpSync(join(shellRoot, 'dist-electron'), join(stage, 'dist-electron'), { recursive: true });
// React/Astryx 前端必须先构建出 web/dist，否则打包出来的 app.html 没有 bundle。
const webBuild = spawnSync(process.execPath, [join(repoRoot, 'scripts', 'build-web.mjs')], { cwd: repoRoot, stdio: 'inherit' });
if (webBuild.status !== 0) {
  console.error('web 前端构建失败，停止打包');
  process.exit(1);
}
// web/ 改白名单：只带运行时真正需要的，不再整目录拷贝
// （web/app/ 源码、omb.html/omb.js/omb.css 旧入口、未引用的原图都在浪费体积）。
const webStage = join(stage, 'web');
mkdirSync(webStage, { recursive: true });
const webWhitelist = ['app.html', 'dist', 'omb-data.js', 'omb-brand.js', 'omb-markdown.js', 'assets', 'vendor'];
for (const name of webWhitelist) {
  const from = join(repoRoot, 'web', name);
  if (existsSync(from)) cpSync(from, join(webStage, name), { recursive: true });
}
// 旧入口即使存在也不带（它们引用 web/app/ 源码，打包后必然 404）。
for (const legacy of ['omb.html', 'omb.js', 'omb.css', 'app']) {
  rmSync(join(webStage, legacy), { recursive: true, force: true });
}
for (const name of required) {
  const from = join(shellRoot, 'node_modules', name);
  if (existsSync(from)) cpSync(from, join(stage, 'node_modules', name), { recursive: true });
}
for (const name of optional) {
  const from = join(shellRoot, 'node_modules', name);
  if (existsSync(from)) cpSync(from, join(stage, 'node_modules', name), { recursive: true });
}

// 1b) Hub 运行时：让 /Applications/Quorum.app 自带 Hub，LaunchAgent 不必再依赖仓库。
// 只拷 dist 的 .js（跳过 142MB 双架构 status 二进制，壳自带 arm64 那份）+ MCP SDK。
const stageHub = require('./hub-bundle.cjs');
// 关键：输出到 stage 之外的独立目录。放 stage/hub 会让 packager 同时打进
// app.asar（20MB 重复）和 Resources/hub，产物白白大一倍。
// 目录名必须是 hub：extraResource 按 basename 复制到 Contents/Resources/。
const hubResourceDir = join(out, 'hub');
const hubInfo = stageHub(repoRoot, hubResourceDir);
console.log('HUB staged: ' + hubInfo.jsCount + ' js · ' + hubInfo.depCount + ' deps · pi=' + hubInfo.piStaged + ' guard=' + hubInfo.guardStaged);
for (const required of [
  join(stage, 'dist-electron', 'main', 'index.js'),
  join(stage, 'web', 'app.html'),
  join(stage, 'web', 'dist', 'app.js'),
  join(hubResourceDir, 'main.js'),
]) {
  if (!existsSync(required)) throw new Error('暂存产物缺少 ' + required);
}

// 3) status 守护进程二进制：不打进去，打包版的状态服务 100% 静默失效。
const statusArch = process.arch === 'arm64' ? 'arm64' : 'amd64';
const statusBin = join(repoRoot, 'dist', 'status', 'quorum-status-darwin-' + statusArch);
if (!existsSync(statusBin)) {
  console.error('缺少 ' + statusBin + '，先跑 npm run build:status');
  process.exit(1);
}
const binDir = join(stage, 'bin');
mkdirSync(binDir, { recursive: true });
cpSync(statusBin, join(binDir, 'quorum-status'));
// macOS .app 不走 stageApp，但必须遵守同一版本合同：非空首行 trim 后等于根包版本。
// 空/旧首行会让壳静默跳过或误报版本校验，属于与缺 sidecar 同级的降级。
const versionFile = join(repoRoot, 'dist', 'status', 'version.txt');
const requireStatus = process.env.QUORUM_REQUIRE_STATUS === '1';
const rootPkg = JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8'));
const versionStaged = stageStatusVersion(versionFile, binDir, { requireStatus, expectedVersion: rootPkg.version });
if (requireStatus && !versionStaged) {
  console.error('QUORUM_REQUIRE_STATUS=1 但缺少或过期的 ' + versionFile + '（期望首行 quorum-status ' + rootPkg.version + '），先跑 npm run build:status');
  process.exit(1);
}

// 2. 最小 package.json（不把 postinstall / devDependencies 带进 app）
const minimal = {
  name: pkg.name,
  version: pkg.version,
  description: pkg.description,
  main: pkg.main,
  private: true,
};
writeFileSync(join(stage, 'package.json'), JSON.stringify(minimal, null, 2) + '\n');

async function main() {
  const appPaths = await packager({
    dir: stage,
    name: PRODUCT_NAME,
    platform: 'darwin',
    arch,
    out,
    overwrite: true,
    // bin/ 必须 unpack：asar 内的二进制没法 exec。
    // @electron/packager 的选项名是 unpackDir（不是 unpack），相对 stage 目录。
    asar: { unpackDir: 'bin' },
    // hub 必须落在 Resources/ 平级（asar 内的文件没法作为 Node 入口直接执行）。
    // extraResource 会按目录 basename 复制，所以目录名要直接叫 hub。
    extraResource: [hubResourceDir],
    // 正式 bundle id + Apple Events 用途说明（面板贴合需要控制终端/桌面窗口）。
    appBundleId: 'com.quorum.app',
    extendInfo: {
      NSAppleEventsUsageDescription: 'Quorum 需要控制终端与桌面窗口，以便把 Agent 的原生面板贴合到主窗口。',
      CFBundleIdentifier: 'com.quorum.app',
    },
    prune: false,
    osxSign: false,
    ...(existsSync(iconPath) ? { icon: iconPath } : {}),
    electronVersion: electronVersionPin,
    ...(zipDir ? { electronZipDir: zipDir } : {}),
    appVersion: pkg.version,
    buildVersion,
  });
  if (appPaths.length === 0) throw new Error('packager 没有产出任何 .app');
  console.log('PACKAGED ' + appPaths.join('\nPACKAGED '));
  for (const appPath of appPaths) {
    const bundle = join(appPath, PRODUCT_NAME + '.app');
    // 产物结构自检：入口二进制与 asar 缺一不可（纯 JS，无 unpacked 原生模块）。
    const checks = [
      join(bundle, 'Contents', 'MacOS', PRODUCT_NAME),
      join(bundle, 'Contents', 'Resources', 'app.asar'),
      join(bundle, 'Contents', 'Resources', 'hub', 'main.js'),
      join(bundle, 'Contents', 'Resources', 'app.asar.unpacked', 'bin', 'quorum-status'),
      ...(process.env.QUORUM_REQUIRE_STATUS === '1'
        ? [join(bundle, 'Contents', 'Resources', 'app.asar.unpacked', 'bin', 'version.txt')]
        : []),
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
      PRODUCT_NAME + ' ' + pkg.version,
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
      '- 若 DMG 由 makehybrid 兜底生成，镜像内文件可能带 FinderInfo，`codesign --verify --strict` 会告警，但不影响启动；拖出后重新签名即可消除；',
      '- 桌面浮窗需要 macOS「辅助功能」权限；',
      '- CLI 类 Agent 会唤起系统默认终端；网页版依赖各站点自己的登录。',
      '',
      '启动：双击 ' + PRODUCT_NAME + '.app。',
    ].join('\n'));
    const dmg = dmgPath;
    if (process.env.SKIP_DMG === '1') {
      console.log('DMG SKIPPED（SKIP_DMG=1，只产出 .app）');
    } else {
      createDmg(appPath, dmg, PRODUCT_NAME);
      console.log('DMG ' + dmg);
    }
  }
}
main().catch((err) => {
  console.error(err);
  rmSync(out, { recursive: true, force: true });
  process.exit(1);
});
