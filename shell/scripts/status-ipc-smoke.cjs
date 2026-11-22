#!/usr/bin/env node
/**
 * IPC 契约冒烟：不开 Electron GUI，用替身 electron 模块加载真实编译产物，
 * 验证 status 两通道 + preload 暴露面确实接通（GUI selftest 在受限沙箱里跑不了）。
 * 用法：node shell/scripts/status-ipc-smoke.cjs
 */
const { join } = require('node:path');
const Module = require('node:module');

const shellRoot = join(__dirname, '..');
const handlers = new Map();
const exposed = {};

// 替身 electron：只实现 ipc.ts / preload 用到的表面
const fakeElectron = {
  ipcMain: { handle: (ch, fn) => handlers.set(ch, fn) },
  ipcRenderer: {
    invoke: async (ch, ...args) => {
      const fn = handlers.get(ch);
      if (!fn) throw new Error('未注册的通道: ' + ch);
      return fn({}, ...args);
    },
    on: () => {}, removeListener: () => {},
  },
  contextBridge: { exposeInMainWorld: (name, api) => { exposed[name] = api; } },
  clipboard: { writeText: () => {} },
  shell: { openExternal: async () => {} },
};

const origLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === 'electron') return fakeElectron;
  return origLoad.call(this, request, parent, isMain);
};

let failures = 0;
function check(name, cond, extra) {
  if (cond) console.log('  ok  ' + name);
  else { failures++; console.log('  FAIL ' + name + (extra !== undefined ? ' → ' + JSON.stringify(extra) : '')); }
}

async function main() {
  const { registerIpc } = require(join(shellRoot, 'dist-electron/main/ipc.js'));

  const SNAP = { schema_version: 1, version: '0.2.0', agents: [{ id: 'a', state: 'busy' }], attention: [], stats: {} };
  const STATE = { available: true, online: true, version: '0.2.0', expectedVersion: '0.2.0', listen: '127.0.0.1:7677', warning: null, error: null };
  const fakeStatus = { snapshot: async () => SNAP, getState: () => STATE };
  const fakeHub = { snapshot: async () => ({ hub: {}, agents: [], threads: [], groupMessages: [], events: [] }) };

  // 1. 有 StatusClient：两通道注册且能取到值
  registerIpc(fakeHub, () => null, () => null, () => null, () => fakeStatus);
  check('status:snapshot 已注册', handlers.has('status:snapshot'));
  check('status:state 已注册', handlers.has('status:state'));
  check('既有 shell:snapshot 未被破坏', handlers.has('shell:snapshot'));
  const gotSnap = await handlers.get('status:snapshot')({});
  check('status:snapshot 透传快照', gotSnap === SNAP, gotSnap);
  const gotState = await handlers.get('status:state')({});
  check('status:state 透传服务状态', gotState === STATE, gotState);

  // 2. StatusClient 为 null（二进制缺失/未装配）→ 返回 null，不抛错
  handlers.clear();
  registerIpc(fakeHub, () => null, () => null, () => null, () => null);
  let threw = null;
  let nullSnap, nullState;
  try {
    nullSnap = await handlers.get('status:snapshot')({});
    nullState = await handlers.get('status:state')({});
  } catch (e) { threw = String(e); }
  check('StatusClient=null 不抛错', threw === null, threw);
  check('StatusClient=null → snapshot null', nullSnap === null, nullSnap);
  check('StatusClient=null → state null', nullState === null, nullState);

  // 3. preload 暴露面：四个新方法都在，且 invoke 到正确通道
  require(join(shellRoot, 'dist-electron/preload/index.js'));
  const api = exposed.shell;
  check('preload 暴露 window.shell', Boolean(api));
  for (const m of ['statusSnapshot', 'statusState', 'onStatusEvent', 'onStatusState']) {
    check('preload 暴露 ' + m, typeof api[m] === 'function', typeof api[m]);
  }
  const viaPreload = await api.statusSnapshot();
  check('preload.statusSnapshot 走 status:snapshot', viaPreload === null, viaPreload);
  check('既有 preload.snapshot 仍在', typeof api.snapshot === 'function');
  check('既有 preload.onEvent 仍在', typeof api.onEvent === 'function');

  Module._load = origLoad;
  console.log(failures === 0 ? '\n[status-ipc-smoke] 全部通过' : '\n[status-ipc-smoke] ' + failures + ' 项失败');
  return failures === 0 ? 0 : 1;
}

main().then((c) => process.exit(c)).catch((e) => { console.error(e); process.exit(1); });
