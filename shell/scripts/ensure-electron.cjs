#!/usr/bin/env node
/**
 * 部分 npm 环境会静默跳过 electron 的二进制下载（install 成功但没有 dist/）。
 * postinstall 时检查一次，缺了就按 ELECTRON_MIRROR 补装，避免“命令成功但没窗口”。
 */
const { existsSync } = require('node:fs');
const { execFileSync } = require('node:child_process');
const { join } = require('node:path');

const root = join(__dirname, '..');
const installScript = join(root, 'node_modules', 'electron', 'install.js');
const distDir = join(root, 'node_modules', 'electron', 'dist');

if (!existsSync(installScript)) process.exit(0);
if (existsSync(distDir)) {
  console.log('[shell] Electron 二进制已就绪');
  process.exit(0);
}

console.log('[shell] 未找到 Electron 二进制，开始补装…');
execFileSync(process.execPath, [installScript], {
  stdio: 'inherit',
  cwd: root,
  env: {
    ...process.env,
    ELECTRON_MIRROR: process.env.ELECTRON_MIRROR || 'https://npmmirror.com/mirrors/electron/'
  }
});
