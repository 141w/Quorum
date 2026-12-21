import {build} from 'esbuild';
import {existsSync, mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const outdir = join(root, 'web', 'dist');
mkdirSync(outdir, {recursive: true});

// 生产压缩：默认开启，QUORUM_WEB_DEBUG=1 可关掉方便排查。
const minify = process.env.QUORUM_WEB_DEBUG !== '1';

await build({
  entryPoints: [join(root, 'web', 'app', 'main.jsx')],
  outdir,
  entryNames: 'app',
  assetNames: 'assets/[name]-[hash]',
  bundle: true,
  format: 'iife',
  target: ['chrome120'],
  jsx: 'automatic',
  minify,
  legalComments: 'none',
  loader: {
    '.png': 'file',
    '.svg': 'file',
    '.woff': 'file',
    '.woff2': 'file',
    '.ttf': 'file',
    '.css': 'css',
    '.txt': 'text',
  },
  logLevel: 'info',
});

/**
 * 基于产物内容生成短 hash 写回 app.html。
 * 手工维护 ?v= 一定会漏更（这次就漏了 4 个提交，用户看到的是旧缓存），
 * 用内容 hash 既不会漏，也不会因为「没改内容」而无谓失效缓存。
 */
const assets = ['app.js', 'omb-data.js'];
const cssPath = join(outdir, 'app.css');
if (existsSync(cssPath)) assets.push('app.css');
const hash = createHash('sha256');
for (const name of assets) {
  const path = name === 'omb-data.js' ? join(root, 'web', name) : join(outdir, name);
  hash.update(readFileSync(path));
}
const stamp = hash.digest('hex').slice(0, 8);

const htmlPath = join(root, 'web', 'app.html');
let html = readFileSync(htmlPath, 'utf8');
if (existsSync(cssPath) && !html.includes('./dist/app.css')) {
  throw new Error('[build:web] 生成了 app.css，但 app.html 未引用');
}
const before = html;
// 覆盖 app.css、app.js 与 omb-data.js 的版本戳。
  html = html.replace(/(\.\/dist\/app\.(?:css|js))\?v=[^"']*/g, '$1?v=' + stamp);
  html = html.replace(/(\.\/omb-data\.js)\?v=[^"']*/g, '$1?v=' + stamp);
if (html !== before) {
  writeFileSync(htmlPath, html);
  console.log('[build:web] 版本戳更新为 ' + stamp);
} else {
  console.log('[build:web] 版本戳已是 ' + stamp);
}
console.log('[build:web] minify=' + minify);
