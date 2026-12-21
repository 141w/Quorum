#!/usr/bin/env node
/**
 * build:status —— 构建 Go 状态服务 quorum-status。
 * 范式对标 build:pi（package.json:23 的 vendored 子构建）：
 * 读 package.json version 烧进 ldflags，交叉编译双架构，产出版本文件。
 *
 * 产物（dist/ 已被 .gitignore 忽略，不污染 git）：
 *   dist/status/quorum-status-darwin-arm64
 *   dist/status/quorum-status-darwin-amd64
 *   dist/status/quorum-status-linux-x64      # Linux 安装器/便携包
 *   dist/status/quorum-status-windows-x64.exe # Windows 安装器/便携包
 *   dist/status/version.txt      # 壳的版本期望值来源（设计稿 §6.1）
 *
 * go 不在 PATH 时警告并跳过（exit 0）：本地纯 TS 工作流不被打断；
 * CI 有 setup-go，构建严格。
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const version = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version;
const outDir = join(root, 'dist', 'status');
const cmdDir = join(root, 'cmd', 'quorum-status');
const goMod = readFileSync(join(cmdDir, 'go.mod'), 'utf8');

/** go.mod 的 go 指令是语言下限；CI 的 setup-go 版本必须 >= 它。 */
function modGoVersion() {
  const m = goMod.match(/^go\s+(\d+)\.(\d+)/m);
  if (!m) throw new Error('[build:status] go.mod 缺少 go 指令');
  return { major: Number(m[1]), minor: Number(m[2]) };
}

/** 从 `go version` 解析工具链版本；只比对 major/minor，patch 由 Go 自己管理。 */
function toolchainVersion() {
  try {
    const out = execFileSync('go', ['version'], { encoding: 'utf8' });
    const m = out.match(/go(\d+)\.(\d+)/);
    return m ? { major: Number(m[1]), minor: Number(m[2]), raw: out.trim() } : null;
  } catch {
    return null;
  }
}

function hasGo() {
  return toolchainVersion() !== null;
}

/** 平台目标：mac 产物保留双架构，Linux/Windows 各出宿主架构的 sidecar。 */
function targetsFor(platform, arch) {
  if (platform === 'darwin') {
    return [{ goos: 'darwin', goarch: 'arm64', name: 'quorum-status-darwin-arm64' },
      { goos: 'darwin', goarch: 'amd64', name: 'quorum-status-darwin-amd64' }];
  }
  if (platform === 'linux') {
    return [{ goos: 'linux', goarch: arch === 'arm64' ? 'arm64' : 'amd64', name: 'quorum-status-linux-' + (arch === 'arm64' ? 'arm64' : 'x64') }];
  }
  if (platform === 'win32') {
    return [{ goos: 'windows', goarch: arch === 'arm64' ? 'arm64' : 'amd64', name: 'quorum-status-windows-' + (arch === 'arm64' ? 'arm64' : 'x64') + '.exe' }];
  }
  throw new Error('[build:status] 不支持的宿主平台: ' + platform);
}

/** 自检：版本对齐与目标命名，不触发构建。 */
function selfTest() {
  const required = modGoVersion();
  if (required.major !== 1 || required.minor < 22) throw new Error('[build:status] go.mod 版本不被支持: ' + JSON.stringify(required));
  const mac = targetsFor('darwin', 'arm64');
  if (mac.length !== 2 || mac[0].name !== 'quorum-status-darwin-arm64') throw new Error('[build:status] darwin 目标命名回归');
  const linux = targetsFor('linux', 'x64');
  if (linux[0].goos !== 'linux' || linux[0].name !== 'quorum-status-linux-x64') throw new Error('[build:status] linux 目标命名回归');
  const win = targetsFor('win32', 'x64');
  if (win[0].goos !== 'windows' || win[0].name !== 'quorum-status-windows-x64.exe') throw new Error('[build:status] windows 目标命名回归');
  console.log('[build:status] self-test OK (go.mod ' + required.major + '.' + required.minor + ', targets darwin/linux/win32)');
}

if (process.argv.includes('--self-test')) {
  selfTest();
  process.exit(0);
}

const installed = toolchainVersion();
if (!installed) {
  console.warn('[build:status] 未找到 go 命令，跳过 Go 状态服务构建（需要时：brew install go）');
  process.exit(0);
}
const required = modGoVersion();
if (installed.major < required.major || (installed.major === required.major && installed.minor < required.minor)) {
  throw new Error('[build:status] Go 工具链 ' + installed.raw + ' 低于 go.mod 要求的 ' + required.major + '.' + required.minor + '；请用 setup-go 安装匹配版本');
}

mkdirSync(outDir, { recursive: true });
// 缓存指到 dist/status/.cache：不依赖 HOME（沙箱/CI 都可能不可写），产物整体可弃。
const env = {
  ...process.env,
  GOCACHE: join(outDir, '.cache', 'go-build'),
  GOPATH: join(outDir, '.cache', 'gopath'),
};

// 允许用环境变量显式指定目标，方便在非目标 runner 上做交叉编译自检。
const targets = targetsFor(
  process.env.QUORUM_STATUS_PLATFORM || process.platform,
  process.env.QUORUM_STATUS_ARCH || process.arch,
);

for (const t of targets) {
  const out = join(outDir, t.name);
  console.log(`[build:status] ${t.goos}/${t.goarch} → dist/status/${t.name}`);
  execFileSync('go', ['build', '-ldflags', `-X main.version=${version}`, '-o', out, '.'], {
    cwd: cmdDir,
    stdio: 'inherit',
    env: { ...env, GOOS: t.goos, GOARCH: t.goarch },
  });
  if (!existsSync(out)) throw new Error('构建产物缺失: ' + out);
}

writeFileSync(
  join(outDir, 'version.txt'),
  `quorum-status ${version}\n` + targets.map((t) => `${t.goos}/${t.goarch}`).join('\n') + '\n',
);
console.log(`[build:status] 完成 version=${version}`);
