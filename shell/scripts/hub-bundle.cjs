// 把 Hub 运行时（dist 的 JS + 全部传递依赖 + vendor/pi + mcp-url-guard）收进 app 资源目录，
// 让 /Applications/Quorum.app 完全自包含，不依赖仓库。
const { cpSync, existsSync, mkdirSync, readdirSync, copyFileSync, statSync, writeFileSync, readFileSync } = require('node:fs');
const { join } = require('node:path');

/**
 * 递归收集一个包的完整依赖闭包。
 * 只拷一层会漏掉约 73 个传递依赖（如 zod、ajv 的子依赖），
 * 打包版一加载就 MODULE_NOT_FOUND。
 */
function collectDeps(repoRoot, entryNames) {
  const seen = new Set();
  const queue = [...entryNames];
  while (queue.length) {
    const name = queue.shift();
    if (seen.has(name)) continue;
    const pkgPath = join(repoRoot, 'node_modules', name, 'package.json');
    if (!existsSync(pkgPath)) continue;
    seen.add(name);
    let pkg;
    try {
      pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
    } catch {
      continue;
    }
    for (const dep of Object.keys(pkg.dependencies || {})) queue.push(dep);
    // optionalDependencies 里可能有平台相关的原生包，带上不影响，缺了也不致命。
    for (const dep of Object.keys(pkg.optionalDependencies || {})) queue.push(dep);
  }
  return seen;
}

/** 拷贝一个 node_modules 包（含 scoped 包的目录结构）。 */
function copyPackage(repoRoot, hubDir, name) {
  const from = join(repoRoot, 'node_modules', name);
  if (!existsSync(from)) return false;
  const to = join(hubDir, 'node_modules', name);
  if (existsSync(to)) return false;
  mkdirSync(join(to, '..'), { recursive: true });
  cpSync(from, to, { recursive: true });
  return true;
}

module.exports = function stageHub(repoRoot, outDir) {
  const hubDir = outDir;
  mkdirSync(hubDir, { recursive: true });

  // 1) Hub 的编译产物：只拷 .js（status 二进制单独走 bin/）
  const distDir = join(repoRoot, 'dist');
  if (!existsSync(distDir)) throw new Error('缺少 ' + distDir + '，先跑 npm run build');
  let jsCount = 0;
  for (const name of readdirSync(distDir)) {
    if (!name.endsWith('.js')) continue;
    copyFileSync(join(distDir, name), join(hubDir, name));
    jsCount++;
  }
  if (jsCount === 0) throw new Error('dist 里没有 .js，构建产物不完整');

  // 2) 全量传递依赖闭包
  const rootPkg = JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8'));
  const entries = Object.keys(rootPkg.dependencies || {});
  const closure = collectDeps(repoRoot, entries);
  let depCount = 0;
  for (const name of closure) {
    if (copyPackage(repoRoot, hubDir, name)) depCount++;
  }

  // 3) vendor/pi：群主会诊的运行时，缺了 @quorum 完全不能工作
  const piSrc = join(repoRoot, 'vendor', 'pi', 'packages', 'coding-agent', 'dist', 'bundle');
  let piStaged = false;
  if (existsSync(piSrc)) {
    const piDst = join(hubDir, 'vendor', 'pi', 'packages', 'coding-agent', 'dist', 'bundle');
    mkdirSync(join(piDst, '..', '..', '..', '..'), { recursive: true });
    cpSync(piSrc, piDst, { recursive: true });
    piStaged = true;
  }

  // 4) mcp-url-guard：browse 中继的安全闸门
  const guardSrc = join(repoRoot, 'scripts', 'mcp-url-guard.mjs');
  let guardStaged = false;
  if (existsSync(guardSrc)) {
    mkdirSync(join(hubDir, 'scripts'), { recursive: true });
    copyFileSync(guardSrc, join(hubDir, 'scripts', 'mcp-url-guard.mjs'));
    guardStaged = true;
  }

  // 5) 最小 package.json：让 Node 以 ESM 解析 dist/*.js
  writeFileSync(
    join(hubDir, 'package.json'),
    JSON.stringify({ name: 'quorum-hub', version: rootPkg.version, type: 'module', private: true }, null, 2) + '\n',
  );

  const size = (p) => {
    try { return statSync(p).size; } catch { return 0; }
  };
  return { hubDir, jsCount, depCount, piStaged, guardStaged, sdkBytes: size(join(hubDir, 'node_modules', '@modelcontextprotocol', 'sdk', 'package.json')) };
};
