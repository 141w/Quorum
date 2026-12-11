#!/usr/bin/env node
/**
 * 假 ssh：模拟 OpenSSH 参数解析，用于在本机无 sshd 时真实驱动远端执行路径。
 *
 * - 按真实语义：吃掉 "-o X"/"-p X" 等选项，遇首个非选项即 target，其余为远端命令；
 *   "--" 必须在 target 之前（放错会被当成远端命令首 token，从而暴露 bug）。
 * - 转发 stdin（提示词就是这样送进远端的），并把本次调用 target 记到 $FAKE_SSH_LOG，供测试断言「确实走了 ssh」。
 */
import { appendFileSync } from 'node:fs';
import { spawn } from 'node:child_process';

const argv = process.argv.slice(2);
let i = 0;
while (i < argv.length) {
  const a = argv[i];
  if (a === '--') { i++; break; }
  if (a === '-o' || a === '-p' || a === '-i' || a === '-l') { i += 2; continue; }
  if (a.startsWith('-')) { i += 1; continue; }
  break;
}
const target = argv[i]; i += 1;
const remoteCmd = argv.slice(i).join(' ');
if (!remoteCmd) { process.stderr.write('fake-ssh: no remote command\n'); process.exit(255); }
if (target !== 'localhost' && target !== '127.0.0.1') { process.stderr.write('fake-ssh: unknown target ' + target + '\n'); process.exit(255); }
if (process.env.FAKE_SSH_LOG) { try { appendFileSync(process.env.FAKE_SSH_LOG, target + '\n'); } catch {} }

const child = spawn('sh', ['-c', remoteCmd], { stdio: ['pipe', 'pipe', 'pipe'] });
process.stdin.pipe(child.stdin);
child.stdout.pipe(process.stdout);
child.stderr.pipe(process.stderr);
child.on('exit', (code) => process.exit(code ?? 0));
