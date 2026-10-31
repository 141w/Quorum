/**
 * Electron ABI 下的 node-pty 冒烟：不打开窗口，只验证 pty 能 spawn / 收数据 / 正常退出。
 * 运行：ELECTRON_RUN_AS_NODE=1 ./node_modules/.bin/electron scripts/pty-smoke.cjs
 */
const pty = require('node-pty');

let out = '';
let done = false;
const term = pty.spawn('/bin/sh', ['-c', 'printf pty-ok'], {
  name: 'xterm-256color',
  cols: 80,
  rows: 24,
  cwd: process.cwd(),
  env: process.env,
});

term.onData((data) => { out += data; });
term.onExit(({ exitCode }) => {
  if (done) return;
  done = true;
  const ok = out.includes('pty-ok') && exitCode === 0;
  console.log(JSON.stringify({ ok, out, exitCode, pid: term.pid }));
  process.exit(ok ? 0 : 1);
});

setTimeout(() => {
  if (done) return;
  done = true;
  console.error('pty smoke timeout: ' + JSON.stringify({ out }));
  process.exit(1);
}, 5000);
