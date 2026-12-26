#!/usr/bin/env node
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');

const { numericBuildVersion, assertPackageTarget } = require('./stage-app.cjs');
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

  const portableSource = readFileSync(join(__dirname, 'package-portable.cjs'), 'utf8');
  assert.match(portableSource, /result\.length === 0/);
  assert.match(portableSource, /verifyPortable\(appPath, statusStaged\)/);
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
  assert.match(appSource, /bin', 'version\.txt'/);
  assert.doesNotMatch(appSource, /buildVersion: pkg\.version/);
  const stageSource = readFileSync(join(__dirname, 'stage-app.cjs'), 'utf8');
  assert.match(stageSource, /requireStatus/);
  assert.match(stageSource, /versionStaged/);
  assert.match(stageSource, /requireStatus && !versionStaged/);
  assert.match(stageSource, /web 构建产物缺少/);
  console.log('PASS packaging scripts retain artifact and metadata regressions guards');
  console.log('packaging-test: all passed');
} finally {
  rmSync(temp, { recursive: true, force: true });
}
