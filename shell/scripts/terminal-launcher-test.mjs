#!/usr/bin/env node
import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  posixQuote,
  isAllowedDesktopDeepLink,
  writeLauncherScript,
} from '../dist-electron/main/terminal-session-launcher.js';

assert.equal(isAllowedDesktopDeepLink('codex://threads/0197a1bc-2222-7333'), true);
assert.equal(isAllowedDesktopDeepLink('dsh://open'), true);
assert.equal(isAllowedDesktopDeepLink('file:///System/Applications/Calculator.app'), false);
assert.equal(isAllowedDesktopDeepLink('codex://threads/../../etc/passwd'), false);
assert.equal(isAllowedDesktopDeepLink('codex://threads/.bad'), false);
assert.equal(isAllowedDesktopDeepLink('codex://threads/' + 'a'.repeat(128)), true);
assert.equal(isAllowedDesktopDeepLink('codex://threads/' + 'a'.repeat(129)), false);
assert.equal(isAllowedDesktopDeepLink('dsh://open\n'), false);

assert.equal(posixQuote(''), "''");
assert.equal(posixQuote('/tmp/plain'), "'/tmp/plain'");
const quoted = posixQuote(`/tmp/ws 'quote' $(uname)`);
assert.equal(quoted, `'/tmp/ws '\\''quote'\\'' $(uname)'`);

const home = mkdtempSync(join(tmpdir(), 'quorum-shell-launcher-'));
try {
  const spec = {
    cwd: '/tmp',
    command: 'claude',
    args: ['--resume', 'sess_1'],
    title: 'Quorum',
  };
  const file = writeLauncherScript(home, 'thr_test', spec);
  assert.equal(file, join(home, 'launchers', 'attach-thr_test.command'));
  assert.equal(statSync(file).mode & 0o777, 0o700);
  const script = readFileSync(file, 'utf8');
  assert.match(script, /^#!\/bin\/zsh -l\n/);
  assert.ok(script.includes("cd '/tmp' || exit 1"));
  assert.ok(script.includes("exec 'claude' '--resume' 'sess_1'"));
  assert.ok(script.includes('# Quorum'));

  chmodSync(file, 0o644);
  writeFileSync(file, 'stale');
  assert.equal(writeLauncherScript(home, 'thr_test', spec), file);
  assert.equal(statSync(file).mode & 0o777, 0o700);

  const traversal = writeLauncherScript(home, '../escape', {
    cwd: '/tmp',
    command: 'claude',
    args: [],
  });
  assert.equal(traversal, join(home, 'launchers', 'attach-.._escape.command'));
  assert.ok(readFileSync(traversal, 'utf8').startsWith('#!/bin/zsh -l\n'));

  const injectedTitle = writeLauncherScript(home, 'title', {cwd: '/tmp', command: 'claude', args: [], title: 'Quorum\ntouch /tmp/quorum-title-injected'});
  const titleScript = readFileSync(injectedTitle, 'utf8');
  assert.ok(titleScript.includes('# Quorum touch /tmp/quorum-title-injected'));
  assert.ok(!titleScript.includes('\ntouch /tmp/quorum-title-injected'));

  const linkedHome = mkdtempSync(join(tmpdir(), 'quorum-shell-launcher-link-'));
  try {
    const realDir = join(linkedHome, 'real');
    mkdirSync(realDir);
    symlinkSync(realDir, join(linkedHome, 'launchers'), 'dir');
    assert.throws(() => writeLauncherScript(linkedHome, 'symlink', {cwd: '/tmp', command: 'claude', args: []}), /符号链接/);
  } finally {
    rmSync(linkedHome, {recursive: true, force: true});
  }
} finally {
  rmSync(home, { recursive: true, force: true });
}
console.log('Task 7 shell launcher & deep-link guard checks passed');
