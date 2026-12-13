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

term.onData((d: string) => { try { appendFileSync(outPath, d); } catch {} });
if (promptPath && existsSync(promptPath)) {
  setTimeout(() => { try { term.write(readFileSync(promptPath, 'utf8') + '\r'); } catch {} }, 50);
}

let done = false;
const finish = (code: number | null, signal: string | null, error?: string) => {
  if (done) return;
  done = true;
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
  socket.on('data', (chunk) => {
    buf += chunk.toString('utf8');
    let i = buf.indexOf('\n');
    while (i >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      const [op, ...rest] = line.split(' ');
      try {
        if (op === 'PING') socket.write('PONG\n');
        else if (op === 'WRITE') term.write(Buffer.from(rest.join(' '), 'base64').toString('utf8'));
        else if (op === 'RESIZE') term.resize(Number(rest[0]) || 80, Number(rest[1]) || 24);
        else socket.write('ERR unknown\n');
      } catch (err) { socket.write('ERR ' + String(err instanceof Error ? err.message : err) + '\n'); }
      i = buf.indexOf('\n');
    }
  });
});
try { server.listen(sockPath); }
catch (err) { term.kill(); fail('socket 启动失败: ' + String(err instanceof Error ? err.message : err)); }

for (const sig of ['SIGTERM', 'SIGINT', 'SIGHUP'] as const) {
  process.on(sig, () => { try { term.kill(); } catch {} });
}
