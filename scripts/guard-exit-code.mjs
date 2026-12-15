#!/usr/bin/env node
/**
 * 防回归：脚本里不得用管道吞掉退出码，也不得在 catch 里无条件判通过。
 *
 * 背景：`npm run build:web 2>&1 | tail -3` 这类写法让构建失败的退出码消失，
 * 后续步骤会拿着旧产物继续跑，看起来“通过”其实是假的。
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

// 路径含空格时必须用 fileURLToPath：URL.pathname 会把空格转成 %20，扫描会静默扫到空目录。
const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const SCAN_DIRS = ['scripts', 'shell/scripts', '.github/workflows'];
const SKIP = /node_modules|dist|refs/;

function walk(dir, out = []) {
  let entries = [];
  try { entries = readdirSync(dir); } catch { return out; }
  for (const name of entries) {
    const full = join(dir, name);
    if (SKIP.test(full) || name === 'guard-exit-code.mjs') continue;
    let st;
    try { st = statSync(full); } catch { continue; }
    if (st.isDirectory()) walk(full, out);
    else if (/\.(mjs|cjs|js|ts|yml|yaml|sh)$/.test(name)) out.push(full);
  }
  return out;
}

// 只认 shell 里的管道：管道符后紧跟命令名；正则/JS 里的 | 前面是 ( [ = , 等，排除掉。
const PIPE_SWALLOW = /(?:^|[\s)"'`])\|\s*(?:[a-z0-9_.\/-]*\s+)?(tail|head)\b/i;
// 放行：整行以 `|| true` 结尾的纯展示命令（后面另有真正的校验步骤）。
const ALLOW = [/\|\|\s*true\s*$/, /grep -v grep \|\| true/];
const CATCH_TRUE = /catch\s*(\([^)]*\))?\s*\{[^}]{0,160}check\([^)]*,\s*true\)/;

const problems = [];
let scanned = 0;
for (const dir of SCAN_DIRS) {
  for (const file of walk(join(ROOT, dir))) {
    scanned += 1;
    let text;
    try { text = readFileSync(file, 'utf8'); } catch { continue; }
    const rel = relative(ROOT, file);
    text.split('\n').forEach((line, i) => {
      if (PIPE_SWALLOW.test(line) && !ALLOW.some((re) => re.test(line))) {
        problems.push(`${rel}:${i + 1} 管道吞退出码: ${line.trim().slice(0, 120)}`);
      }
    });
    if (CATCH_TRUE.test(text)) problems.push(`${rel} catch 分支无条件判通过`);
  }
}

if (scanned === 0) {
  console.error('guard-exit-code: 没有扫到任何文件（路径解析错误？ROOT=' + ROOT + '）');
  process.exit(1);
}

if (problems.length) {
  console.error('guard-exit-code: 发现 ' + problems.length + ' 处会掩盖失败的问题');
  for (const p of problems) console.error(' - ' + p);
  process.exit(1);
}
console.log('guard-exit-code: OK（无管道吞退出码 / 无 catch 假通过）');