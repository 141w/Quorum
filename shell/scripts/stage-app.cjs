/**
 * 共享打包暂存：把 Electron 主进程、React UI、Hub 运行时和可选状态二进制
 * 组装到一个可以直接交给 @electron/packager 或 electron-builder 的目录。
 */
const { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } = require('node:fs');
const { join, resolve } = require('node:path');
const { spawnSync } = require('node:child_process');

const shellRoot = resolve(__dirname, '..');
const repoRoot = resolve(shellRoot, '..');
const PRODUCT_NAME = 'Quorum';
const WEB_WHITELIST = ['app.html', 'dist', 'omb-data.js', 'omb-brand.js', 'omb-markdown.js', 'assets', 'vendor'];
const SUPPORTED_PLATFORMS = new Set(['darwin', 'linux', 'win32']);
const SUPPORTED_ARCHES = new Set(['x64', 'arm64']);

function pkgJson(root = shellRoot) {
  return JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
}

function numericBuildVersion(version) {
  const match = String(version).match(/^(\d+)(?:\.(\d+))?(?:\.(\d+))?/);
  if (!match) throw new Error('无法从版本号生成数字 buildVersion: ' + version);
  return [match[1], match[2] || '0', match[3] || '0'].join('.');
}

function assertPackageTarget(platform, arch) {
  if (!SUPPORTED_PLATFORMS.has(platform) || !SUPPORTED_ARCHES.has(arch)) {
    throw new Error('不支持的打包目标: ' + platform + '-' + arch);
  }
}

/** 校验 version.txt 首行（trim 后为当前版本）并暂存；严格通道缺/空/过期即抛错。 */
function stageStatusVersion(versionFile, binDir, { requireStatus = false, expectedVersion } = {}) {
  const expectedLine = 'quorum-status ' + expectedVersion;
  const firstLine = existsSync(versionFile)
    ? (readFileSync(versionFile, 'utf8').split(/\r?\n/)[0]?.trim() || '')
    : '';
  if (requireStatus && firstLine !== expectedLine) {
    throw new Error('缺少或过期的 status version.txt（期望首行 ' + expectedLine + '）：' + versionFile + '，先跑 npm run build:status');
  }
  if (firstLine !== expectedLine) return false;
  cpSync(versionFile, join(binDir, 'version.txt'));
  return true;
}

/** shellRoot/repoRoot 可注入以便测试用最小 fixture 执行 staging，不改真实仓库。 */
function stageApp({ platform, arch, out, requireStatus = false, shellRoot: shellDir = shellRoot, repoRoot: repoDir = repoRoot }) {
  assertPackageTarget(platform, arch);
  const pkg = pkgJson(shellDir);
  const rootPkg = pkgJson(repoDir);
  const expectedStatusVersion = rootPkg.version;
  const stage = join(out, 'stage');
  rmSync(out, { recursive: true, force: true });
  try {
    mkdirSync(join(stage, 'node_modules'), { recursive: true });

    if (!existsSync(join(shellDir, 'dist-electron', 'main', 'index.js'))) {
      throw new Error('缺少 shell/dist-electron/main/index.js，先跑 npm --prefix shell run build');
    }
    cpSync(join(shellDir, 'dist-electron'), join(stage, 'dist-electron'), { recursive: true });

    const webBuild = spawnSync(process.execPath, [join(repoDir, 'scripts', 'build-web.mjs')], { cwd: repoDir, stdio: 'inherit' });
    if (webBuild.error) throw webBuild.error;
    if (webBuild.status !== 0) throw new Error('web 前端构建失败');
    const webStage = join(stage, 'web');
    mkdirSync(webStage, { recursive: true });
    for (const name of WEB_WHITELIST) {
      const from = join(repoDir, 'web', name);
      if (existsSync(from)) cpSync(from, join(webStage, name), { recursive: true });
    }
    for (const legacy of ['omb.html', 'omb.js', 'omb.css', 'app']) {
      rmSync(join(webStage, legacy), { recursive: true, force: true });
    }
    for (const required of ['app.html', join('dist', 'app.js')]) {
      if (!existsSync(join(webStage, required))) throw new Error('web 构建产物缺少 ' + required);
    }

    const hubResourceDir = join(out, 'hub');
    const hubInfo = require('./hub-bundle.cjs')(repoDir, hubResourceDir);
    if (!existsSync(join(hubResourceDir, 'main.js'))) throw new Error('Hub 构建产物缺少 main.js');

    const binDir = join(stage, 'bin');
    mkdirSync(binDir, { recursive: true });
    const statusName = platform === 'win32'
      ? 'quorum-status-windows-' + arch + '.exe'
      : platform === 'darwin'
        ? 'quorum-status-darwin-' + (arch === 'arm64' ? 'arm64' : 'amd64')
        : 'quorum-status-linux-' + arch;
    const statusBin = join(repoDir, 'dist', 'status', statusName);
    let statusStaged = false;
    let versionStaged = false;
    if (existsSync(statusBin)) {
      const stagedName = platform === 'win32' ? 'quorum-status.exe' : 'quorum-status';
      cpSync(statusBin, join(binDir, stagedName));
      // Windows 的壳按无扩展名路径探测，便携验收则优先认 .exe。
      if (platform === 'win32') cpSync(statusBin, join(binDir, 'quorum-status'));
      statusStaged = true;
      const versionFile = join(repoDir, 'dist', 'status', 'version.txt');
      // 空首行会让壳静默跳过版本校验，旧版本则只能在运行时告警；
      // versionStaged 必须在首行与当前包版本一致时才为真，发布通道缺/错即 fail closed。
      versionStaged = stageStatusVersion(versionFile, binDir, { requireStatus, expectedVersion: expectedStatusVersion });
    } else if (requireStatus) {
      throw new Error('缺少 ' + statusBin + '，先跑 npm run build:status');
    } else {
      console.warn('STATUS 跳过：缺少 ' + statusBin + '（安装包仍可用，状态服务降级）');
    }

    const minimal = {
      name: pkg.name,
      productName: PRODUCT_NAME,
      version: pkg.version,
      description: pkg.description || 'Quorum',
      author: { name: 'Quorum', email: 'maintainers@quorum.local' },
      homepage: pkg.homepage || 'https://github.com/141w/Quorum',
      license: pkg.license || 'MIT',
      main: pkg.main,
      private: true,
    };
    writeFileSync(join(stage, 'package.json'), JSON.stringify(minimal, null, 2) + '\n');
    if (!existsSync(join(stage, pkg.main))) throw new Error('暂存产物缺少主入口 ' + pkg.main);

    return { stage, hubResourceDir, hubInfo, statusStaged, versionStaged, pkg };
  } catch (err) {
    rmSync(out, { recursive: true, force: true });
    throw err;
  }
}

module.exports = { stageApp, shellRoot, repoRoot, PRODUCT_NAME, pkgJson, numericBuildVersion, assertPackageTarget, stageStatusVersion };
