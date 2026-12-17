import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {canonicalRuntime, buildDesktopDeepLink, encodeDshCwdDir, isDesktopSessionLocked, isSafeProviderSessionId} from '../dist/desktop-runtime.js';
import {extractProviderSessionId, buildHeadlessResumeArgs} from '../dist/session-extract.js';

assert.equal(canonicalRuntime('dsh-desktop'), 'dsh');
assert.equal(canonicalRuntime('codex-desktop'), 'codex');
assert.equal(buildDesktopDeepLink('codex-desktop', '0197a1bc-2222-7333-8444-555555555555'), 'codex://threads/0197a1bc-2222-7333-8444-555555555555');
assert.equal(buildDesktopDeepLink('codex-desktop', '--evil'), null);
assert.equal(isSafeProviderSessionId('session-123'), true);
assert.equal(isSafeProviderSessionId('../etc/passwd'), false);
assert.equal(encodeDshCwdDir('/Users/demo/project'), '--Users-demo-project--');

const dsh = {runtime:'dsh', wake:{command:'dsh', args:['--profile','headless','--json','-'], stdinPrompt:true, parse:'jsonl'}};
const stdout = '{"type":"session","id":"session-09542ec3-d0e0-44e1-a6f9-122915138a55"}\n{"type":"assistant/message","seq":5,"data":{"message":{"content":[{"type":"text","text":"ok"}]}}}';
assert.equal(extractProviderSessionId(dsh, stdout), 'session-09542ec3-d0e0-44e1-a6f9-122915138a55');
assert.deepEqual(buildHeadlessResumeArgs(dsh, 'session-abc'), ['--profile','headless','--json','--session-id','session-abc','-']);
assert.equal(isDesktopSessionLocked('dsh-desktop', '/Users/demo/project', 'session-abc').locked, false);
console.log('hybrid-desktop-sync-test: all passed');