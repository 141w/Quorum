#!/usr/bin/env node
import { writeFileSync } from 'node:fs';
const ms = Number(process.argv[2] ?? 800);
// 启动标记：Windows 没有进程组可探活，测试据此确认 worker 已真正执行。
if (process.env.QUORUM_DAEMON_WORKER_MARKER) {
  writeFileSync(process.env.QUORUM_DAEMON_WORKER_MARKER, String(process.pid));
}
let input = '';
for await (const c of process.stdin) input += c;
await new Promise((r) => setTimeout(r, ms));
process.stdout.write('echo:' + input.trim());
