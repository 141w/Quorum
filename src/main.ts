#!/usr/bin/env node
/**
 * Agent Hub 入口。
 *   agent-hub serve   — 启动守护进程（REST + SSE）
 *   agent-hub mcp     — MCP stdio 垫片
 *   其余子命令见 cli.ts
 */
import { join } from 'node:path';
import { loadConfig, makeAgent, saveConfig, resolveAgent, HUB_VERSION } from './config.js';
import { Store } from './store.js';
import { Waker } from './waker.js';
import { Router, type EventSink } from './router.js';
import { Quorum } from './quorum.js';
import { createHttpServer, type HubServices } from './http.js';
import { Orchestrator } from './orchestration.js';
import { runCli, parseArgs, homeFromFlags } from './cli.js';
import { loadHomeEnv } from './env.js';

async function main(): Promise<number> {
  const argv = process.argv.slice(2);
  const { _ } = parseArgs(argv);
  const cmd = _[0] ?? 'help';

  if (cmd === 'mcp') {
    await import('./mcp-shim.js');
    return 0; // 垫片常驻，由 stdio 驱动
  }

  if (cmd === 'serve') {
    const { flags } = parseArgs(argv);
    const home = homeFromFlags(flags);
    const env = loadHomeEnv(home);
    if (env.error) console.error('[agent-hub] env 读取失败: ' + env.error);
    else if (env.loaded.length > 0) console.log('[agent-hub] env: 已加载 ' + env.loaded.join(', ') + '（' + env.path + '）');
    const cfg = loadConfig(home);
    if (flags.port) cfg.port = Number(flags.port);

    // 引导：保证有一个 human Agent（CLI 与人工回复的身份）
    if (!resolveAgent(cfg, 'human')) {
      cfg.agents.push(makeAgent({ id: 'human', runtime: 'human', displayName: '人类观察员', wakeMode: 'manual', skills: ['审批', '转发'] }));
    }
    saveConfig(cfg);

    const store = new Store(join(home, 'hub.db'));
    const waker = new Waker();
    // 事件广播：落审计表 + 推 SSE 客户端 + 通知 Quorum
    const sseClients = new Set<import('node:http').ServerResponse>();
    let quorum: Quorum | undefined;
    const broadcast: EventSink = (kind, threadId, agentId, detail) => {
      const ev = store.insertEvent(kind, threadId, agentId, detail);
      const payload = 'data: ' + JSON.stringify(ev) + '\n\n';
      for (const res of sseClients) {
        // 已断开但 close 事件还没到的连接先摘掉，避免 Set 里累积死连接。
        if (res.writableEnded || res.destroyed) { sseClients.delete(res); continue; }
        try { res.write(payload); } catch { sseClients.delete(res); }
      }
      quorum?.onEvent(kind, agentId, detail);
    };
    const router = new Router(cfg, store, waker, broadcast);
    const orchestrator = new Orchestrator({ home, getConfig: () => services.cfg, store, router, waker, emit: broadcast });
    const services: HubServices = { cfg, store, router, waker, orchestrator, quorum: undefined as unknown as Quorum };
    quorum = new Quorum({
      home,
      getConfig: () => services.cfg,
      store,
      router,
      waker,
      emit: broadcast,
    });
    services.quorum = quorum;
    const { server } = createHttpServer(services, broadcast, sseClients);

    await new Promise<void>((resolve) => server.listen(cfg.port, cfg.host, resolve));
    quorum.start();
    console.log('[agent-hub] v' + HUB_VERSION + ' Hub 已启动: http://' + cfg.host + ':' + cfg.port);
    console.log('[agent-hub] home=' + home + '  agents=' + cfg.agents.length);
    console.log('[agent-hub] Quorum: ' + (cfg.quorum.enabled ? '已启用（' + cfg.quorum.agentId + ' / ' + cfg.quorum.mode + '）' : '未启用'));
    console.log('[agent-hub] 日志: agent-hub log --follow   群聊: agent-hub chat   急停: agent-hub stop');

    const shutdown = () => {
      console.log('\n[agent-hub] 正在退出…');
      quorum?.stop();
      waker.stopAll();
      server.close();
      store.close();
      process.exit(0);
    };
    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);
    return 0;
  }

  try {
    return await runCli(argv);
  } catch (err) {
    console.error('错误: ' + String(err instanceof Error ? err.message : err));
    return 1;
  }
}

const code = await main();
const cmd0 = process.argv[2] ?? 'help';
if (cmd0 !== 'serve' && cmd0 !== 'mcp') process.exit(code);
