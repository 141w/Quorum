#!/usr/bin/env node
'use strict';

const assert = require('node:assert/strict');
const Module = require('node:module');
const { promisify } = require('node:util');
const childProcess = require('node:child_process');
const { join } = require('node:path');

const fakeExecFile = () => { throw new Error('unexpected execFile call'); };
fakeExecFile[promisify.custom] = async () => ({ stdout: '' });
const fakeElectron = {
  app: { focus() {} },
  BrowserWindow: class {},
  screen: { on() {}, off() {} },
  systemPreferences: { isTrustedAccessibilityClient: () => true },
};

const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === 'electron') return fakeElectron;
  if (request === 'node:child_process') return { ...childProcess, execFile: fakeExecFile };
  return originalLoad.call(this, request, parent, isMain);
};

let DesktopPaneHost;
try {
  ({ DesktopPaneHost } = require(join(__dirname, '..', 'dist-electron', 'main', 'desktop-pane.js')));
} finally {
  Module._load = originalLoad;
}

function makeHost() {
  const win = {
    isDestroyed: () => false,
    setVisibleOnAllWorkspaces() {},
    getContentBounds: () => ({ x: 0, y: 0, width: 800, height: 600 }),
    on() {},
    off() {},
    focus() {},
    show() {},
  };
  return new DesktopPaneHost(win, () => {});
}

const specA = { appName: 'Warp', processName: 'Warp', bundleId: 'dev.warp' };
const specB = { appName: 'Terminal', processName: 'Terminal', bundleId: 'com.apple.Terminal' };
const originalRect = { x: 11, y: 22, width: 333, height: 444 };
const slotRect = { x: 10, y: 20, width: 300, height: 200 };
const tick = () => new Promise((resolve) => setImmediate(resolve));

let failures = 0;
async function test(name, fn) {
  try {
    await fn();
    console.log('  PASS ' + name);
  } catch (err) {
    failures++;
    console.log('  FAIL ' + name + ' — ' + String((err && err.stack) || err));
  }
}

(async () => {
  await test('resolveProcess 优先选择启动后新出现的 PID', async () => {
    const host = makeHost();
    host.runAppleScript = async (lines) => {
      assert.match(lines.join('\n'), /count of windows/);
      return '101\n202\n';
    };
    assert.equal(await host.resolveProcess('Warp', new Set([202])), 202);
  });

  await test('waitForWindow 校验解析出的同一个 PID', async () => {
    const host = makeHost();
    host.listProcessPids = async () => new Set();
    host.resolveProcess = async () => 202;
    const checked = [];
    host.hasWindow = async (target) => {
      checked.push(target);
      return target === 202 ? 'OK' : 'NO_WINDOW';
    };
    assert.equal(await host.waitForWindow('Warp'), 202);
    assert.deepEqual(checked, [202]);
  });

  await test('waitForWindow 等新 PID 出现窗口，不提前回退旧实例', async () => {
    const host = makeHost();
    let checks = 0;
    host.listProcessPids = async () => new Set([101, 202]);
    host.resolveProcess = async () => { throw new Error('must not fall back to the old process'); };
    host.hasWindow = async (pid) => {
      assert.equal(pid, 202);
      checks++;
      return checks === 1 ? 'NO_WINDOW' : 'OK';
    };
    assert.equal(await host.waitForWindow('Warp', new Set([101])), 202);
    assert.equal(checks, 2);
  });

  await test('openWithSpec 把启动前 PID 集合交给窗口等待', async () => {
    const host = makeHost();
    const before = new Set([101]);
    let waitedWith;
    host.listProcessPids = async (name) => {
      assert.equal(name, specA.processName);
      return before;
    };
    host.waitForWindow = async (name, pids) => {
      assert.equal(name, specA.processName);
      waitedWith = pids;
      return 202;
    };
    host.readWindowBounds = async (_name, pid) => {
      assert.equal(pid, 202);
      return originalRect;
    };
    host.position = async () => {};
    host.startWatch = () => {};
    const state = await host.openWithSpec('a', specA, slotRect, true);
    assert.equal(state.ok, true);
    assert.equal(waitedWith, before);
    assert.equal(host.targetPid, 202);
  });

  await test('openTerminalNative 保持 inactive，首个 rect 才激活', async () => {
    const host = makeHost();
    let watched = 0;
    const activations = [];
    host.resolveTerminal = () => ({ ...specA, terminalId: 'warp' });
    host.listProcessPids = async () => new Set([101]);
    host.waitForWindow = async (_name, pids) => {
      assert.ok(pids.has(101));
      return 202;
    };
    host.readWindowBounds = async (_name, pid) => {
      assert.equal(pid, 202);
      return originalRect;
    };
    host.position = async (activate) => {
      activations.push(activate);
      host.bounds = { ...slotRect };
    };
    host.startWatch = () => { watched++; };

    const state = await host.openTerminalNative('warp');
    assert.equal(state.ok, true);
    assert.equal(state.active, false);
    assert.equal(host.targetPid, 202);
    assert.equal(host.relative, null);
    assert.equal(watched, 0);

    host.setBounds(slotRect);
    await tick();
    assert.equal(host.active, true);
    assert.deepEqual(activations, [true]);
    assert.equal(watched, 1);
  });

  await test('替换目标前停表、取消定位并还原旧窗口', async () => {
    const host = makeHost();
    host.target = { ...specA, agentId: 'a' };
    host.targetPid = 101;
    host.active = true;
    host.originals.set('a', { rect: originalRect, pid: 101, spec: specA });
    host.watchTimer = setInterval(() => {}, 10000);
    host.positionTimer = setTimeout(() => {}, 10000);
    const calls = [];
    host.applyBounds = async (...args) => { calls.push(args); };
    try {
      await host.prepareTarget();
      assert.equal(host.active, false);
      assert.equal(host.watchTimer, null);
      assert.equal(host.positionTimer, null);
      assert.deepEqual(calls, [[specA.processName, originalRect, false, 101]]);
    } finally {
      if (host.watchTimer) clearInterval(host.watchTimer);
      if (host.positionTimer) clearTimeout(host.positionTimer);
    }
  });

  await test('替换目标等待在途定位完成后再还原', async () => {
    const host = makeHost();
    host.target = { ...specA, agentId: 'a' };
    host.targetPid = 101;
    host.relative = { ...slotRect };
    host.originals.set('a', { rect: originalRect, pid: 101, spec: specA });
    let release;
    const first = new Promise((resolve) => { release = resolve; });
    const calls = [];
    host.applyBounds = async (...args) => {
      calls.push(args);
      if (calls.length === 1) await first;
    };

    const positioning = host.position(true);
    const preparing = host.prepareTarget();
    await tick();
    assert.equal(calls.length, 1);
    release();
    await Promise.all([positioning, preparing]);
    assert.equal(calls.length, 2);
    assert.equal(calls[0][2], true);
    assert.deepEqual(calls[1], [specA.processName, originalRect, false, 101]);
  });

  await test('过期定位结果不会覆盖新目标状态', async () => {
    const host = makeHost();
    host.target = { ...specA, agentId: 'a' };
    host.targetPid = 101;
    host.relative = { ...slotRect };
    host.bounds = null;
    host.error = 'new-target-error';
    let release;
    host.applyBounds = async () => new Promise((resolve) => { release = resolve; });

    const positioning = host.position(true);
    host.target = { ...specB, agentId: 'b' };
    host.targetPid = 202;
    release();
    await positioning;
    assert.equal(host.bounds, null);
    assert.equal(host.error, 'new-target-error');
  });

  await test('restoreOriginal 使用记录时 PID/spec，而非当前目标', async () => {
    const host = makeHost();
    host.target = { ...specB, agentId: 'b' };
    host.targetPid = 202;
    host.originals.set('a', { rect: originalRect, pid: 101, spec: specA });
    host.specForKey = () => specA;
    const calls = [];
    host.applyBounds = async (...args) => { calls.push(args); };

    assert.equal(await host.restoreOriginal('a'), true);
    assert.deepEqual(calls, [[specA.processName, originalRect, false, 101]]);

    host.target = null;
    host.targetPid = null;
    calls.length = 0;
    assert.equal(await host.restoreOriginal('a'), true);
    assert.deepEqual(calls, [[specA.processName, originalRect, false, 101]]);
  });

  await test('close 清空当前 PID 后仍按记录实例还原', async () => {
    const host = makeHost();
    host.target = { ...specA, agentId: 'a' };
    host.targetPid = 101;
    host.originals.set('a', { rect: originalRect, pid: 101, spec: specA });
    const calls = [];
    host.applyBounds = async (...args) => { calls.push(args); };
    host.close();
    await tick();
    assert.equal(host.target, null);
    assert.equal(host.targetPid, null);
    assert.deepEqual(calls, [[specA.processName, originalRect, false, 101]]);
  });

  console.log(failures === 0 ? '\ndesktop-pane regression tests passed' : '\n' + failures + ' desktop-pane regression test(s) failed');
  process.exitCode = failures === 0 ? 0 : 1;
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
