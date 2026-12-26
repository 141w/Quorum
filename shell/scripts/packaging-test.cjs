#!/usr/bin/env node
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');

const { stageApp, numericBuildVersion, assertPackageTarget, stageStatusVersion } = require('./stage-app.cjs');
const stageHub = require('./hub-bundle.cjs');
const repoRoot = resolve(__dirname, '..', '..');
const temp = mkdtempSync(join(tmpdir(), 'quorum-packaging-test-'));

function writePackage(dir, pkg) {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'package.json'), JSON.stringify(pkg, null, 2) + '\n');
}

function runScript(script, args) {
  return spawnSync(process.execPath, [join(__dirname, script), ...args], {
    cwd: repoRoot,
    encoding: 'utf8',
  });
}

try {
  assert.equal(numericBuildVersion('0.3.1-beta.2'), '0.3.1');
  assert.equal(numericBuildVersion('1.2'), '1.2.0');
  assert.throws(() => numericBuildVersion('beta'), /buildVersion/);
  assert.doesNotThrow(() => assertPackageTarget('linux', 'x64'));
  assert.doesNotThrow(() => assertPackageTarget('win32', 'x64'));
  assert.doesNotThrow(() => assertPackageTarget('darwin', 'arm64'));
  assert.throws(() => assertPackageTarget('linux', 'ia32'), /不支持的打包目标/);
  console.log('PASS numeric build versions and target matrix');

  const fixture = join(temp, 'repo');
  mkdirSync(join(fixture, 'dist'), { recursive: true });
  writeFileSync(join(fixture, 'dist', 'main.js'), 'console.log("fixture");\n');
  writePackage(fixture, { name: 'fixture', version: '1.0.0', main: 'dist/main.js', dependencies: { required: '1.0.0' } });
  const hubOut = join(temp, 'hub');
  assert.throws(() => stageHub(fixture, hubOut), /缺少必需依赖 required/);
  assert.equal(existsSync(hubOut), false, 'failed Hub staging must remove partial output');

  const requiredDir = join(fixture, 'node_modules', 'required');
  writePackage(requiredDir, {
    name: 'required',
    version: '1.0.0',
    dependencies: { transitive: '1.0.0' },
    optionalDependencies: { 'optional-native': '1.0.0' },
  });
  assert.throws(() => stageHub(fixture, hubOut), /缺少必需依赖 transitive/);
  assert.equal(existsSync(hubOut), false);

  writePackage(join(fixture, 'node_modules', 'transitive'), { name: 'transitive', version: '1.0.0' });
  const info = stageHub(fixture, hubOut);
  assert.ok(info.jsCount >= 1);
  assert.ok(info.depCount >= 2);
  assert.ok(existsSync(join(hubOut, 'main.js')));
  assert.ok(existsSync(join(hubOut, 'node_modules', 'required', 'package.json')));
  assert.ok(existsSync(join(hubOut, 'node_modules', 'transitive', 'package.json')));
  assert.equal(existsSync(join(hubOut, 'node_modules', 'optional-native')), false);
  console.log('PASS Hub staging fails required dependencies but allows optional natives');

  const scopedDir = join(fixture, 'node_modules', '@scope', 'pkg');
  assert.equal(
    stageHub.stagedPackagePath(fixture, hubOut, { name: '@scope/pkg', dir: scopedDir }),
    join(hubOut, 'node_modules', '@scope', 'pkg'),
  );
  console.log('PASS scoped dependency paths use platform-native separators');

  for (const [script, args, message] of [
    ['package-portable.cjs', ['--platform', 'linux', '--arch', 'arm64'], /只支持 --arch x64/],
    ['package-portable.cjs', ['--platform', 'darwin'], /只支持 --platform win32\|linux/],
    ['package-installer.cjs', ['--targets', 'linux', '--arch', 'arm64'], /只支持 --arch x64/],
    ['package-installer.cjs', ['--targets', 'darwin'], /只支持 --targets linux\|win32/],
  ]) {
    const run = runScript(script, args);
    assert.equal(run.status, 2, run.stdout + run.stderr);
    assert.match(run.stderr, message);
  }
  console.log('PASS portable and installer reject unsupported matrix entries');

  // 可执行 fixture：在临时 repo 上跑真实 stageApp 与 verifyPortable，覆盖 sidecar/version 配对。
  const stagedFixture = join(temp, 'stage-fixture');
  const fixtureShell = join(stagedFixture, 'shell');
  const fixtureWeb = join(stagedFixture, 'web');
  const fixtureStatus = join(stagedFixture, 'dist', 'status');
  mkdirSync(join(fixtureShell, 'dist-electron', 'main'), { recursive: true });
  mkdirSync(join(fixtureWeb, 'dist'), { recursive: true });
  mkdirSync(join(stagedFixture, 'scripts'), { recursive: true });
  mkdirSync(fixtureStatus, { recursive: true });
  writePackage(stagedFixture, { name: 'fixture-hub', version: '1.0.0', main: 'dist/main.js' });
  writeFileSync(join(stagedFixture, 'dist', 'main.js'), 'console.log("fixture");\n');
  writeFileSync(join(stagedFixture, 'scripts', 'build-web.mjs'), '// no-op fixture web build\n');
  writePackage(fixtureShell, { name: 'fixture-shell', version: '1.0.0', main: 'dist-electron/main/index.js' });
  writeFileSync(join(fixtureShell, 'dist-electron', 'main', 'index.js'), 'console.log("shell");\n');
  writeFileSync(join(fixtureWeb, 'app.html'), '<html></html>\n');
  writeFileSync(join(fixtureWeb, 'dist', 'app.js'), 'console.log("web");\n');
  const fixtureVersion = join(fixtureStatus, 'version.txt');
  const stageOpts = {
    platform: 'linux', arch: 'x64', out: join(temp, 'stage-out'), requireStatus: true,
    shellRoot: fixtureShell, repoRoot: stagedFixture,
  };
  writeFileSync(join(fixtureStatus, 'quorum-status-linux-x64'), 'sidecar');
  writeFileSync(fixtureVersion, 'quorum-status 1.0.0\nlinux/x64\n');
  const okStaged = stageApp(stageOpts);
  assert.equal(okStaged.statusStaged, true);
  assert.equal(okStaged.versionStaged, true);
  assert.ok(existsSync(join(okStaged.stage, 'bin', 'version.txt')));

  // 缺 version.txt：非严格通道允许降级但 versionStaged=false；严格通道必须抛错。
  rmSync(fixtureVersion);
  assert.throws(() => stageApp(stageOpts), /version\.txt/);
  const degraded = stageApp({ ...stageOpts, requireStatus: false });
  assert.equal(degraded.statusStaged, true);
  assert.equal(degraded.versionStaged, false);
  assert.equal(existsSync(join(degraded.stage, 'bin', 'version.txt')), false);

  // 空首行与过期版本都不能算 versionStaged。
  for (const stale of ['\nlinux/x64\n', 'quorum-status 0.9.0\nlinux/x64\n']) {
    writeFileSync(fixtureVersion, stale);
    assert.throws(() => stageApp(stageOpts), /version\.txt/);
    const nonStrict = stageApp({ ...stageOpts, requireStatus: false });
    assert.equal(nonStrict.statusStaged, true);
    assert.equal(nonStrict.versionStaged, false);
  }
  // Windows 分支：quorum-status.exe + 无扩展名兼容副本 + versionStaged。
  writeFileSync(join(fixtureStatus, 'quorum-status-windows-x64.exe'), 'sidecar');
  writeFileSync(fixtureVersion, 'quorum-status 1.0.0\nlinux/x64\n');
  const okWindows = stageApp({ ...stageOpts, platform: 'win32' });
  assert.equal(okWindows.statusStaged, true);
  assert.equal(okWindows.versionStaged, true);
  assert.ok(existsSync(join(okWindows.stage, 'bin', 'quorum-status.exe')));
  assert.ok(existsSync(join(okWindows.stage, 'bin', 'quorum-status')));
  assert.ok(existsSync(join(okWindows.stage, 'bin', 'version.txt')));
  rmSync(fixtureVersion);
  assert.throws(() => stageApp({ ...stageOpts, platform: 'win32' }), /version\.txt/);
  writeFileSync(fixtureVersion, 'quorum-status 1.0.0\nlinux/x64\n');
  console.log('PASS stageApp fixture gates Linux/Windows sidecar, compat copy and version.txt');

  // macOS .app 不走 stageApp，但共用 stageStatusVersion：空/旧首行必须拒绝，trim 后匹配才暂存。
  const appBin = join(temp, 'app-bin');
  mkdirSync(appBin, { recursive: true });
  const appVersion = join(temp, 'app-version.txt');
  for (const stale of ['', '   \n', 'quorum-status 0.9.0\nlinux/x64\n']) {
    writeFileSync(appVersion, stale);
    assert.throws(() => stageStatusVersion(appVersion, appBin, { requireStatus: true, expectedVersion: '1.0.0' }), /version\.txt/);
    assert.equal(stageStatusVersion(appVersion, appBin, { requireStatus: false, expectedVersion: '1.0.0' }), false);
  }
  writeFileSync(appVersion, '  quorum-status 1.0.0  \r\nlinux/x64\n');
  assert.equal(stageStatusVersion(appVersion, appBin, { requireStatus: true, expectedVersion: '1.0.0' }), true);
  assert.ok(existsSync(join(appBin, 'version.txt')));
  console.log('PASS stageStatusVersion rejects empty/whitespace/stale first line and accepts trimmed current version');

  const { verifyPortable } = require('./package-portable.cjs');
  const portableApp = join(temp, 'portable-app');
  const portableBin = join(portableApp, 'resources', 'app.asar.unpacked', 'bin');
  mkdirSync(join(portableApp, 'resources', 'hub'), { recursive: true });
  mkdirSync(portableBin, { recursive: true });
  writeFileSync(join(portableApp, 'Quorum'), 'exe');
  writeFileSync(join(portableApp, 'resources', 'app.asar'), 'asar');
  writeFileSync(join(portableApp, 'resources', 'hub', 'main.js'), 'hub');
  writeFileSync(join(portableBin, 'quorum-status'), 'sidecar');
  assert.throws(() => verifyPortable(portableApp, true, 'linux'), /version\.txt/);
  writeFileSync(join(portableBin, 'version.txt'), '');
  assert.throws(() => verifyPortable(portableApp, true, 'linux'), /version\.txt/);
  writeFileSync(join(portableBin, 'version.txt'), '   \n');
  assert.throws(() => verifyPortable(portableApp, true, 'linux', '1.0.0'), /version\.txt/);
  writeFileSync(join(portableBin, 'version.txt'), 'quorum-status 0.9.0\n');
  assert.throws(() => verifyPortable(portableApp, true, 'linux', '1.0.0'), /version\.txt/);
  writeFileSync(join(portableBin, 'version.txt'), '  quorum-status 1.0.0  \r\n');
  assert.doesNotThrow(() => verifyPortable(portableApp, true, 'linux', '1.0.0'));
  const portableWin = join(temp, 'portable-win32');
  const winBin = join(portableWin, 'resources', 'app.asar.unpacked', 'bin');
  mkdirSync(join(portableWin, 'resources', 'hub'), { recursive: true });
  mkdirSync(winBin, { recursive: true });
  writeFileSync(join(portableWin, 'Quorum.exe'), 'exe');
  writeFileSync(join(portableWin, 'resources', 'app.asar'), 'asar');
  writeFileSync(join(portableWin, 'resources', 'hub', 'main.js'), 'hub');
  writeFileSync(join(winBin, 'quorum-status.exe'), 'sidecar');
  assert.throws(() => verifyPortable(portableWin, true, 'win32'), /version\.txt/);
  writeFileSync(join(winBin, 'version.txt'), 'quorum-status 1.0.0\n');
  assert.doesNotThrow(() => verifyPortable(portableWin, true, 'win32', '1.0.0'));
  assert.throws(() => verifyPortable(portableApp, true, 'win32'), /Quorum\.exe/);
  assert.throws(() => verifyPortable(portableWin, true, 'linux'), /Quorum/);
  console.log('PASS portable verifier enforces Linux/Windows names and status version.txt');

  const portableSource = readFileSync(join(__dirname, 'package-portable.cjs'), 'utf8');
  assert.match(portableSource, /result\.length === 0/);
  assert.match(portableSource, /verifyPortable\(appPath, statusStaged, platform, rootPkg\.version\)/);
  assert.match(portableSource, /rmSync\(out, \{ recursive: true, force: true \}\)/);
  assert.match(portableSource, /QUORUM_REQUIRE_STATUS === '1'/);
  assert.match(portableSource, /requireStatus[\s\S]*?statusStaged[\s\S]*?versionStaged[\s\S]*?release packaging requires the status sidecar and version\.txt/);
  assert.match(portableSource, /app\.asar\.unpacked', 'bin', 'version\.txt'/);
  const installerSource = readFileSync(join(__dirname, 'package-installer.cjs'), 'utf8');
  assert.match(installerSource, /libasound2t64 \| libasound2/);
  assert.match(installerSource, /executableName: LINUX_EXECUTABLE/);
  assert.match(installerSource, /Exec=\/opt\/' \+ PRODUCT_NAME \+ '\/' \+ LINUX_EXECUTABLE/);
  assert.match(installerSource, /electron-builder 没有产出任何安装包/);
  assert.match(installerSource, /win-unpacked 缺少或为空/);
  const appSource = readFileSync(join(__dirname, 'package-app.cjs'), 'utf8');
  assert.match(appSource, /buildVersion,/);
  assert.match(appSource, /QUORUM_REQUIRE_STATUS === '1'/);
  assert.match(appSource, /readFileSync\(join\(repoRoot, 'package\.json'\)/);
  assert.match(appSource, /stageStatusVersion\(versionFile, binDir, \{ requireStatus, expectedVersion: rootPkg\.version \}\)/);
  assert.match(appSource, /bin', 'version\.txt'/);
  assert.doesNotMatch(appSource, /buildVersion: pkg\.version/);
  const stageSource = readFileSync(join(__dirname, 'stage-app.cjs'), 'utf8');
  assert.match(stageSource, /requireStatus/);
  assert.match(stageSource, /versionStaged/);
  assert.match(stageSource, /const rootPkg = pkgJson\(repoDir\);/);
  assert.match(stageSource, /stageStatusVersion\(versionFile, binDir, \{ requireStatus, expectedVersion: expectedStatusVersion \}\)/);
  assert.match(stageSource, /module\.exports = \{[^}]*stageStatusVersion/);
  assert.match(stageSource, /web 构建产物缺少/);
  console.log('PASS packaging scripts retain artifact and metadata regressions guards');
  console.log('packaging-test: all passed');
} finally {
  rmSync(temp, { recursive: true, force: true });
}
