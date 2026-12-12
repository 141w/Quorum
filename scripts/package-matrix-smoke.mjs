#!/usr/bin/env node
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

const run = (platform) => spawnSync(process.execPath, ['shell/scripts/package-app.cjs', '--check'], {
  encoding: 'utf8',
  env: { ...process.env, ...(platform ? { QUORUM_PACKAGE_PLATFORM: platform } : {}) },
});

const host = run();
assert.equal(host.status, 0, host.stderr || host.stdout);
const h = JSON.parse(host.stdout);
assert.equal(h.mode, 'package-check');
assert.equal(h.platform, process.platform);
assert.equal(h.supported, process.platform === 'darwin');
assert.equal(h.missing.length, 0, JSON.stringify(h.missing));
assert.match(h.electronVersion, /^\d+\.\d+\.\d+/);
console.log('PASS 本机预检通过并报告平台/Electron 版本');

for (const platform of ['linux', 'win32']) {
  const r = run(platform);
  assert.equal(r.status, 0, r.stderr || r.stdout);
  const j = JSON.parse(r.stdout);
  assert.equal(j.platform, platform);
  assert.equal(j.supported, false);
  assert.equal(j.missing.length, 0);
  assert.match(j.note, /排期/);
}
console.log('PASS 模拟 Linux/Windows 预检通过但标记 unsupported');

console.log('package-matrix-smoke: all passed');
