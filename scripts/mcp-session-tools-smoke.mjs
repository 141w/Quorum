#!/usr/bin/env node
/**
 * MCP session_bind / session_sync_turn 冒烟：线程自动吸附、会话 ID 写回、幂等回写、权限校验。
 * 运行：node scripts/mcp-session-tools-smoke.mjs（需先 npm run build）
 */
import assert from 'node:assert/strict';
import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url)).replace(/\/$/, '');
const HOME = join(ROOT, '.mcp-session-tools-smoke-home');
rmSync(HOME, { recursive: true, force: true });
mkdirSync(HOME, { recursive: true });

const { Store } = await import(join(ROOT, 'dist', 'store.js'));
const { MCP_TOOLS, callMcpTool } = await import(join(ROOT, 'dist', 'mcp-tools.js'));

let failures = 0;
function check(name, cond, extra) {
  console.log((cond ? '  PASS ' : '  FAIL ') + name);
  if (!cond) { failures++; if (extra !== undefined) console.log('        -> ' + JSON.stringify(extra).slice(0, 300)); }
}

const store = new Store(join(HOME, 'hub.db'));
const now = new Date('2026-12-17T10:00:00.000Z').toISOString();
const agent = {
  id: 'dsh-desktop', runtime: 'dsh', displayName: 'Desktop', cwd: '/tmp/ws-demo', skills: [],
  wakeMode: 'consult', wake: { command: '', args: [], stdinPrompt: true, parse: 'raw' },
  role: 'member', dispatchable: true, token: 'tok-desk', createdAt: now,
};
const ctx = { cfg: { agents: [agent], home: HOME, limits: {} }, store, router: null, orchestrator: null, agent };

try {
  console.log('1) 工具目录');
  const bindDef = MCP_TOOLS.find((t) => t.name === 'session_bind');
  const syncDef = MCP_TOOLS.find((t) => t.name === 'session_sync_turn');
  check('session_bind 已注册且 cap=write', bindDef?.cap === 'write', bindDef);
  check('session_sync_turn 已注册且 cap=submit', syncDef?.cap === 'submit', syncDef);
  check('session_sync_turn 必填 assistant_message',
    JSON.stringify(syncDef?.inputSchema?.required) === '["assistant_message"]', syncDef?.inputSchema);

  console.log('2) session_bind 自动吸附线程');
  store.insertThread({
    id: 'thr_mcp_desk', fromAgent: 'human', toAgent: 'dsh-desktop', title: 'MCP 桌面端协同设计',
    status: 'working', hop: 1, tokensUsed: 0, resolution: '', createdAt: now, updatedAt: now,
    workspaceId: 'ws_demo', cwd: '/tmp/ws-demo',
  });
  store.insertMessage({
    id: 'msg_init_q', threadId: 'thr_mcp_desk', from: 'human', to: ['dsh-desktop'], type: 'question',
    text: '请用桌面端的完整工具帮我排查构建失败原因', context: null, hop: 1, status: 'delivered', createdAt: now,
  });
  store.setActiveAttachedThread('dsh-desktop', 'thr_mcp_desk');
  const bindOut = await callMcpTool(ctx, 'session_bind', { provider_session_id: 'desk-sess-777' });
  check('session_bind 无 thread_id 仍成功', bindOut.isError === undefined, bindOut.text);
  const bind = JSON.parse(bindOut.text);
  check('返回线程/工作区/cwd/sessionId',
    bind.thread_id === 'thr_mcp_desk' && bind.workspace_id === 'ws_demo' &&
    bind.cwd === '/tmp/ws-demo' && bind.sessionId === 'desk-sess-777', bind);
  check('附带 buildHandoff 上下文',
    bind.context?.requirement === '请用桌面端的完整工具帮我排查构建失败原因' &&
    bind.context?.threadRef === '<quorum-thread://thr_mcp_desk>' && bind.context?.threadId === 'thr_mcp_desk', bind.context);
  check('合法 provider_session_id 已写回 thread.sessionId',
    store.getThread('thr_mcp_desk')?.sessionId === 'desk-sess-777');

  console.log('3) 安全与权限');
  const badId = await callMcpTool(ctx, 'session_bind', { provider_session_id: '../bad id' });
  check('非法 provider_session_id 被拒且不覆盖原值',
    badId.isError === true && /provider_session_id/.test(badId.text) &&
    store.getThread('thr_mcp_desk')?.sessionId === 'desk-sess-777', badId.text);
  const outsider = await callMcpTool({ ...ctx, agent: { ...agent, id: 'other-agent' } }, 'session_bind', { thread_id: 'thr_mcp_desk' });
  check('非参与方访问被拒', outsider.isError === true && /无权访问/.test(outsider.text), outsider.text);
  store.insertThread({id: 'thr_agent_to_agent', fromAgent: 'initiator', toAgent: 'dsh-desktop', title: 'agent thread', status: 'working', hop: 1, tokensUsed: 0, resolution: '', createdAt: now, updatedAt: now});
  const initiator = await callMcpTool({ ...ctx, agent: { ...agent, id: 'initiator' } }, 'session_bind', { thread_id: 'thr_agent_to_agent' });
  check('Agent 发起方不能读取接收方 sessionId', initiator.isError === true && /无权访问/.test(initiator.text), initiator.text);
  const wrongWorkspace = await callMcpTool(ctx, 'session_bind', { workspace_id: 'ws_other' });
  check('工作区不匹配不会误绑线程', wrongWorkspace.isError === true, wrongWorkspace.text);

  console.log('4) session_sync_turn 幂等回写');
  const turnArgs = {
    user_message: '顺便把 lint 也修一下',
    assistant_message: '已在桌面端修复构建与 lint，共改动 2 个文件。',
    turn_id: 'turn_01',
  };
  const syncOut = await callMcpTool(ctx, 'session_sync_turn', turnArgs);
  check('session_sync_turn 无 thread_id 仍成功', syncOut.isError === undefined, syncOut.text);
  const msgs = store.listMessages('thr_mcp_desk');
  check('问答两条落库', msgs.length === 3 &&
    msgs[1].text === turnArgs.user_message && msgs[2].text === turnArgs.assistant_message,
    msgs.map((m) => [m.from, m.type, m.text]));
  check('用户消息字段正确',
    msgs[1].from === 'human' && msgs[1].to[0] === 'dsh-desktop' && msgs[1].type === 'question' &&
    msgs[1].status === 'delivered' && msgs[1].hop === 1 && msgs[1].source === 'mcp-sync' &&
    msgs[1].externalId === 'mcp:turn_01:user', msgs[1]);
  check('助手消息字段正确',
    msgs[2].from === 'dsh-desktop' && msgs[2].to[0] === 'human' && msgs[2].type === 'answer' &&
    msgs[2].status === 'answered' && msgs[2].hop === 1 && msgs[2].source === 'mcp-sync' &&
    msgs[2].externalId === 'mcp:turn_01:assistant', msgs[2]);
  check('线程状态置为 completed', store.getThread('thr_mcp_desk')?.status === 'completed');
  const replay = await callMcpTool(ctx, 'session_sync_turn', turnArgs);
  const replayJson = JSON.parse(replay.text);
  check('重复 turn_id 不产生双气泡',
    replay.isError === undefined && replayJson.user_inserted === false && replayJson.assistant_inserted === false &&
    store.listMessages('thr_mcp_desk').length === 3, replay.text);

  console.log('5) session_sync_turn 顺带绑定会话 ID');
  const sync2 = await callMcpTool(ctx, 'session_sync_turn', {
    assistant_message: '第二轮结论', turn_id: 'turn_02', provider_session_id: 'desk-sess-888',
  });
  check('仅助手消息也成功', sync2.isError === undefined && store.listMessages('thr_mcp_desk').length === 4, sync2.text);
  check('sessionId 已更新', store.getThread('thr_mcp_desk')?.sessionId === 'desk-sess-888');
  console.log('6) 显式不存在 thread_id 不回退');
  const missingBind = await callMcpTool(ctx, 'session_bind', { thread_id: 'thr_missing_xyz' });
  check('session_bind 显式 thread_id 不存在时报错', missingBind.isError === true && String(missingBind.text).includes('线程不存在'), missingBind.text);
  const missingSync = await callMcpTool(ctx, 'session_sync_turn', { thread_id: 'thr_missing_xyz', assistant_message: 'x' });
  check('session_sync_turn 显式 thread_id 不存在时报错', missingSync.isError === true && String(missingSync.text).includes('线程不存在'), missingSync.text);
  check('显式不存在不会误写其它线程', store.listMessages('thr_mcp_desk').length === 4);
  console.log('7) 同 turn_id 跨线程不撞主键');
  store.insertThread({id:'thr_mcp_desk2', fromAgent:'human', toAgent:'dsh-desktop', title:'second', status:'working', hop:1, tokensUsed:0, resolution:'', createdAt:now, updatedAt:now, workspaceId:'ws_demo', cwd:'/tmp/ws-demo'});
  const sameTurn = await callMcpTool(ctx, 'session_sync_turn', { thread_id:'thr_mcp_desk2', user_message:'hi2', assistant_message:'yo2', turn_id:'turn_01' });
  const sameJson = JSON.parse(sameTurn.text);
  check('同 turn_id 跨线程不撞主键', sameTurn.isError === undefined && sameJson.user_inserted === true && sameJson.assistant_inserted === true && store.listMessages('thr_mcp_desk2').length === 2, sameTurn.text);

  console.log('8) 非人类发起方保留线程参与方与 hop');
  store.insertThread({id:'thr_quorum_sync',fromAgent:'quorum',toAgent:'dsh-desktop',title:'quorum sync',status:'working',hop:3,tokensUsed:0,resolution:'',createdAt:now,updatedAt:now});
  const quorumSync = await callMcpTool(ctx, 'session_sync_turn', {thread_id:'thr_quorum_sync',user_message:'quorum question',assistant_message:'desktop answer',turn_id:'quorum_turn'});
  const quorumMessages = store.listMessages('thr_quorum_sync');
  check('quorum 线程问答参与方正确', quorumSync.isError === undefined && quorumMessages.length === 2 &&
    quorumMessages[0].from === 'quorum' && quorumMessages[0].to[0] === 'dsh-desktop' &&
    quorumMessages[1].from === 'dsh-desktop' && quorumMessages[1].to[0] === 'quorum', quorumMessages);
  check('问答使用线程 hop', quorumMessages.every((m) => m.hop === 3), quorumMessages.map((m) => m.hop));

  console.log('9) 无 turn_id 仍按内容幂等');
  store.insertThread({id:'thr_auto_sync',fromAgent:'human',toAgent:'dsh-desktop',title:'auto sync',status:'working',hop:1,tokensUsed:0,resolution:'',createdAt:now,updatedAt:now});
  const autoArgs = {thread_id:'thr_auto_sync',user_message:'same question',assistant_message:'same answer'};
  const autoFirst = await callMcpTool(ctx, 'session_sync_turn', autoArgs);
  const autoReplay = await callMcpTool(ctx, 'session_sync_turn', autoArgs);
  const autoReplayJson = JSON.parse(autoReplay.text);
  check('无 turn_id 重放不重复写入', autoFirst.isError === undefined && autoReplay.isError === undefined &&
    autoReplayJson.user_inserted === false && autoReplayJson.assistant_inserted === false && store.listMessages('thr_auto_sync').length === 2, autoReplay.text);

  console.log('10) session_bind / session_sync_turn 失败回滚');
  const beforeBindSession = store.getThread('thr_mcp_desk').sessionId;
  const originalListMessages = store.listMessages;
  store.listMessages = () => { throw new Error('injected handoff failure'); };
  const bindFailure = await callMcpTool(ctx, 'session_bind', {thread_id:'thr_mcp_desk',provider_session_id:'sess_bind_rollback'});
  store.listMessages = originalListMessages;
  check('handoff 失败不写 sessionId', bindFailure.isError === true && store.getThread('thr_mcp_desk').sessionId === beforeBindSession, bindFailure.text);

  const beforeSyncSession = store.getThread('thr_mcp_desk').sessionId;
  const beforeSyncCount = store.listMessages('thr_mcp_desk').length;
  const originalInsertSyncedMessage = store.insertSyncedMessage;
  store.insertSyncedMessage = (message) => {
    if (message.type === 'answer') throw new Error('injected answer failure');
    return originalInsertSyncedMessage.call(store, message);
  };
  const syncFailure = await callMcpTool(ctx, 'session_sync_turn', {
    thread_id:'thr_mcp_desk',user_message:'rollback question',assistant_message:'rollback answer',
    turn_id:'rollback_turn',provider_session_id:'sess_sync_rollback',
  });
  store.insertSyncedMessage = originalInsertSyncedMessage;
  check('部分写入失败时 sessionId 与消息一起回滚', syncFailure.isError === true &&
    store.getThread('thr_mcp_desk').sessionId === beforeSyncSession && store.listMessages('thr_mcp_desk').length === beforeSyncCount &&
    !store.listMessages('thr_mcp_desk').some((m) => m.text === 'rollback question'), syncFailure.text);
} finally {
  store.close();
}

console.log(failures === 0 ? '\nmcp-session-tools-smoke: 全部通过' : '\nmcp-session-tools-smoke: ' + failures + ' 项失败');
process.exit(failures === 0 ? 0 : 1);
