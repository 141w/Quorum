import { appendFileSync, existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import * as pty from 'node-pty';

const a = process.argv.slice(2);
const arg = (n: string): string => { const i = a.indexOf('--' + n); return i >= 0 ? String(a[i + 1] ?? '') : ''; };
const outPath = arg('out');
const exitPath = arg('exit');
const errPath = arg('err') || exitPath + '.err';
const sockPath = arg('sock');
const cwd = arg('cwd') || process.cwd();
const promptPath = arg('prompt');
const readyMarker = arg('ready') || process.env.QUORUM_PTY_READY || '';
const readyTimeoutRaw = Number(arg('ready-timeout') || process.env.QUORUM_PTY_READY_TIMEOUT_MS || 5000);
const readyTimeoutMs = Number.isFinite(readyTimeoutRaw) && readyTimeoutRaw >= 0 ? readyTimeoutRaw : 5000;
const cols = Math.max(20, Number(arg('cols') || 80) || 80);
const rows = Math.max(5, Number(arg('rows') || 24) || 24);
const sep = a.indexOf('--');
const cmd = sep >= 0 ? String(a[sep + 1] ?? '') : '';
const args = sep >= 0 ? a.slice(sep + 2) : [];

function fail(error: string): never {
  try { writeFileSync(exitPath, JSON.stringify({ code: null, signal: null, error, endedAt: Date.now() })); } catch {}
  try { writeFileSync(errPath, error + '\n', { flag: 'a' }); } catch {}
  process.exit(1);
}
if (!cmd || !outPath || !exitPath || !sockPath) fail('缺少 supervisor 参数');

let term: pty.IPty;
try {
  term = pty.spawn(cmd, args, { cwd, env: process.env as Record<string, string>, cols, rows });
} catch (err) {
  fail('PTY 启动失败: ' + String(err instanceof Error ? err.message : err));
}

let done = false;
let promptPending = false;
let promptTimer: NodeJS.Timeout | undefined;
let outputTail = '';
let promptText = '';
if (promptPath && existsSync(promptPath)) {
  // 空 prompt 不能发一个裸 \r：那会打到子进程 stdin 上，把脚本源码顶歪。
  promptText = readFileSync(promptPath, 'utf8');
}

const sendPrompt = () => {
  if (done || !promptPending) return;
  promptPending = false;
  if (promptTimer) clearTimeout(promptTimer);
  promptTimer = undefined;
  try { term.write(promptText + '\r'); } catch {}
};

term.onData((d: string) => {
  try { appendFileSync(outPath, d); } catch {}
  if (!promptPending) return;
  outputTail = (outputTail + d).slice(-8192);
  // PTY 没有统一 ready 事件：优先等显式标记，否则等首段非空输出。
  if (readyMarker ? outputTail.includes(readyMarker) : d.trim().length > 0) sendPrompt();
});

if (promptText.length > 0) {
  promptPending = true;
  promptTimer = setTimeout(() => {
    if (done || !promptPending) return;
    try { appendFileSync(errPath, 'PTY readiness timeout; sending prompt\n'); } catch {}
    sendPrompt();
  }, readyTimeoutMs);
}

const finish = (code: number | null, signal: string | null, error?: string) => {
  if (done) return;
  done = true;
  if (promptTimer) clearTimeout(promptTimer);
  try {
    writeFileSync(exitPath + '.tmp', JSON.stringify({ code, signal, error, endedAt: Date.now() }));
    renameSync(exitPath + '.tmp', exitPath);
  } catch {}
  try { server.close(); } catch {}
  setTimeout(() => process.exit(0), 20);
};
term.onExit(({ exitCode, signal }: { exitCode: number; signal?: number }) => finish(exitCode, signal == null ? null : String(signal)));

const server = createServer((socket) => {
  let buf = '';
  // 客户端可能随时断开（例如 daemon 收到响应就 destroy）：
  // 没有 error 监听时 EPIPE 会直接打崩整个 supervisor，socket 文件随之消失。
  socket.on('error', () => { try { socket.destroy(); } catch {} });
  socket.on('data', (chunk) => {
    buf += chunk.toString('utf8');
    let i = buf.indexOf('\n');
    while (i >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      const [op, ...rest] = line.split(' ');
      try {
        // 每条命令都回一行：调用方按「收到整行」判定完成，不回就会等到超时。
        if (op === 'PING') socket.write('PONG\n');
        else if (op === 'WRITE') { term.write(Buffer.from(rest.join(' '), 'base64').toString('utf8')); socket.write('OK\n'); }
        else if (op === 'RESIZE') { term.resize(Number(rest[0]) || 80, Number(rest[1]) || 24); socket.write('OK\n'); }
        else socket.write('ERR unknown\n');
      } catch (err) { socket.write('ERR ' + String(err instanceof Error ? err.message : err) + '\n'); }
      i = buf.indexOf('\n');
    }
  });
});
server.once('error', (err) => {
  if (done) return;
  try { term.kill(); } catch {}
  fail('socket 启动失败: ' + String(err instanceof Error ? err.message : err));
});
try { server.listen(sockPath); }
catch (err) { term.kill(); fail('socket 启动失败: ' + String(err instanceof Error ? err.message : err)); }

for (const sig of ['SIGTERM', 'SIGINT', 'SIGHUP'] as const) {
  process.on(sig, () => { try { term.kill(); } catch {} });
}
