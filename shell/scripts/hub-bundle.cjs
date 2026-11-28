// 把 Hub 运行时（dist 的 JS + MCP SDK）收进 app 资源目录，
// 让 LaunchAgent 能指向 /Applications/Quorum.app 而不依赖仓库。
const { cpSync, existsSync, mkdirSync, readdirSync, copyFileSync, statSync } = require('node:fs');
const { join } = require('node:path');

module.exports = function stageHub(repoRoot, stage) {
  const hubDir = join(stage, 'hub');
  mkdirSync(hubDir, { recursive: true });

  // 1) Hub 的编译产物：只拷 .js（跳过 142MB 的双架构 status 二进制，壳自带 arm64 那份）
  const distDir = join(repoRoot, 'dist');
  if (!existsSync(distDir)) throw new Error('缺少 ' + distDir + '，先跑 npm run build');
  let jsCount = 0;
  for (const name of readdirSync(distDir)) {
    if (!name.endsWith('.js')) continue;
    copyFileSync(join(distDir, name), join(hubDir, name));
    jsCount++;
  }
  if (jsCount === 0) throw new Error('dist 里没有 .js，构建产物不完整');

  // 2) Hub 唯一的运行时依赖
  const sdkSrc = join(repoRoot, 'node_modules', '@modelcontextprotocol', 'sdk');
  if (!existsSync(sdkSrc)) throw new Error('缺少 @modelcontextprotocol/sdk，先 npm install');
  const sdkDst = join(hubDir, 'node_modules', '@modelcontextprotocol', 'sdk');
  cpSync(sdkSrc, sdkDst, { recursive: true });
  // sdk 自己的依赖（若有）一并带上，否则运行时会 module not found
  const sdkPkgPath = join(sdkSrc, 'package.json');
  const sdkPkg = JSON.parse(require('node:fs').readFileSync(sdkPkgPath, 'utf8'));
  const transitive = Object.keys(sdkPkg.dependencies || {});
  for (const dep of transitive) {
    const from = join(repoRoot, 'node_modules', dep);
    const to = join(hubDir, 'node_modules', dep);
    if (existsSync(from) && !existsSync(to)) cpSync(from, to, { recursive: true });
  }

  // 3) 最小 package.json：让 Node 以 ESM 解析 dist/*.js
  const rootPkg = JSON.parse(require('node:fs').readFileSync(join(repoRoot, 'package.json'), 'utf8'));
  require('node:fs').writeFileSync(
    join(hubDir, 'package.json'),
    JSON.stringify({ name: 'quorum-hub', version: rootPkg.version, type: 'module', private: true }, null, 2) + '\n',
  );

  const size = (p) => {
    try { return statSync(p).size; } catch { return 0; }
  };
  return { hubDir, jsCount, sdkBytes: size(join(sdkDst, 'package.json')) };
};
