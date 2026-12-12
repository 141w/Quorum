#!/usr/bin/env node
// 模拟“旧 Hub 进程”：启动一个持久会话后立刻退出，证明子进程脱离父进程存活。
import { SessionDaemon } from '../../dist/session-daemon.js';
const [home, worker, ms, prompt] = process.argv.slice(2);
const d = new SessionDaemon(home);
const rec = d.start({
  threadId: 'thr_restart', agentId: 'fake', taskId: null,
  command: process.execPath, args: [worker, ms],
  cwd: process.cwd(), env: process.env, prompt: prompt ?? 'hello', timeoutS: 30,
});
process.stdout.write(rec.id);
