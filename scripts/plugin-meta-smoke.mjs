#!/usr/bin/env node
/**
 * plugin-meta-smoke：shell/main 插件元数据合并冒烟。
 * 覆盖：信任锁校验、ui 字段、PNG 图标转 data URL、native.desktop 索引、native.web 域名。
 */
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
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
check('native.web origin 放行', meta.pluginWebOrigins(plugins).has('https://app.example.com'));
  const webOrigins = meta.pluginWebOrigins([
    { web: { url: 'https://example.com:8443/chat' } },
    { web: { url: 'https://user:pass@example.com/chat' } },
    { web: { url: 'http://example.com/chat' } },
  ]);
  check('native.web 保留非默认端口并拒绝凭据/明文', webOrigins.has('https://example.com:8443') && !webOrigins.has('https://example.com') && webOrigins.size === 1);
}

// 锁文件是可信任根：组/其它用户可读时必须拒载。
chmodSync(join(home, 'plugins-lock.json'), 0o644);
check('0644 锁文件拒载', meta.loadTrustedPlugins(home).length === 0);
chmodSync(join(home, 'plugins-lock.json'), 0o600);
check('0600 锁文件恢复加载', meta.loadTrustedPlugins(home).length === 1);

// 篡改 manifest 后必须不可信
writeFileSync(join(dir, 'plugin.json'), JSON.stringify({ ...manifest, version: '9.9.9' }, null, 2) + '\n');
const tampered = meta.loadTrustedPlugins(home);
check('篡改后拒载', tampered.length === 0, tampered);

// 未验证索引不得用于撤回；只有 verified=true 才生效。
{
  const revHome = mkdtempSync(join(tmpdir(), 'quorum-meta-revoke-'))
  try {
    const revDir = join(revHome, 'plugins', 'revoke-demo')
    mkdirSync(revDir, { recursive: true })
    const revManifest = { schemaVersion: 1, id: 'revoke-demo', runtime: 'revoke-demo', version: '0.1.0', capabilities: [] }
    const revManifestPath = join(revDir, 'plugin.json')
    writeFileSync(revManifestPath, JSON.stringify(revManifest))
    writeFileSync(join(revHome, 'plugins-lock.json'), JSON.stringify({ version: 1, plugins: [{
      id: 'revoke-demo', version: '0.1.0', manifestSha256: sha(revManifestPath), entrySha256: '', permissions: {}, webUrl: '', order: 0,
    }] }), { mode: 0o600 })
    chmodSync(join(revHome, 'plugins-lock.json'), 0o600)
    writeFileSync(join(revHome, 'plugins-index.json'), JSON.stringify({ verified: false, index: { revoked: [{ id: 'revoke-demo' }] } }))
    check('未验证索引不撤回插件', meta.loadTrustedPlugins(revHome).length === 1)
    writeFileSync(join(revHome, 'plugins-index.json'), JSON.stringify({ verified: true, index: { revoked: [{ id: 'revoke-demo' }] } }))
    check('verified 索引撤回插件', meta.loadTrustedPlugins(revHome).length === 0)
  } finally {
    rmSync(revHome, { recursive: true, force: true })
  }
}

// entry/icon 必须拒绝绝对路径、.. 与 symlink 逃逸。
{
  const pathHome = mkdtempSync(join(tmpdir(), 'quorum-meta-path-'))
  try {
    const pathDir = join(pathHome, 'plugins', 'path-demo')
    mkdirSync(pathDir, { recursive: true })
    const outsideIcon = join(pathHome, 'outside.png')
    const outsideEntry = join(pathHome, 'outside.txt')
    writeFileSync(outsideIcon, png)
    writeFileSync(outsideEntry, 'outside')
    writeFileSync(join(pathDir, 'icon.png'), png)
    writeFileSync(join(pathDir, 'entry.txt'), 'inside')
    symlinkSync(outsideIcon, join(pathDir, 'icon-escape.png'))
    symlinkSync(outsideEntry, join(pathDir, 'entry-escape.txt'))
    check('icon 安全相对路径可读', typeof meta.readIconDataUrl(pathDir, './icon.png') === 'string')
    check('icon 绝对路径被拒', meta.readIconDataUrl(pathDir, outsideIcon) === null)
    check('icon .. 路径被拒', meta.readIconDataUrl(pathDir, '../outside.png') === null)
    check('icon symlink 逃逸被拒', meta.readIconDataUrl(pathDir, 'icon-escape.png') === null)

    const pathManifest = {
      schemaVersion: 1, id: 'path-demo', runtime: 'path-demo', version: '0.1.0', capabilities: [],
      entry: { runtime: 'node', command: 'entry.txt' }, ui: { icon: 'icon.png' },
    }
    const manifestPath = join(pathDir, 'plugin.json')
    const lockPath = join(pathHome, 'plugins-lock.json')
    const loadEntry = (command, entryHash) => {
      pathManifest.entry.command = command
      writeFileSync(manifestPath, JSON.stringify(pathManifest))
      writeFileSync(lockPath, JSON.stringify({ version: 1, plugins: [{
        id: 'path-demo', version: '0.1.0', manifestSha256: sha(manifestPath), entrySha256: entryHash, permissions: {}, webUrl: '', order: 0,
      }] }), { mode: 0o600 })
      chmodSync(lockPath, 0o600)
      return meta.loadTrustedPlugins(pathHome)
    }
    check('entry 安全相对路径可加载', loadEntry('entry.txt', sha(join(pathDir, 'entry.txt'))).length === 1)
    check('entry 绝对路径被拒', loadEntry(outsideEntry, sha(outsideEntry)).length === 0)
    check('entry .. 路径被拒', loadEntry('../outside.txt', sha(outsideEntry)).length === 0)
    check('entry symlink 逃逸被拒', loadEntry('entry-escape.txt', sha(outsideEntry)).length === 0)

    pathManifest.entry = { runtime: 'node', targets: { ['other-' + process.platform]: 'entry.txt' } }
    writeFileSync(manifestPath, JSON.stringify(pathManifest))
    writeFileSync(lockPath, JSON.stringify({ version: 1, plugins: [{
      id: 'path-demo', version: '0.1.0', manifestSha256: sha(manifestPath), entrySha256: sha(join(pathDir, 'entry.txt')), permissions: {}, webUrl: '', order: 0,
    }] }), { mode: 0o600 })
    chmodSync(lockPath, 0o600)
    check('entry 缺少当前平台目标被拒', meta.loadTrustedPlugins(pathHome).length === 0)
  } finally {
    rmSync(pathHome, { recursive: true, force: true })
  }
}

rmSync(home, { recursive: true, force: true });
if (failures > 0) { console.log('plugin-meta-smoke: ' + failures + ' 项失败'); process.exit(1); }
console.log('plugin-meta-smoke: 全部通过');
