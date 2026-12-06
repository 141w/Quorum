#!/usr/bin/env node
/**
 * plugin-meta-smoke：shell/main 插件元数据合并冒烟。
 * 覆盖：信任锁校验、ui 字段、PNG 图标转 data URL、native.desktop 索引、native.web 域名。
 */
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const meta = require(join(root, 'shell', 'dist-electron', 'main', 'plugin-meta.js'));

let failures = 0;
function check(name, cond, extra) {
  if (cond) console.log('  ok  ' + name);
  else { failures++; console.log('  FAIL ' + name + (extra !== undefined ? ' → ' + JSON.stringify(extra) : '')); }
}
const sha = (p) => createHash('sha256').update(readFileSync(p)).digest('hex');

if (!existsSync(join(root, 'shell', 'dist-electron', 'main', 'plugin-meta.js'))) {
  console.log('[plugin-meta-smoke] 缺少 shell 构建产物，跳过');
  process.exit(0);
}

const home = mkdtempSync(join(tmpdir(), 'quorum-meta-'));
const dir = join(home, 'plugins', 'demo-meta');
mkdirSync(dir, { recursive: true });
// 1x1 PNG
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Zl1sAAAAASUVORK5CYII=', 'base64');
writeFileSync(join(dir, 'icon.png'), png);
const manifest = {
  schemaVersion: 1, id: 'demo-meta', runtime: 'demo-meta', displayName: 'Demo Meta',
  version: '0.1.0', capabilities: ['native', 'ui'],
  ui: { aliases: ['demo'], color: '#123456', mark: 'D', icon: './icon.png', defaultTerminal: 'warp' },
  native: {
    desktop: { appName: 'Demo App', processName: 'Demo App', bundleId: 'com.example.demo' },
    web: { url: 'https://app.example.com/chat' },
  },
};
writeFileSync(join(dir, 'plugin.json'), JSON.stringify(manifest, null, 2) + '\n');
const lock = {
  version: 1,
  plugins: [{
    id: 'demo-meta', version: '0.1.0',
    manifestSha256: sha(join(dir, 'plugin.json')),
    entrySha256: '',
    permissions: {},
    webUrl: 'https://app.example.com/chat',
    order: 0,
  }],
};
writeFileSync(join(home, 'plugins-lock.json'), JSON.stringify(lock, null, 2) + '\n', { mode: 0o600 });
chmodSync(join(home, 'plugins-lock.json'), 0o600);

const plugins = meta.loadTrustedPlugins(home);
check('信任插件被加载', plugins.length === 1 && plugins[0].id === 'demo-meta', plugins);
if (plugins.length === 1) {
  check('ui 字段合并', plugins[0].ui.displayName === 'Demo Meta' && plugins[0].ui.color === '#123456' && plugins[0].ui.mark === 'D');
  check('PNG 图标转 data URL', typeof plugins[0].ui.iconDataUrl === 'string' && plugins[0].ui.iconDataUrl.startsWith('data:image/png;base64,'));
  check('native.desktop 索引到 runtime', meta.pluginDesktopApps(plugins)['demo-meta']?.bundleId === 'com.example.demo');
  check('native.web 域名放行', meta.pluginWebHosts(plugins).has('app.example.com'));
}

// 篡改 manifest 后必须不可信
writeFileSync(join(dir, 'plugin.json'), JSON.stringify({ ...manifest, version: '9.9.9' }, null, 2) + '\n');
const tampered = meta.loadTrustedPlugins(home);
check('篡改后拒载', tampered.length === 0, tampered);

rmSync(home, { recursive: true, force: true });
if (failures > 0) { console.log('plugin-meta-smoke: ' + failures + ' 项失败'); process.exit(1); }
console.log('plugin-meta-smoke: 全部通过');
