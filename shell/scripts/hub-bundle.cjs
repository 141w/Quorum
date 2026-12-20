// 把 Hub 运行时（dist 的 JS + 全部传递依赖 + vendor/pi + mcp-url-guard）收进 app 资源目录，
// 让 /Applications/Quorum.app 完全自包含，不依赖仓库。
const { cpSync, existsSync, mkdirSync, readdirSync, copyFileSync, rmSync, statSync, writeFileSync, readFileSync } = require('node:fs');
const { dirname, isAbsolute, join, relative, resolve, sep } = require('node:path');

/**
 * 递归收集一个包的完整依赖闭包。
 * 只拷一层会漏掉约 73 个传递依赖（如 zod、ajv 的子依赖），
 * 打包版一加载就 MODULE_NOT_FOUND。
 */
function resolvePackage(parentDir, name) {
  let dir = parentDir;
  while (true) {
    const candidate = join(dir, 'node_modules', name);
    if (existsSync(join(candidate, 'package.json'))) return candidate;
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

function collectDeps(repoRoot, entries) {
  const seen = new Set();
  const packages = [];
  const queue = entries.map((entry) => typeof entry === 'string'
    ? { name: entry, parentDir: repoRoot, optional: false }
    : { optional: false, ...entry });
  while (queue.length) {
    const { name, parentDir, optional } = queue.shift();
    const pkgDir = resolvePackage(parentDir, name);
    if (!pkgDir) {
      if (optional) continue;
      throw new Error('缺少必需依赖 ' + name + '（从 ' + parentDir + ' 解析）');
    }
    if (seen.has(pkgDir)) continue;
    seen.add(pkgDir);
    let pkg;
    try {
      pkg = JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8'));
    } catch (err) {
      throw new Error('依赖 package.json 无法读取: ' + join(pkgDir, 'package.json') + '（' + err.message + '）');
    }
    packages.push({ name, dir: pkgDir });

    const deps = new Map(Object.keys(pkg.dependencies || {}).map((dep) => [dep, false]));
    for (const dep of Object.keys(pkg.peerDependencies || {})) {
      if (pkg.peerDependenciesMeta?.[dep]?.optional !== true && !deps.has(dep)) deps.set(dep, false);
    }
    // optionalDependencies 覆盖同名 dependencies；平台相关的原生包允许缺失。
    for (const dep of Object.keys(pkg.optionalDependencies || {})) deps.set(dep, true);
    for (const [dep, isOptional] of deps) queue.push({ name: dep, parentDir: pkgDir, optional: isOptional });
  }
  return packages;
}

/** 拷贝一个 node_modules 包（含 scoped 包的目录结构）。 */
function copyPackage(from, to) {
  if (!existsSync(from)) throw new Error('依赖目录不存在: ' + from);
  if (existsSync(to)) {
    if (!existsSync(join(to, 'package.json'))) throw new Error('依赖暂存目标缺少 package.json: ' + to);
    return false;
  }
  mkdirSync(join(to, '..'), { recursive: true });
  cpSync(from, to, { recursive: true, dereference: true });
  if (!existsSync(join(to, 'package.json'))) throw new Error('依赖暂存后缺少 package.json: ' + to);
  return true;
}

function stagedPackagePath(sourceRoot, outRoot, pkg) {
  const rel = relative(sourceRoot, pkg.dir);
  if (rel && rel !== '..' && !rel.startsWith('..' + sep) && !isAbsolute(rel)) return join(outRoot, rel);
  return join(outRoot, 'node_modules', pkg.name);
}

module.exports = function stageHub(repoRoot, outDir) {
  const hubDir = outDir;
  rmSync(hubDir, { recursive: true, force: true });
  mkdirSync(hubDir, { recursive: true });

  try {
    // 1) Hub 的编译产物：只拷 .js（status 二进制单独走 bin/）
    const distDir = join(repoRoot, 'dist');
    if (!existsSync(distDir)) throw new Error('缺少 ' + distDir + '，先跑 npm run build');
    const rootPkg = JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8'));
    const mainSource = resolve(repoRoot, rootPkg.main || 'dist/main.js');
    const mainRel = relative(distDir, mainSource);
    if (!mainRel || mainRel === '..' || mainRel.startsWith('..' + sep) || isAbsolute(mainRel) || !existsSync(mainSource)) {
      throw new Error('dist 缺少 Hub 主入口 ' + (rootPkg.main || 'dist/main.js'));
    }
    let jsCount = 0;
    for (const name of readdirSync(distDir)) {
      if (!name.endsWith('.js')) continue;
      copyFileSync(join(distDir, name), join(hubDir, name));
      jsCount++;
    }
    if (jsCount === 0) throw new Error('dist 里没有 .js，构建产物不完整');
    if (!existsSync(join(hubDir, mainRel))) throw new Error('Hub 暂存产物缺少主入口 ' + mainRel);

    // 2) 全量传递依赖闭包
    const entries = Object.keys(rootPkg.dependencies || {});
    const closure = collectDeps(repoRoot, entries);
    let depCount = 0;
    for (const pkg of closure) {
      if (copyPackage(pkg.dir, stagedPackagePath(repoRoot, hubDir, pkg))) depCount++;
    }

    // 3) vendor/pi：群主会诊的运行时，缺了 @quorum 完全不能工作
    const piRoot = join(repoRoot, 'vendor', 'pi');
    const piPkgSrc = join(piRoot, 'packages', 'coding-agent');
    const piSrc = join(piPkgSrc, 'dist', 'bundle');
    let piStaged = false;
    let piExternalCount = 0;
    if (existsSync(piSrc)) {
      const piDstRoot = join(hubDir, 'vendor', 'pi');
      const piDst = join(piDstRoot, 'packages', 'coding-agent', 'dist', 'bundle');
      mkdirSync(join(piDst, '..'), { recursive: true });
      cpSync(piSrc, piDst, { recursive: true });
      copyFileSync(join(piPkgSrc, 'package.json'), join(piDstRoot, 'packages', 'coding-agent', 'package.json'));
      const externals = [
        { name: '@silvia-odwyer/photon-node', parentDir: piPkgSrc },
        { name: 'jiti', parentDir: piPkgSrc },
        { name: 'bufferutil', parentDir: piPkgSrc, optional: true },
        { name: 'utf-8-validate', parentDir: piPkgSrc, optional: true },
        { name: 'kerberos', parentDir: piPkgSrc, optional: true },
        { name: 'supports-color', parentDir: piPkgSrc, optional: true },
      ];
      const piClosure = collectDeps(piRoot, externals);
      for (const pkg of piClosure) {
        if (copyPackage(pkg.dir, stagedPackagePath(piRoot, piDstRoot, pkg))) piExternalCount++;
      }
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

    return { hubDir, jsCount, depCount, piStaged, piExternalCount, guardStaged, sdkBytes: size(join(hubDir, 'node_modules', '@modelcontextprotocol', 'sdk', 'package.json')) };
  } catch (err) {
    rmSync(hubDir, { recursive: true, force: true });
    throw err;
  }
};

module.exports.collectDeps = collectDeps;
module.exports.copyPackage = copyPackage;
module.exports.stagedPackagePath = stagedPackagePath;
