#!/usr/bin/env node
/**
 * Headless HubClient 冒烟：不打开 Electron，验证地址/token 解析与 REST/SSE 重放。
 * 用法：npm run hub-smoke
 */
const { HubClient } = require('../dist-electron/main/hub-client.js');

const events = [];
const client = new HubClient({
  onEvent: (ev) => events.push(ev),
  onStatus: () => {},
});

client.start();

setTimeout(async () => {
  const snap = await client.snapshot();
  await new Promise((r) => setTimeout(r, 500));
  const report = {
    hub: snap.hub,
    agents: snap.agents.length,
    threads: snap.threads.length,
    groupMessages: snap.groupMessages.length,
    snapshotEvents: snap.events.length,
    replayedEvents: events.length,
  };
  console.log(JSON.stringify(report, null, 2));
  client.stop();
  process.exit(snap.hub.online ? 0 : 1);
}, 1500);
