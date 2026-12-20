#!/usr/bin/env node
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const Module = require('node:module');

Object.defineProperty(process.versions, 'chrome', { value: '152.0.0.0', configurable: true });
let beforeRequest;
let beforeRedirect;
let chromiumAddresses = [{ address: '8.8.8.8', family: 'ipv4' }];
const sessionStub = {
  webRequest: {
    onBeforeRequest: (fn) => { beforeRequest = fn; },
    onBeforeRedirect: (fn) => { beforeRedirect = fn; },
  },
  resolveHost: async (_host, options) => ({ endpoints: options.queryType === 'A' ? chromiumAddresses : [] }),
  setPermissionRequestHandler: () => {},
};
const fakeElectron = {
  BrowserWindow: class {},
  WebContentsView: class {
    constructor() {
      this.webContents = new EventEmitter();
      Object.assign(this.webContents, {
        setUserAgent() {},
        setWindowOpenHandler() {},
        loadURL: async () => {},
        getTitle: () => '',
        stop() { this.stopCount = (this.stopCount || 0) + 1; },
        isDestroyed: () => false,
        close() {},
      });
    }
    setBackgroundColor() {}
    setVisible() {}
    setBounds() {}
  },
  session: { fromPartition: () => sessionStub },
};
const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === 'electron') return fakeElectron;
  return originalLoad.call(this, request, parent, isMain);
};
let WebPaneHost;
try { ({ WebPaneHost } = require('../dist-electron/main/web-pane.js')); }
finally { Module._load = originalLoad; }

const guard = require('../dist-electron/main/host-guard.js');
const originalResolve = guard.resolvePublicHost;
const requestResult = (url) => new Promise((resolve) => beforeRequest({ url }, (response) => resolve(response)));

async function main() {
  try {
    const win = new EventEmitter();
    win.webContents = new EventEmitter();
    win.contentView = { addChildView() {}, removeChildView() {}, children: [] };
    win.getContentSize = () => [900, 700];
    win.isDestroyed = () => false;
    const host = new WebPaneHost(win, () => {});
    host.open('probe', 'https://chat.deepseek.com');
    assert.throws(() => host.open('probe', 'https://plugin.example.com/chat'), /插件网页导航已禁用/);
    assert.throws(() => host.open('probe', 'https://user:{{PASSWORD_5noszizl}}@chat.deepseek.com/'), /不能包含凭据/);

    guard.resolvePublicHost = async () => [{ address: '8.8.8.8', family: 4 }];
    chromiumAddresses = [{ address: '8.8.8.8', family: 'ipv4' }];
    assert.deepEqual(await requestResult('https://chat.deepseek.com/'), { cancel: false });
    assert.deepEqual(await requestResult('wss://chat.deepseek.com/socket'), { cancel: false });
    assert.deepEqual(await requestResult('http://chat.deepseek.com/'), { cancel: true });
    assert.deepEqual(await requestResult('ws://chat.deepseek.com/socket'), { cancel: true });
    assert.deepEqual(await requestResult('https://user:pass@chat.deepseek.com/'), { cancel: true });

    guard.resolvePublicHost = async () => { throw new Error('private dns'); };
    assert.deepEqual(await requestResult('https://chat.deepseek.com/'), { cancel: true });

    guard.resolvePublicHost = async () => [{ address: '8.8.8.8', family: 4 }];
    chromiumAddresses = [{ address: '127.0.0.1', family: 'ipv4' }];
    assert.deepEqual(await requestResult('https://chat.deepseek.com/'), { cancel: true });

    const wc = host.getWebContents();
    beforeRedirect({ ip: '127.0.0.1', redirectURL: 'https://chat.deepseek.com/next', webContents: wc });
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(wc.stopCount, 2);

    chromiumAddresses = [{ address: '8.8.8.8', family: 'ipv4' }];
    guard.resolvePublicHost = async () => { throw new Error('private redirect dns'); };
    beforeRedirect({ ip: '8.8.8.8', redirectURL: 'https://chat.deepseek.com/next', webContents: wc });
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(wc.stopCount, 3);
    console.log('web-pane-guard-smoke: all passed');
  } finally {
    guard.resolvePublicHost = originalResolve;
  }
}

main().catch((err) => { console.error(err); process.exit(1); });
