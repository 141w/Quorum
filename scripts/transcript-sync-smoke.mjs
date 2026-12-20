#!/usr/bin/env node
/**
 * 本机 ledger 同步冒烟：临时 home 造 DSH zstd 与 Claude jsonl，验证增量游标与落库字段。
 * 运行：node scripts/transcript-sync-smoke.mjs（先 npm run build）
 */
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { zstdCompressSync } from 'node:zlib';

const ROOT = fileURLToPath(new URL('..', import.meta.url)).replace(/\/$/, '');
let failures = 0;
function check(name, cond, extra) {
  console.log((cond ? '  PASS ' : '  FAIL ') + name);
  if (!cond) { failures++; if (extra !== undefined) console.log('        -> ' + JSON.stringify(extra).slice(0, 400)); }
}


function dshRecord(type, seq, time, content, assistant = false) {
  return assistant
    ? JSON.stringify({ type, seq, time, data: { message: { role: 'assistant', content } } })
    : JSON.stringify({ type, seq, time, data: { content } });
}

function jsonl(records) { return records.map((r) => JSON.stringify(r)).join('\n') + '\n'; }

async function main() {
  const HOME = mkdtempSync(join(tmpdir(), 'transcript-sync-smoke-'));
  try {
    const { TranscriptSyncer, encodeClaudeCwd, encodeDshCwd } = await import(join(ROOT, 'dist', 'transcript-sync.js'));
    const { Store } = await import(join(ROOT, 'dist', 'store.js'));
    const store = new Store(join(HOME, 'hub.db'));
    const dshHome = join(HOME, '.dsh');
    const claudeHome = join(HOME, '.claude');
    const workspace = join(HOME, 'workspace');
    mkdirSync(workspace, { recursive: true });

    console.log('1) 造 DSH zstd fixture（session-<id> 与裸 id 两种目录）');
    const t1 = Date.parse('2026-01-01T00:00:01.000Z');
    const dshDir = join(dshHome, 'sessions', encodeDshCwd(workspace), 'session-session-dsh-1');
    mkdirSync(dshDir, { recursive: true });
    const dshLines = [
      JSON.stringify({ type: 'session', id: 'session-dsh-1', cwd: workspace, createdAt: new Date(t1).toISOString() }),
      dshRecord('user/message', 1, t1, [{ type: 'text', text: 'hello dsh' }]),
      dshRecord('assistant/message', 2, t1 + 1, [{ type: 'reasoning', text: 'internal' }, { type: 'tool-call', id: 'c1', name: 'Read' }], true),
      dshRecord('assistant/message', 3, t1 + 2, [{ type: 'text', text: 'answer dsh' }], true),
    ].join('\n') + '\n';
    writeFileSync(join(dshDir, 'session.v4.jsonl.zstd'), zstdCompressSync(Buffer.from(dshLines, 'utf8')));

    const bareDir = join(dshHome, 'sessions', encodeDshCwd(workspace), 'bare-dsh');
    mkdirSync(bareDir, { recursive: true });
    const bareLines = [
      JSON.stringify({ type: 'session', id: 'bare-dsh', cwd: workspace, createdAt: new Date(t1).toISOString() }),
      dshRecord('user/message', 1, t1, [{ type: 'text', text: 'hello bare' }]),
      dshRecord('assistant/message', 2, t1 + 1, [{ type: 'text', text: 'answer bare' }], true),
    ].join('\n') + '\n';
    writeFileSync(join(bareDir, 'session.v4.jsonl.zstd'), zstdCompressSync(Buffer.from(bareLines, 'utf8')));

    console.log('2) 造 Claude jsonl fixture（过滤 meta / tool_result / tool_use）');
    const claudeDir = '-' + workspace.replace(/^\/+|\/+$/g, '').replace(/[\s/]+/g, '-');
    const claudeSession = join(claudeHome, 'projects', claudeDir, 'session-claude-1.jsonl');
    mkdirSync(join(claudeHome, 'projects', claudeDir), { recursive: true });
    const stamp = '2026-01-02T00:00:01.000Z';
    writeFileSync(claudeSession, jsonl([
      { type: 'queue-operation', operation: 'enqueue', timestamp: stamp },
      { type: 'user', uuid: 'u1', timestamp: stamp, message: { role: 'user', content: 'hello claude' } },
      { type: 'assistant', uuid: 'a1', timestamp: stamp, message: { role: 'assistant', content: [{ type: 'thinking', thinking: 'hidden' }, { type: 'tool_use', id: 'c2', name: 'Bash', input: {} }] } },
      { type: 'assistant', uuid: 'a2', timestamp: stamp, message: { role: 'assistant', content: [{ type: 'text', text: 'answer claude' }] } },
      { type: 'user', uuid: 'u2', timestamp: stamp, isMeta: true, message: { role: 'user', content: 'meta skip' } },
      { type: 'user', uuid: 'u3', timestamp: stamp, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'c2', content: 'tool noise' }] } },
    ]));

    console.log('3) 三个线程跑增量同步');
    const base = { status: 'working', hop: 1, tokensUsed: 0, resolution: '', createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' };
    for (const t of [
      { ...base, id: 'thr_dsh', fromAgent: 'human', toAgent: 'dsh-agent', title: 'dsh', sessionId: 'session-dsh-1' },
      { ...base, id: 'thr_dsh_bare', fromAgent: 'human', toAgent: 'dsh-agent', title: 'bare', sessionId: 'bare-dsh' },
      { ...base, id: 'thr_claude', fromAgent: 'human', toAgent: 'claude-agent', title: 'claude', sessionId: 'session-claude-1' },
    ]) store.insertThread(t);
    const allMsgs = () => [...store.listMessages('thr_dsh'), ...store.listMessages('thr_dsh_bare'), ...store.listMessages('thr_claude')];
    const cfg = {
      home: HOME,
      agents: [
        { id: 'dsh-agent', runtime: 'dsh', cwd: workspace },
        { id: 'claude-agent', runtime: 'claude', cwd: workspace },
      ],
    };
    const syncer = new TranscriptSyncer(store, () => cfg, () => 7676, { dshHome, claudeHome });

    const r1 = syncer.syncThreadNow('thr_dsh');
    check('DSH 首轮插入 2 条', r1.inserted === 2, r1);
    check('DSH cursor 落在 seq:3', store.getThread('thr_dsh').syncCursor === 'seq:3', store.getThread('thr_dsh').syncCursor);
    check('DSH 第二轮不重复', syncer.syncThreadNow('thr_dsh').inserted === 0);

    const r2 = syncer.syncThreadNow('thr_dsh_bare');
    check('裸 id 目录也能同步', r2.inserted === 2 && store.getThread('thr_dsh_bare').syncCursor === 'seq:2', r2);

    const r3 = syncer.syncThreadNow('thr_claude');
    const claudeCursor = store.getThread('thr_claude').syncCursor;
    check('Claude 首轮插入 2 条', r3.inserted === 2, r3);
    check('Claude cursor 是 offset:', typeof claudeCursor === 'string' && claudeCursor.startsWith('offset:'), claudeCursor);
    check('Claude 第二轮不重复', syncer.syncThreadNow('thr_claude').inserted === 0);

    console.log('4) 校验落库字段');
    const dshMsgs = store.listMessages('thr_dsh');
    const claudeMsgs = store.listMessages('thr_claude');
    check('DSH externalId 带 sessionId + seq', dshMsgs.map((m) => m.externalId).join(',') === 'dsh:session-dsh-1:seq:1,dsh:session-dsh-1:seq:3', dshMsgs.map((m) => m.externalId));
    check('裸 id 会话 externalId 不串号', allMsgs().some((m) => m.externalId === 'dsh:bare-dsh:seq:1'), allMsgs().map((m) => m.externalId));
    check('Claude externalId 带 sessionId + 内容哈希', claudeMsgs.every((m) => m.externalId.startsWith('claude:session-claude-1:')), claudeMsgs.map((m) => m.externalId));
    check('source 统一为 ledger-sync', allMsgs().every((m) => m.source === 'ledger-sync'));
    check('用户/助手映射正确', allMsgs().every((m) => m.type === 'question' ? (m.from === 'human' && Array.isArray(m.to) && m.to[0] !== 'human') : (m.from !== 'human' && m.to.join() === 'human')), allMsgs().map((m) => ({ from: m.from, to: m.to, type: m.type })));
    check('status 分别 delivered/answered', allMsgs().every((m) => m.status === (m.type === 'question' ? 'delivered' : 'answered')));
    check('不引入 tool 噪声', !allMsgs().some((m) => /internal|hidden|tool noise|Bash|Read/.test(m.text)), allMsgs().map((m) => m.text));
    check('共 6 条外部消息', allMsgs().length === 6, allMsgs().length);

    console.log('5) 解压后账本上限');
    const hugeDir = join(dshHome, 'sessions', encodeDshCwd(workspace), 'session-huge');
    mkdirSync(hugeDir, { recursive: true });
    const hugeCompressed = zstdCompressSync(Buffer.alloc(65 * 1024 * 1024, 0x20));
    const hugePath = join(hugeDir, 'session.v4.jsonl.zstd');
    writeFileSync(hugePath, hugeCompressed);
    store.insertThread({ ...base, id: 'thr_huge', fromAgent: 'human', toAgent: 'dsh-agent', title: 'huge', sessionId: 'huge' });
    const hugeResult = syncer.syncThreadNow('thr_huge');
    check('压缩文件很小也按解压后大小暂缓', hugeCompressed.length < 16 * 1024 * 1024 && hugeResult.deferred === true && hugeResult.inserted === 0, hugeResult);

    console.log('6) handoff 与无 runtime hint 的发现策略');
    store.insertThread({ ...base, id: 'thr_handoff', fromAgent: 'human', toAgent: 'dsh-agent', title: 'handoff', sessionId: 'session-dsh-1' });
    store.updateThread('thr_handoff', { handoffAt: new Date().toISOString() });
    const handoffResult = syncer.syncThreadNow('thr_handoff');
    check('handoffAt 非 null 时直接返回且不写消息', handoffResult.inserted === 0 && handoffResult.matched === false && store.listMessages('thr_handoff').length === 0, handoffResult);

    const discoveredAt = Date.now();
    store.insertThread({ ...base, id: 'thr/no-hint', fromAgent: 'human', toAgent: 'unknown-agent', title: 'no hint', cwd: workspace, attachedAt: new Date(discoveredAt).toISOString() });
    const noHintDshDir = join(dshHome, 'sessions', encodeDshCwd(workspace), 'session-dsh-no-hint');
    mkdirSync(noHintDshDir, { recursive: true });
    const noHintDshPath = join(noHintDshDir, 'session.v4.jsonl.zstd');
    writeFileSync(noHintDshPath, zstdCompressSync(Buffer.from(dshRecord('user/message', 1, discoveredAt, [{ type: 'text', text: 'dsh old' }]) + '\n')));
    const noHintClaudeDir = join(claudeHome, 'projects', encodeClaudeCwd(workspace));
    mkdirSync(noHintClaudeDir, { recursive: true });
    const noHintClaudePath = join(noHintClaudeDir, 'claude-no-hint.jsonl');
    writeFileSync(noHintClaudePath, jsonl([{ type: 'user', uuid: 'no-hint', timestamp: new Date(discoveredAt).toISOString(), message: { role: 'user', content: 'claude new' } }]));
    utimesSync(noHintDshPath, new Date(discoveredAt + 100), new Date(discoveredAt + 100));
    utimesSync(noHintClaudePath, new Date(discoveredAt + 1_000), new Date(discoveredAt + 1_000));
    const noHintResult = syncer.syncThreadNow('thr/no-hint');
    check('无 runtime hint 时按 mtime 选择最新会话', noHintResult.sessionId === 'claude-no-hint' && noHintResult.inserted === 1, noHintResult);

    console.log('7) DSH 非数字 seq 与畸形尾行安全游标');
    const mixedDir = join(dshHome, 'sessions', encodeDshCwd(workspace), 'session-mixed-seq');
    mkdirSync(mixedDir, { recursive: true });
    const mixedPath = join(mixedDir, 'session.v4.jsonl.zstd');
    const mixedLines = [
      dshRecord('user/message', 1, t1, [{ type: 'text', text: 'before invalid seq' }]),
      dshRecord('user/message', 'not-a-number', t1 + 1, [{ type: 'text', text: 'string seq fallback' }]),
      dshRecord('assistant/message', [9], t1 + 2, [{ type: 'text', text: 'array seq fallback' }], true),
    ];
    writeFileSync(mixedPath, zstdCompressSync(Buffer.from(mixedLines.join('\n') + '\n' + '{"type":"user/message","seq":2', 'utf8')));
    store.insertThread({ ...base, id: 'thr_dsh_mixed', fromAgent: 'human', toAgent: 'dsh-agent', title: 'mixed seq', sessionId: 'mixed-seq' });
    const mixedResult = syncer.syncThreadNow('thr_dsh_mixed');
    check('非数字 seq 消息仍导入且畸形尾行不越过', mixedResult.inserted === 3 && store.getThread('thr_dsh_mixed').syncCursor === 'seq:1', mixedResult);
    const mixedBeforeRepair = store.listMessages('thr_dsh_mixed');
    check('非数字 seq 使用稳定 raw externalId', mixedBeforeRepair.filter((m) => m.externalId.includes(':raw:')).length === 2 && !mixedBeforeRepair.some((m) => m.externalId.endsWith(':seq:9')), mixedBeforeRepair.map((m) => m.externalId));
    check('非数字 seq 首轮不重复', syncer.syncThreadNow('thr_dsh_mixed').inserted === 0);

    const repairedLines = [
      ...mixedLines,
      dshRecord('user/message', 2, t1 + 3, [{ type: 'text', text: 'repaired tail' }]),
      dshRecord('assistant/message', 3, t1 + 4, [{ type: 'text', text: 'after repair' }], true),
    ];
    writeFileSync(mixedPath, zstdCompressSync(Buffer.from(repairedLines.join('\n') + '\n', 'utf8')));
    const repairedResult = syncer.syncThreadNow('thr_dsh_mixed');
    check('尾行补全后安全推进到 seq:3', repairedResult.inserted === 2 && store.getThread('thr_dsh_mixed').syncCursor === 'seq:3', repairedResult);
    check('重放非数字 seq 消息不重复', store.listMessages('thr_dsh_mixed').length === 5, store.listMessages('thr_dsh_mixed').map((m) => m.externalId));
    store.close();
  } finally {
    rmSync(HOME, { recursive: true, force: true });
  }
  console.log(failures === 0 ? '\ntranscript-sync-smoke: 全部通过' : '\ntranscript-sync-smoke: ' + failures + ' 项失败');
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err) => { console.error(err); process.exit(1); });
