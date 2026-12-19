import assert from 'node:assert/strict';
import {existsSync, mkdtempSync, rmSync, mkdirSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {canonicalRuntime, buildDesktopDeepLink, encodeDshCwdDir, isDesktopSessionLocked, isSafeProviderSessionId, resolveBundledDesktopCli} from '../dist/desktop-runtime.js';
import {extractProviderSessionId, buildHeadlessResumeArgs} from '../dist/session-extract.js';

assert.equal(canonicalRuntime('dsh-desktop'), 'dsh');
assert.equal(canonicalRuntime('codex-desktop'), 'codex');
assert.equal(buildDesktopDeepLink('codex-desktop', '0197a1bc-2222-7333-8444-555555555555'), 'codex://threads/0197a1bc-2222-7333-8444-555555555555');
assert.equal(buildDesktopDeepLink('codex-desktop', '--evil'), null);
assert.equal(isSafeProviderSessionId('session-123'), true);
assert.equal(isSafeProviderSessionId('../etc/passwd'), false);
assert.equal(isSafeProviderSessionId('session-..'), false);
assert.equal(isSafeProviderSessionId('session-.'), false);
assert.equal(encodeDshCwdDir('/Users/demo/project'), '--Users-demo-project--');

const dsh = {runtime:'dsh', wake:{command:'dsh', args:['--profile','headless','--json','-'], stdinPrompt:true, parse:'jsonl'}};
const stdout = '{"type":"session","id":"session-09542ec3-d0e0-44e1-a6f9-122915138a55"}\n{"type":"assistant/message","seq":5,"data":{"message":{"content":[{"type":"text","text":"ok"}]}}}';
assert.equal(extractProviderSessionId(dsh, stdout), 'session-09542ec3-d0e0-44e1-a6f9-122915138a55');
assert.deepEqual(buildHeadlessResumeArgs(dsh, 'session-abc'), ['--profile','headless','--json','--session-id','session-abc']);
assert.equal(isDesktopSessionLocked('dsh-desktop', '/Users/demo/project', 'session-abc', {dshHome: join(tmpdir(), 'quorum-no-such-dsh-home')}).locked, false);
console.log('hybrid-desktop-sync-test: all passed');
// HIGH fix regressions
{
  const {Store} = await import('../dist/store.js');
  const {defaultConfig, makeAgent} = await import('../dist/config.js');
  const {Router} = await import('../dist/router.js');
  const home = mkdtempSync(join(tmpdir(), 'quorum-high-fix-'));
  try {
    const store = new Store(join(home, 'hub.db'));
    const now = new Date().toISOString();
    store.insertThread({id:'thr_ws_a1',fromAgent:'human',toAgent:'a',title:'a',status:'completed',hop:1,tokensUsed:0,resolution:'',createdAt:now,updatedAt:now,workspaceId:'ws_a'});
    store.insertThread({id:'thr_ws_b1',fromAgent:'human',toAgent:'b',title:'b',status:'completed',hop:1,tokensUsed:0,resolution:'',createdAt:now,updatedAt:now,workspaceId:'ws_b'});
    assert.deepEqual(store.listWorkspaceThreads('ws_a').map(t=>t.id), ['thr_ws_a1']);
    const manual = makeAgent({id:'dsh-desktop',runtime:'dsh-desktop',wakeMode:'manual'});
    assert.equal(manual.wakeMode, 'manual');
    const legacy = makeAgent({id:'dsh-desktop',runtime:'dsh-desktop',wakeMode:'manual'}, {legacyDshMigration:true});
    // 两个分支都确定性覆盖：不依赖本机是否装了 DeepSeek Harness.app。
    const savedProbe = process.env.QUORUM_DESKTOP_CLI_PROBE;
    process.env.QUORUM_DESKTOP_CLI_PROBE = '0';
    assert.equal(makeAgent({id:'dsh-desktop',runtime:'dsh-desktop',wakeMode:'manual'}, {legacyDshMigration:true}).wakeMode, 'manual');
    process.env.QUORUM_DESKTOP_CLI_PROBE = '1';
    assert.equal(makeAgent({id:'dsh-desktop',runtime:'dsh-desktop',wakeMode:'manual'}, {legacyDshMigration:true}).wakeMode, 'manual');
    assert.equal(makeAgent({id:'dsh-desktop',runtime:'dsh-desktop',wakeMode:'manual',dispatchable:false}, {legacyDshMigration:true}).dispatchable, false);
    if (savedProbe === undefined) delete process.env.QUORUM_DESKTOP_CLI_PROBE; else process.env.QUORUM_DESKTOP_CLI_PROBE = savedProbe;
    assert.equal(legacy.wakeMode, 'manual');
    const cfg = defaultConfig(home);
    cfg.limits = {...cfg.limits, maxHops: 1, ratePerMin: 100};
    const human = makeAgent({id:'human',runtime:'human',wakeMode:'manual',role:'human'});
    const worker = makeAgent({id:'hop-worker',runtime:'generic',wakeMode:'consult',wake:{command:'node',args:[],stdinPrompt:true,parse:'raw'}});
    cfg.agents = [human, worker];
    store.insertThread({id:'thr_hop',fromAgent:'human',toAgent:'hop-worker',title:'hop',status:'working',hop:1,tokensUsed:0,resolution:'',createdAt:now,updatedAt:now,workspaceId:'ws_hop',cwd:home});
    const fakeWaker = {activeCount:()=>0, run: async ()=>({ok:true,text:'ok',timedOut:false,exitCode:0,elapsedMs:1,stderrTail:'',tokensEstimated:1})};
    const router = new Router(cfg, store, fakeWaker, ()=>{});
    await router.ask(human, {to:'hop-worker', question:'again', threadId:'thr_hop', wait:true});
    assert.equal(store.getThread('thr_hop').hop, 1);
    assert.equal(store.getThread('thr_hop').status, 'completed');
    assert.equal(store.getThread('thr_hop').cwd, home);
    assert.equal(encodeDshCwdDir('/Users/demo/My Project'), '--Users-demo-My~0020Project--');
    const lockHome = join(home, 'dsh-home');
    mkdirSync(join(lockHome, 'sessions', '--Users-demo-My~0020Project--', 'session-abc'), {recursive:true});
    writeFileSync(join(lockHome, 'sessions', '--Users-demo-My~0020Project--', 'session-abc', 'session.lock'), '');
    assert.equal(isDesktopSessionLocked('dsh', '/Users/demo/My Project', 'session-abc', {dshHome: lockHome}).locked, true);
    store.close();
  } finally { rmSync(home, {recursive:true, force:true}); }
}
console.log('hybrid-desktop-sync-test: HIGH fix regressions passed');
