/**
 * CLI 面板：node-pty 托管真实 claude / opencode 进程。
 *
 * 安全边界：renderer 只能传 agentId；命令映射与 cwd 由 main 决定，绝不接受
 * renderer 传来的 command / args / env。M3 只支持有真实交互 CLI 的 runtime。
 */
import * as pty from 'node-pty';
import { existsSync, statSync } from 'node:fs';

export type CliStatus = 'idle' | 'starting' | 'ready' | 'closed' | 'exited' | 'error';

export interface CliState {
  status: CliStatus;
  agentId: string | null;
  runtime?: string;
  command?: string;
  cwd?: string;
  pid?: number;
  exitCode?: number | null;
  signal?: number;
  error?: string;
}

export interface CliAgent {
  id: string;
  runtime: string;
  cwd?: string;
}

/** 运行时 → 真实交互命令。没有列出的 runtime（dsh/generic/human/pi）不开 CLI 面板。 */
const RUNTIME_COMMANDS: Record<string, string> = {
  claude: 'claude',
  opencode: 'opencode',
  codex: 'codex',
};

type Sender = (channel: string, payload: unknown) => void;

export class CliPane {
  private term: pty.IPty | null = null;
  private state: CliState = { status: 'idle', agentId: null };

  constructor(private readonly send: Sender) {}

  open(agent: CliAgent, cols: number, rows: number): CliState {
    // 先校验 runtime：不支持时抛错而不 close()，否则一次误点就会把正在跑的
    // Claude Code 会话杀掉，只剩一个 'closed' 状态。
    const command = RUNTIME_COMMANDS[agent.runtime];
    if (!command) throw new Error('runtime ' + agent.runtime + ' 没有命令行面板（只支持 claude / opencode / codex）');
    this.close();
    let cwd = process.cwd();
    if (agent.cwd) {
      try {
        if (existsSync(agent.cwd) && statSync(agent.cwd).isDirectory()) cwd = agent.cwd;
      } catch { /* 用 main 的 cwd */ }
    }
    const env: Record<string, string> = {};
    for (const [k, v] of Object.entries(process.env)) {
      if (typeof v === 'string') env[k] = v;
    }
    env.TERM = 'xterm-256color';
    env.COLORTERM = 'truecolor';
    this.state = { status: 'starting', agentId: agent.id, runtime: agent.runtime, command, cwd };
    this.send('pty:state', this.state);
    try {
      const term = pty.spawn(command, [], {
        name: 'xterm-256color',
        cols: Math.max(20, Math.round(cols) || 80),
        rows: Math.max(5, Math.round(rows) || 24),
        cwd,
        env,
      });
      this.term = term;
      this.state = { status: 'ready', agentId: agent.id, runtime: agent.runtime, command, cwd, pid: term.pid };
      term.onData((data) => {
        // 与 onExit 同理：close() 杀掉 pty 之后，内核缓冲区里最后一段输出仍可能回调进来。
        // 不判身份就会把上一个会话的尾巴写进新开的终端（preload 不按会话过滤 pty:data）。
        if (this.term !== term) return;
        this.send('pty:data', { agentId: agent.id, data });
      });
      term.onExit(({ exitCode, signal }) => {
        // close()/重新 open() 之后这个回调仍会到达：此时 this.term 已换人或已置空，
        // 再写 state 会把 'closed' 覆盖成 'exited'，UI 上出现"已退出的新会话"。
        if (this.term !== term) return;
        this.term = null;
        this.state = { status: 'exited', agentId: agent.id, runtime: agent.runtime, command, cwd, exitCode, signal };
        this.send('pty:state', this.state);
      });
      this.send('pty:state', this.state);
      return this.state;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.state = { status: 'error', agentId: agent.id, runtime: agent.runtime, command, cwd, error: message };
      this.send('pty:state', this.state);
      throw err;
    }
  }

  write(data: string): void {
    if (this.term) this.term.write(data);
  }

  resize(cols: number, rows: number): void {
    if (!this.term) return;
    try {
      this.term.resize(Math.max(20, Math.round(cols) || 80), Math.max(5, Math.round(rows) || 24));
    } catch { /* 进程退出瞬间 resize 可能失败 */ }
  }

  close(): void {
    const term = this.term;
    if (!term) return;
    this.term = null;
    const agentId = this.state.agentId;
    this.state = { status: 'closed', agentId };
    try { term.kill(); } catch { /* already gone */ }
    this.send('pty:state', this.state);
  }

  getState(): CliState {
    return this.state;
  }
}
