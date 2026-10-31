/**
 * 生成未签名 macOS .app（electron-packager）。
 * - 只带运行时需要的 node_modules：node-pty / node-addon-api / @xterm（xterm 运行时实际用 web/vendor 副本，保留依赖仅用于版本一致性）；
 * - web/ 复制到 app 根，window.ts 在打包后会读 app.asar/web；
 * - node-pty 的 .node 从 asar 解包；
 * - 不做签名/公证：本机可用，分发需自行 codesign + notarize。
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
    arch: process.arch === 'arm64' ? 'arm64' : 'x64',
    out,
    overwrite: true,
    asar: { unpackDir: 'node_modules/node-pty' },
    prune: false,
    osxSign: false,
    appVersion: pkg.version,
    buildVersion: pkg.version,
  });
  console.log('PACKAGED ' + appPaths.join('\nPACKAGED '));
  for (const appPath of appPaths) {
    const bundle = join(appPath, 'Agent Hub.app');
    // 没有 Developer ID 时先做 ad-hoc 签名，保证本机/受控分发能启动；公证仍需证书。
    const sign = spawnSync('codesign', ['--force', '--deep', '--sign', '-', bundle], { encoding: 'utf8' });
    console.log('CODESIGN ' + bundle + ' ' + (sign.status === 0 ? 'ok (ad-hoc)' : 'failed: ' + (sign.stderr || sign.stdout)));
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
    const dmg = join(out, 'Agent-Hub-' + pkg.version + '-' + (process.arch === 'arm64' ? 'arm64' : 'x64') + '.dmg');
    const r = spawnSync('hdiutil', ['create', '-volname', 'Agent Hub', '-srcfolder', appPath, '-ov', '-format', 'UDZO', dmg], { encoding: 'utf8' });
    console.log(r.status === 0 ? 'DMG ' + dmg : 'DMG failed: ' + (r.stderr || r.stdout));
  }
}
main().catch((err) => {
  console.error(err);
  process.exit(1);
});
