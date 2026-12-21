import {build} from 'esbuild';
import {existsSync, mkdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const outdir = join(root, 'web', 'dist');
// esbuild 不会清理输出目录；打包整体复制 web/dist，残留的旧产物会跟着进安装包。
rmSync(outdir, {recursive: true, force: true});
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
const cssPath = join(outdir, 'app.css');
// app.js/app.css 来自构建产物，omb-* 是页面直接加载的运行时脚本；全部参与 hash。
const assets = ['app.js', 'omb-data.js', 'omb-brand.js', 'omb-markdown.js'];
if (existsSync(cssPath)) assets.push('app.css');
const hash = createHash('sha256');
for (const name of assets) {
  const path = name.startsWith('omb-') ? join(root, 'web', name) : join(outdir, name);
  hash.update(name);
  hash.update(readFileSync(path));
}
const stamp = hash.digest('hex').slice(0, 8);

const htmlPath = join(root, 'web', 'app.html');
let html = readFileSync(htmlPath, 'utf8');
const before = html;

// 覆盖所有预期引用：无 ?v= 的脚本也要写入版本戳；缺引用直接失败，避免构建成功但页面加载旧缓存。
const refs = ['./dist/app.js', './omb-data.js', './omb-brand.js', './omb-markdown.js'];
if (existsSync(cssPath)) refs.unshift('./dist/app.css');
for (const ref of refs) {
  const escaped = ref.split('.').join('\\.');
  const pattern = new RegExp('(' + escaped + ')(?:\\?v=[a-f0-9]+)?', 'g');
  if (!pattern.test(html)) throw new Error('[build:web] app.html 缺少预期引用: ' + ref);
  html = html.replace(new RegExp('(' + escaped + ')(?:\\?v=[a-f0-9]+)?', 'g'), '$1?v=' + stamp);
}
if (html !== before) {
  writeFileSync(htmlPath, html);
  console.log('[build:web] 版本戳更新为 ' + stamp);
} else {
  console.log('[build:web] 版本戳已是 ' + stamp);
}
console.log('[build:web] minify=' + minify);
