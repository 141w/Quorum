/**
 * 生成安装包：
 *   --targets linux  → AppImage（electron-builder）+ deb（dpkg-deb，从 linux-unpacked 打）
 *   --targets win32  → NSIS（electron-builder）
 * Linux/Windows 安装包在原生 runner 上构建；本地 macOS 无 NSIS/wine/AppImage 工具链。
 * 暂存复用 stage-app.cjs；Hub 作为 extraResources 打进安装目录。
 */
const { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } = require('node:fs');
const { execFileSync } = require('node:child_process');
const { join } = require('node:path');

const { stageApp, shellRoot, repoRoot, PRODUCT_NAME, pkgJson } = require('./stage-app.cjs');
process.env.ELECTRON_CACHE = process.env.ELECTRON_CACHE || join(repoRoot, '.electron-cache');
// 必须放在仓库外：仓库根 package.json 是 type=module，builder 下载的 icon-tool.js
// 若落在仓库内会被当成 ESM，报 require is not defined。
process.env.ELECTRON_BUILDER_CACHE = process.env.ELECTRON_BUILDER_CACHE || join(require('node:os').tmpdir(), 'quorum-electron-builder-cache');
const { build, Platform, Arch } = require('electron-builder');

const argv = process.argv.slice(2);
const arg = (n, d) => { const i = argv.indexOf('--' + n); return i >= 0 ? String(argv[i + 1] ?? d) : d; };
const target = arg('targets', 'linux');
const archName = arg('arch', 'x64');
if (!['linux', 'win32'].includes(target)) { console.error('安装包只支持 --targets linux|win32'); process.exit(2); }
if (archName !== 'x64') { console.error('当前只支持 --arch x64'); process.exit(2); }

const pkg = pkgJson();
const electronVersion = String(pkg.devDependencies?.electron || '').replace(/^[\^~]/, '');
if (!electronVersion) { console.error('shell/package.json 缺少 electron 版本'); process.exit(1); }

// 暂存目录必须在 electron-builder 的输出目录之外：builder 会先清理 output。
const out = join(shellRoot, 'dist-installer', target + '-' + archName);
const work = join(shellRoot, '.installer-work', target + '-' + archName);
const { stage, hubResourceDir, hubInfo, statusStaged } = stageApp({ platform: target, arch: archName, out: work });
console.log('HUB staged: ' + hubInfo.jsCount + ' js · ' + hubInfo.depCount + ' deps · pi=' + hubInfo.piStaged + ' guard=' + hubInfo.guardStaged);

const icon = join(shellRoot, 'assets', 'Quorum-icon-source.png');
const artifactName = PRODUCT_NAME + '-${version}-' + target + '-${arch}.${ext}';
const common = {
  appId: 'com.quorum.app',
  productName: PRODUCT_NAME,
  copyright: 'Copyright © 2026 Quorum',
  electronVersion,
  npmRebuild: false,
  directories: { output: out, buildResources: join(shellRoot, 'assets') },
  extraResources: existsSync(join(hubResourceDir, 'main.js')) ? [{ from: hubResourceDir, to: 'hub' }] : [],
  asar: true,
  asarUnpack: ['bin/**'],
  artifactName,
};

const config = target === 'linux'
  ? Object.assign({}, common, {
      linux: {
        // deb 由下方 buildDeb() 自己打：electron-builder 的 deb 文件清单会漏掉 extraResources。
        target: ['AppImage'],
        category: 'Utility',
        icon,
        maintainer: 'Quorum <maintainers@quorum.local>',
        synopsis: 'Multi-agent orchestration hub',
        description: 'Quorum multi-agent orchestration desktop app',
      },
    })
  : Object.assign({}, common, {
      win: { target: ['nsis'], icon },
      nsis: {
        oneClick: false,
        perMachine: false,
        allowToChangeInstallationDirectory: true,
        createDesktopShortcut: true,
        createStartMenuShortcut: true,
      },
    });

/** 从 electron-builder 的 linux-unpacked 目录手工打 deb，确保包含 resources/hub。 */
function buildDeb() {
  const unpacked = join(out, 'linux-unpacked');
  if (!existsSync(unpacked)) throw new Error('缺少 linux-unpacked，无法打 deb');
  const root = join(out, 'deb-root');
  rmSync(root, { recursive: true, force: true });
  const appDir = join(root, 'opt', PRODUCT_NAME);
  mkdirSync(appDir, { recursive: true });
  cpSync(unpacked, appDir, { recursive: true });
  const debian = join(root, 'DEBIAN');
  mkdirSync(debian, { recursive: true });
  const control = [
    'Package: ' + pkg.name,
    'Version: ' + pkg.version,
    'Architecture: amd64',
    'Maintainer: Quorum <maintainers@quorum.local>',
    'Section: utils',
    'Priority: optional',
    'Installed-Size: ' + Math.ceil(Number(execFileSync('du', ['-sk', appDir], { encoding: 'utf8' }).trim().split(/\s+/)[0])),
    'Depends: libgtk-3-0, libnss3, libasound2, libgbm1',
    'Description: Quorum multi-agent orchestration desktop app',
    ' Multi-agent orchestration hub with a desktop UI.',
    '',
  ].join('\n');
  writeFileSync(join(debian, 'control'), control, { mode: 0o644 });
  const apps = join(root, 'usr', 'share', 'applications');
  mkdirSync(apps, { recursive: true });
  writeFileSync(join(apps, 'quorum.desktop'), [
    '[Desktop Entry]',
    'Name=Quorum',
    'Comment=Multi-agent orchestration hub',
    'Exec=/opt/' + PRODUCT_NAME + '/' + PRODUCT_NAME + ' %U',
    'Terminal=false',
    'Type=Application',
    'Categories=Utility;',
    'Icon=quorum',
    '',
  ].join('\n'), { mode: 0o644 });
  const icons = join(root, 'usr', 'share', 'icons', 'hicolor', '512x512', 'apps');
  mkdirSync(icons, { recursive: true });
  cpSync(icon, join(icons, 'quorum.png'));
  const deb = join(out, PRODUCT_NAME + '-' + pkg.version + '-linux-amd64.deb');
  execFileSync('dpkg-deb', ['--build', '--root-owner-group', root, deb], { stdio: 'inherit' });
  rmSync(root, { recursive: true, force: true });
  return deb;
}

build({
  projectDir: stage,
  targets: target === 'linux'
    ? Platform.LINUX.createTarget(['AppImage'], Arch.x64)
    : Platform.WINDOWS.createTarget(['nsis'], Arch.x64),
  config,
  publish: 'never',
}).then((files) => {
  if (target === 'linux') files.push(buildDeb());
  writeFileSync(join(out, 'artifacts.json'), JSON.stringify({ target, arch: archName, statusStaged, hub: { js: hubInfo.jsCount, deps: hubInfo.depCount }, files }, null, 2));
  console.log(JSON.stringify({ ok: true, target, arch: archName, files, statusStaged }, null, 2));
}).catch((err) => {
  console.error('INSTALLER FAILED: ' + String(err instanceof Error ? err.stack || err.message : err));
  process.exit(1);
});
