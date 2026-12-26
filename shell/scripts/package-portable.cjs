/**
 * 生成 Windows / Linux 便携目录（不产安装包、不签名）。
 * 暂存逻辑复用 stage-app.cjs。
 */
const { existsSync, readFileSync, rmSync, statSync } = require('node:fs');
const { join, resolve } = require('node:path');

const { stageApp, shellRoot, repoRoot, PRODUCT_NAME, pkgJson, numericBuildVersion } = require('./stage-app.cjs');
process.env.ELECTRON_CACHE = process.env.ELECTRON_CACHE || join(repoRoot, '.electron-cache');
process.env.electron_config_cache = process.env.electron_config_cache || join(repoRoot, '.electron-cache');

/** 便携产物自检：导出以便 packaging-test 用最小目录执行，不依赖 Electron packager。 */
function verifyPortable(appPath, statusStaged, targetPlatform = process.platform, expectedVersion) {
  const executable = targetPlatform === 'win32' ? 'Quorum.exe' : 'Quorum';
  const required = [
    join(appPath, executable),
    join(appPath, 'resources', 'app.asar'),
    join(appPath, 'resources', 'hub', 'main.js'),
  ];
  const versionFile = join(appPath, 'resources', 'app.asar.unpacked', 'bin', 'version.txt');
  if (statusStaged) {
    required.push(join(appPath, 'resources', 'app.asar.unpacked', 'bin', targetPlatform === 'win32' ? 'quorum-status.exe' : 'quorum-status'));
    required.push(versionFile);
  }
  for (const file of required) {
    if (!existsSync(file) || !statSync(file).isFile() || statSync(file).size === 0) {
      throw new Error('便携产物缺少或为空: ' + file);
    }
  }
  if (statusStaged) {
    const firstLine = readFileSync(versionFile, 'utf8').split(/\r?\n/)[0]?.trim() || '';
    if (!firstLine) throw new Error('便携产物 status version.txt 首行为空: ' + versionFile);
    if (expectedVersion && firstLine !== 'quorum-status ' + expectedVersion) {
      throw new Error('便携产物 status version.txt 首行不匹配（期望 quorum-status ' + expectedVersion + '）: ' + firstLine);
    }
  }
}

function main() {
  const { packager } = require('@electron/packager');
  const argv = process.argv.slice(2);
  const arg = (n, d) => { const i = argv.indexOf('--' + n); return i >= 0 ? String(argv[i + 1] ?? d) : d; };
  const platform = arg('platform', process.platform === 'darwin' ? 'linux' : process.platform);
  const arch = arg('arch', 'x64');
  if (!['win32', 'linux'].includes(platform)) {
    console.error('便携目录只支持 --platform win32|linux');
    process.exit(2);
  }
  if (arch !== 'x64') {
    console.error('便携目录当前只支持 --arch x64');
    process.exit(2);
  }

  const pkg = pkgJson();
  const rootPkg = pkgJson(repoRoot);
  const electronVersion = pkg.devDependencies?.electron;
  if (!electronVersion) { console.error('shell/package.json 缺少 electron 版本'); process.exit(1); }
  const electronVersionPin = String(electronVersion).replace(/^[\^~]/, '');
  const buildVersion = numericBuildVersion(pkg.version);
  const out = join(shellRoot, 'dist-portable', platform + '-' + arch);

  // 发布包必须携带 status sidecar 与 version.txt：与 package-installer.cjs 同纪律，
  // build:status 失败 / 遗漏时不能静默产出降级便携目录。
  const requireStatus = process.env.QUORUM_REQUIRE_STATUS === '1';
  const { stage, hubResourceDir, hubInfo, statusStaged, versionStaged } = stageApp({ platform, arch, out, requireStatus });
  if (requireStatus && (!statusStaged || !versionStaged)) {
    throw new Error('release packaging requires the status sidecar and version.txt');
  }
  console.log('HUB staged: ' + hubInfo.jsCount + ' js · ' + hubInfo.depCount + ' deps · pi=' + hubInfo.piStaged + ' guard=' + hubInfo.guardStaged);

  packager({
    dir: stage,
    name: PRODUCT_NAME,
    platform,
    arch,
    out,
    overwrite: true,
    asar: { unpackDir: 'bin' },
    extraResource: existsSync(join(hubResourceDir, 'main.js')) ? [hubResourceDir] : [],
    prune: false,
    osxSign: false,
    electronVersion: electronVersionPin,
    download: { cacheRoot: join(repoRoot, '.electron-cache') },
    appVersion: pkg.version,
    buildVersion,
  }).then((result) => {
    if (!Array.isArray(result) || result.length === 0) throw new Error('packager 没有产出任何便携目录');
    const appPath = result[0];
    verifyPortable(appPath, statusStaged, platform, rootPkg.version);
    console.log(JSON.stringify({ ok: true, platform, arch, appPath, statusStaged, versionStaged, hub: { js: hubInfo.jsCount, deps: hubInfo.depCount } }, null, 2));
  }).catch((err) => {
    console.error('PORTABLE FAILED: ' + String(err instanceof Error ? err.message : err));
    rmSync(out, { recursive: true, force: true });
    process.exit(1);
  });
}

if (require.main === module) main();
module.exports = { verifyPortable };
