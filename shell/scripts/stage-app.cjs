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

function pkgJson() {
  return JSON.parse(readFileSync(join(shellRoot, 'package.json'), 'utf8'));
}

function stageApp({ platform, arch, out }) {
  const pkg = pkgJson();
  const stage = join(out, 'stage');
  rmSync(out, { recursive: true, force: true });
  mkdirSync(join(stage, 'node_modules'), { recursive: true });

  if (!existsSync(join(shellRoot, 'dist-electron', 'main', 'index.js'))) {
    throw new Error('缺少 shell/dist-electron/main/index.js，先跑 npm --prefix shell run build');
  }
  cpSync(join(shellRoot, 'dist-electron'), join(stage, 'dist-electron'), { recursive: true });

  const webBuild = spawnSync(process.execPath, [join(repoRoot, 'scripts', 'build-web.mjs')], { cwd: repoRoot, stdio: 'inherit' });
  if (webBuild.status !== 0) throw new Error('web 前端构建失败');
  const webStage = join(stage, 'web');
  mkdirSync(webStage, { recursive: true });
  for (const name of WEB_WHITELIST) {
    const from = join(repoRoot, 'web', name);
    if (existsSync(from)) cpSync(from, join(webStage, name), { recursive: true });
  }
  for (const legacy of ['omb.html', 'omb.js', 'omb.css', 'app']) {
    rmSync(join(webStage, legacy), { recursive: true, force: true });
  }

  const hubResourceDir = join(out, 'hub');
  const hubInfo = require('./hub-bundle.cjs')(repoRoot, hubResourceDir);

  const binDir = join(stage, 'bin');
  mkdirSync(binDir, { recursive: true });
  const statusName = platform === 'win32'
    ? 'quorum-status-windows-' + arch + '.exe'
    : platform === 'darwin'
      ? 'quorum-status-darwin-' + (arch === 'arm64' ? 'arm64' : 'amd64')
      : 'quorum-status-linux-' + arch;
  const statusBin = join(repoRoot, 'dist', 'status', statusName);
  let statusStaged = false;
  if (existsSync(statusBin)) {
    cpSync(statusBin, join(binDir, platform === 'win32' ? 'quorum-status.exe' : 'quorum-status'));
    statusStaged = true;
    const versionFile = join(repoRoot, 'dist', 'status', 'version.txt');
    if (existsSync(versionFile)) cpSync(versionFile, join(binDir, 'version.txt'));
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

  return { stage, hubResourceDir, hubInfo, statusStaged, pkg };
}

module.exports = { stageApp, shellRoot, repoRoot, PRODUCT_NAME, pkgJson };
