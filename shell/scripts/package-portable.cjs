/**
 * 生成 Windows / Linux 便携目录（不产安装包、不签名）。
 * 暂存逻辑复用 stage-app.cjs。
 */
const { existsSync } = require('node:fs');
const { join, resolve } = require('node:path');

const { stageApp, shellRoot, repoRoot, PRODUCT_NAME, pkgJson } = require('./stage-app.cjs');
process.env.electron_config_cache = process.env.electron_config_cache || join(repoRoot, '.electron-cache');
const { packager } = require('@electron/packager');

const argv = process.argv.slice(2);
const arg = (n, d) => { const i = argv.indexOf('--' + n); return i >= 0 ? String(argv[i + 1] ?? d) : d; };
const platform = arg('platform', process.platform === 'darwin' ? 'linux' : process.platform);
const arch = arg('arch', 'x64');
if (!['win32', 'linux'].includes(platform)) {
  console.error('便携目录只支持 --platform win32|linux');
  process.exit(2);
}

const pkg = pkgJson();
const electronVersion = pkg.devDependencies?.electron;
if (!electronVersion) { console.error('shell/package.json 缺少 electron 版本'); process.exit(1); }
const electronVersionPin = String(electronVersion).replace(/^[\^~]/, '');
const out = join(shellRoot, 'dist-portable', platform + '-' + arch);

const { stage, hubResourceDir, hubInfo, statusStaged } = stageApp({ platform, arch, out });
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
  buildVersion: pkg.version,
}).then((result) => {
  console.log(JSON.stringify({ ok: true, platform, arch, appPath: result[0], statusStaged, hub: { js: hubInfo.jsCount, deps: hubInfo.depCount } }, null, 2));
}).catch((err) => {
  console.error('PORTABLE FAILED: ' + String(err instanceof Error ? err.message : err));
  process.exit(1);
});
