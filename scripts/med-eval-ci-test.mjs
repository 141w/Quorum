#!/usr/bin/env node
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';

const root = process.cwd();
const temp = mkdtempSync(join(root, '.med-eval-ci-test-'));
const runNode = (script, args = [], cwd = root) => spawnSync(process.execPath, [script, ...args], {
  cwd,
  encoding: 'utf8',
});

try {
  testFixExtensions();
  testPortableDefault();
  testBuildWebHash();
  testReleaseWorkflow();
  testEnvIgnore();
  console.log('med-eval-ci-test: all passed');
} finally {
  rmSync(temp, { recursive: true, force: true });
}

function testFixExtensions() {
  const bots = join(temp, 'web', 'vendor', 'bots');
  const hud = join(temp, 'web', 'vendor', 'hud');
  mkdirSync(bots, { recursive: true });
  mkdirSync(hud, { recursive: true });
  for (const name of ['a.js', 'side.js', 'b.js', 'c.js', 'style.css', 'already.js', 'data.json']) {
    writeFileSync(join(bots, name), '');
  }
  for (const name of ['bot.v2.js', "it's-a-module.js"]) {
    writeFileSync(join(bots, name), '');
  }
  mkdirSync(join(bots, 'dir'), { recursive: true });
  writeFileSync(join(bots, 'dir', 'index.js'), '');
  writeFileSync(join(hud, 'index.js'), '');
  copyFileSync(join(root, 'fix-extensions.mjs'), join(temp, 'fix-extensions.mjs'));

  const source = [
    'import { a } from "./a";',
    'import "./side";',
    'export { b } from "./b?raw#x";',
    'const c = import("./c");',
    'import "./style.css";',
    'import "./missing";',
    'import "./dir/";',
    'import "./dir";',
    'import "./already.js?x";',
    'import "./data.json";',
    'import "./bot.v2";',
    'import "./it\'s-a-module";',
    '// 注释里的示例不应被改写：import x from "./a"',
    '/* 块注释 import "./side" */',
    'const doc = \'from "./a"\';',
    'const tpl = `import "./side"`;',
    'const sprite = new URL("./assets/clawd-sprites.json", import.meta.url);',
    'const notImport = obj.from("./a");',
    'const notImport2 = Array.from("./a");',
  ].join('\n');
  writeFileSync(join(bots, 'index.js'), source);

  const run = runNode(join(temp, 'fix-extensions.mjs'), [], temp);
  assert.equal(run.status, 0, run.stdout + run.stderr);
  assert.equal(readFileSync(join(bots, 'index.js'), 'utf8'), [
    'import { a } from "./a.js";',
    'import "./side.js";',
    'export { b } from "./b.js?raw#x";',
    'const c = import("./c.js");',
    'import "./style.css";',
    'import "./missing";',
    'import "./dir/";',
    'import "./dir/index.js";',
    'import "./already.js?x";',
    'import "./data.json";',
    'import "./bot.v2.js";',
    'import "./it\'s-a-module.js";',
    '// 注释里的示例不应被改写：import x from "./a"',
    '/* 块注释 import "./side" */',
    'const doc = \'from "./a"\';',
    'const tpl = `import "./side"`;',
    'const sprite = new URL("./assets/clawd-sprites.json", import.meta.url);',
    'const notImport = obj.from("./a");',
    'const notImport2 = Array.from("./a");',
  ].join('\n'));

  // 全新 checkout 里 vendor 目录可能不存在：跳过而不是 ENOENT。
  rmSync(join(temp, 'web', 'vendor'), { recursive: true, force: true });
  const bare = runNode(join(temp, 'fix-extensions.mjs'), [], temp);
  assert.equal(bare.status, 0, bare.stdout + bare.stderr);
  assert.match(bare.stderr, /跳过不存在的目录/);
  console.log('PASS fix-extensions handles all ESM forms without corrupting assets');
}

function testPortableDefault() {
  const shell = join(temp, 'shell');
  const asarDir = join(shell, 'node_modules', '@electron', 'asar');
  mkdirSync(asarDir, { recursive: true });
  writeFileSync(join(shell, 'package.json'), '{}');
  writeFileSync(join(asarDir, 'package.json'), JSON.stringify({ name: '@electron/asar', main: 'index.js' }));
  writeFileSync(join(asarDir, 'index.js'), [
    "exports.listPackage = () => ['/package.json', '/dist-electron/main/index.js', '/web/app.html', '/web/dist/app.js'];",
    "exports.extractFile = () => Buffer.from(JSON.stringify({ main: 'dist-electron/main/index.js' }));",
  ].join('\n'));

  const appDir = join(shell, 'dist-portable', 'win32-x64', 'Quorum-win32-x64');
  mkdirSync(join(appDir, 'resources', 'hub', 'node_modules', 'node-pty'), { recursive: true });
  mkdirSync(join(appDir, 'resources', 'app.asar.unpacked', 'bin'), { recursive: true });
  writeFileSync(join(appDir, 'Quorum.exe'), '');
  writeFileSync(join(appDir, 'resources', 'hub', 'main.js'), '');
  writeFileSync(join(appDir, 'resources', 'app.asar'), '');
  writeFileSync(join(appDir, 'resources', 'app.asar.unpacked', 'bin', 'quorum-status.exe'), '');
  mkdirSync(join(temp, 'scripts'), { recursive: true });
  copyFileSync(join(root, 'scripts', 'portable-check.mjs'), join(temp, 'scripts', 'portable-check.mjs'));

  const run = runNode(join(temp, 'scripts', 'portable-check.mjs'), ['--win32'], temp);
  assert.equal(run.status, 0, run.stdout + run.stderr);
  assert.match(run.stdout, /portable-check: 结构可用 — .*win32-x64/);
  assert.match(run.stdout, /Quorum-win32-x64/);
  console.log('PASS portable --win32 defaults to the Windows artifact directory');
}

function testBuildWebHash() {
  mkdirSync(join(temp, 'scripts'), { recursive: true });
  mkdirSync(join(temp, 'web', 'app'), { recursive: true });
  mkdirSync(join(temp, 'web', 'dist'), { recursive: true });
  copyFileSync(join(root, 'scripts', 'build-web.mjs'), join(temp, 'scripts', 'build-web.mjs'));
  // 真实入口会 import 样式，esbuild 因此单独产出 app.css；这里照搬该形状。
  writeFileSync(join(temp, 'web', 'app', 'theme.css'), 'body{color:#000}\n');
  writeFileSync(join(temp, 'web', 'app', 'main.jsx'), "import './theme.css';\nconsole.log('med-eval-ci');\n");
  // 上一次构建的残留产物：构建后必须消失，否则会跟着进安装包。
  writeFileSync(join(temp, 'web', 'dist', 'obsolete.js'), '// stale\n');
  writeFileSync(join(temp, 'web', 'omb-data.js'), '// initial\n');
  writeFileSync(join(temp, 'web', 'omb-brand.js'), '// brand\n');
  writeFileSync(join(temp, 'web', 'omb-markdown.js'), '// markdown\n');
  writeFileSync(join(temp, 'web', 'app.html'), [
    '<script src="./omb-data.js?v=00000000"></script>',
    '<script src="./omb-brand.js?v=00000000"></script>',
    '<script src="./omb-markdown.js?v=00000000"></script>',
    '<link rel="stylesheet" href="./dist/app.css?v=00000000">',
    '<script src="./dist/app.js?v=00000000"></script>',
  ].join('\n'));

  const first = runNode(join(temp, 'scripts', 'build-web.mjs'), [], temp);
  assert.equal(first.status, 0, first.stdout + first.stderr);
  assert.ok(existsSync(join(temp, 'web', 'dist', 'app.css')), 'esbuild 应产出 app.css');
  assert.ok(!existsSync(join(temp, 'web', 'dist', 'obsolete.js')), '构建应清空输出目录');
  const firstHtml = readFileSync(join(temp, 'web', 'app.html'), 'utf8');
  const firstStamp = firstHtml.match(/omb-data\.js\?v=([a-f0-9]{8})/)?.[1];
  assert.ok(firstStamp, firstHtml);
  assert.ok(firstHtml.includes('./dist/app.js?v=' + firstStamp), firstHtml);
  assert.ok(firstHtml.includes('./dist/app.css?v=' + firstStamp), firstHtml);

  writeFileSync(join(temp, 'web', 'omb-data.js'), '// changed\n');
  const second = runNode(join(temp, 'scripts', 'build-web.mjs'), [], temp);
  assert.equal(second.status, 0, second.stdout + second.stderr);
  const secondHtml = readFileSync(join(temp, 'web', 'app.html'), 'utf8');
  const secondStamp = secondHtml.match(/omb-data\.js\?v=([a-f0-9]{8})/)?.[1];
  assert.ok(secondStamp, secondHtml);
  assert.notEqual(secondStamp, firstStamp);
  assert.ok(secondHtml.includes('./dist/app.js?v=' + secondStamp), secondHtml);
  assert.ok(secondHtml.includes('./dist/app.css?v=' + secondStamp), secondHtml);

  // app.html 少了一个预期引用：替换匹配不上，必须让构建失败而不是静默报“已是最新”。
  const goodHtml = secondHtml;
  writeFileSync(join(temp, 'web', 'app.html'), goodHtml.replace(/<script src="\.\/dist\/app\.js[^"]*"><\/script>\n?/, ''));
  const badRef = runNode(join(temp, 'scripts', 'build-web.mjs'), [], temp);
  assert.notEqual(badRef.status, 0);
  assert.match(badRef.stderr, /缺少预期引用: \.\/dist\/app\.js/);
  writeFileSync(join(temp, 'web', 'app.html'), goodHtml);

  rmSync(join(temp, 'web', 'omb-data.js'));
  const missing = runNode(join(temp, 'scripts', 'build-web.mjs'), [], temp);
  assert.notEqual(missing.status, 0);
  assert.match(missing.stderr, /ENOENT/);
  console.log('PASS build-web hashes the real omb-data asset and fails when it is missing');
}

function testReleaseWorkflow() {
  const workflow = readFileSync(join(root, '.github', 'workflows', 'release-beta.yml'), 'utf8');
  const [header] = workflow.split('jobs:');
  assert.match(header, /permissions:\s*\n\s+contents: read/);
  assert.equal((workflow.match(/contents: write/g) || []).length, 1);
  assert.match(workflow, /publish:[\s\S]*?permissions:\s*\n\s+contents: write/);
  assert.match(workflow, /softprops\/action-gh-release@[a-f0-9]{40}\b/);
  assert.doesNotMatch(workflow, /softprops\/action-gh-release@v/);
  console.log('PASS release workflow uses least privilege and a pinned release action');
}

function testEnvIgnore() {
  for (const file of ['.env', '.env.local', 'scripts/__pycache__/ui-diff.cpython-312.pyc', 'a.pyc', '.vscode/settings.json', '.idea/workspace.xml', 'x.swp', 'Thumbs.db']) {
    const run = spawnSync('git', ['check-ignore', '-q', file], { cwd: root, encoding: 'utf8' });
    assert.equal(run.status, 0, file + ' is not ignored');
  }
  console.log('PASS local environment files are ignored');
}
