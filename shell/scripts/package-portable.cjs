/**
 * 生成 Windows / Linux 便携目录（不产安装包、不签名）。
 * 与 macOS package-app.cjs 共用 web/hub stage 逻辑，但：
 * - platform/arch 可指定；
 * - status 二进制可缺省（缺少时状态服务降级，Hub 与 UI 仍可用）；
 * - 输出到 shell/dist-portable/<platform>-<arch>/。
 */
const { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } = require('node:fs');
const { join, resolve } = require('node:path');
const { spawnSync } = require('node:child_process');

const shellRoot = resolve(__dirname, '..');
const repoRoot = resolve(shellRoot, '..');
process.env.electron_config_cache = process.env.electron_config_cache || join(repoRoot, '.electron-cache');
const { packager } = require('@electron/packager');
const pkg = JSON.parse(readFileSync(join(shellRoot, 'package.json'), 'utf8'));
const PRODUCT_NAME = 'Quorum';

const argv = process.argv.slice(2);
const arg = (n, d) => { const i = argv.indexOf('--' + n); return i >= 0 ? String(argv[i + 1] ?? d) : d; };
const platform = arg('platform', process.platform === 'darwin' ? 'linux' : process.platform);
const arch = arg('arch', 'x64');
if (!['win32', 'linux'].includes(platform)) {
  console.error('便携目录只支持 --platform win32|linux');
  process.exit(2);
}

const electronVersion = pkg.devDependencies?.electron;
if (!electronVersion) {
  console.error('shell/package.json 缺少 electron 版本');
  process.exit(1);
}
const electronVersionPin = String(electronVersion).replace(/^[\^~]/, '');
const outRoot = join(shellRoot, 'dist-portable');
const out = join(outRoot, platform + '-' + arch);
const stage = join(out, 'stage');

rmSync(out, { recursive: true, force: true });
mkdirSync(join(stage, 'node_modules'), { recursive: true });

// 1) Electron 主进程构建产物
if (!existsSync(join(shellRoot, 'dist-electron', 'main', 'index.js'))) {
  console.error('缺少 shell/dist-electron/main/index.js，先跑 npm --prefix shell run build');
  process.exit(1);
}
cpSync(join(shellRoot, 'dist-electron'), join(stage, 'dist-electron'), { recursive: true });

// 2) React/Astryx 前端
const webBuild = spawnSync(process.execPath, [join(repoRoot, 'scripts', 'build-web.mjs')], { cwd: repoRoot, stdio: 'inherit' });
if (webBuild.status !== 0) { console.error('web 前端构建失败'); process.exit(1); }
const webStage = join(stage, 'web');
mkdirSync(webStage, { recursive: true });
for (const name of ['app.html', 'dist', 'omb-data.js', 'omb-brand.js', 'omb-markdown.js', 'assets', 'vendor']) {
  const from = join(repoRoot, 'web', name);
  if (existsSync(from)) cpSync(from, join(webStage, name), { recursive: true });
}
for (const legacy of ['omb.html', 'omb.js', 'omb.css', 'app']) {
  rmSync(join(webStage, legacy), { recursive: true, force: true });
}

// 3) Hub 运行时（纯 JS + node_modules 依赖，含 node-pty 预编译）
const hubResourceDir = join(out, 'hub');
const hubInfo = require('./hub-bundle.cjs')(repoRoot, hubResourceDir);
console.log('HUB staged: ' + hubInfo.jsCount + ' js · ' + hubInfo.depCount + ' deps · pi=' + hubInfo.piStaged + ' guard=' + hubInfo.guardStaged);

// 4) 状态服务：有对应平台二进制就带上，没有就明确降级
const binDir = join(stage, 'bin');
mkdirSync(binDir, { recursive: true });
const statusName = platform === 'win32'
  ? 'quorum-status-windows-' + arch + '.exe'
  : 'quorum-status-linux-' + arch;
const statusBin = join(repoRoot, 'dist', 'status', statusName);
let statusStaged = false;
if (existsSync(statusBin)) {
  cpSync(statusBin, join(binDir, platform === 'win32' ? 'quorum-status.exe' : 'quorum-status'));
  statusStaged = true;
  const versionFile = join(repoRoot, 'dist', 'status', 'version.txt');
  if (existsSync(versionFile)) cpSync(versionFile, join(binDir, 'version.txt'));
} else {
  console.warn('STATUS 跳过：缺少 ' + statusBin + '（便携目录仍可用，状态服务降级）');
}

const minimal = { name: pkg.name, productName: PRODUCT_NAME, version: pkg.version, description: pkg.description || 'Quorum', author: pkg.author || 'Quorum', main: pkg.main, private: true };
writeFileSync(join(stage, 'package.json'), JSON.stringify(minimal, null, 2) + '\n');

(async () => {
  const result = await packager({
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
    buildVersion: pkg.version,
  });
  const appPath = result[0];
  console.log(JSON.stringify({
    ok: true,
    platform,
    arch,
    appPath,
    statusStaged,
    hub: { js: hubInfo.jsCount, deps: hubInfo.depCount },
  }, null, 2));
})().catch((err) => {
  console.error('PORTABLE FAILED: ' + String(err instanceof Error ? err.message : err));
  process.exit(1);
});
