#!/usr/bin/env node
/**
 * build:status —— 构建 Go 状态服务 quorum-status。
 * 范式对标 build:pi（package.json:23 的 vendored 子构建）：
 * 读 package.json version 烧进 ldflags，交叉编译双架构，产出版本文件。
 *
 * 产物（dist/ 已被 .gitignore 忽略，不污染 git）：
 *   dist/status/quorum-status-darwin-arm64
 *   dist/status/quorum-status-darwin-amd64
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

function hasGo() {
  try {
    execFileSync('go', ['version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

if (!hasGo()) {
  console.warn('[build:status] 未找到 go 命令，跳过 Go 状态服务构建（需要时：brew install go）');
  process.exit(0);
}

mkdirSync(outDir, { recursive: true });
// 缓存指到 dist/status/.cache：不依赖 HOME（沙箱/CI 都可能不可写），产物整体可弃。
const env = {
  ...process.env,
  GOCACHE: join(outDir, '.cache', 'go-build'),
  GOPATH: join(outDir, '.cache', 'gopath'),
};

const targets = [
  { goos: 'darwin', goarch: 'arm64' },
  { goos: 'darwin', goarch: 'amd64' },
];

for (const t of targets) {
  const out = join(outDir, `quorum-status-${t.goos}-${t.goarch}`);
  console.log(`[build:status] ${t.goos}/${t.goarch} → dist/status/quorum-status-${t.goos}-${t.goarch}`);
  execFileSync('go', ['build', '-ldflags', `-X main.version=${version}`, '-o', out, '.'], {
    cwd: cmdDir,
    stdio: 'inherit',
    env: { ...env, GOOS: t.goos, GOARCH: t.goarch },
  });
  if (!existsSync(out)) throw new Error('构建产物缺失: ' + out);
}

writeFileSync(
  join(outDir, 'version.txt'),
  `quorum-status ${version}
darwin/arm64
darwin/amd64
`,
);
console.log(`[build:status] 完成 version=${version}`);
