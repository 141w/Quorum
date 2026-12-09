#!/usr/bin/env node
const assert = require('node:assert/strict');
const { isBlockedHost } = require('../dist-electron/main/host-guard.js');

const bad = [
  'localhost', 'localhost.', 'foo.localhost',
  '127.0.0.1', '127.0.0.1.', '127.1', '2130706433', '0x7f000001', '0177.0.0.1', '0.0.0.0', '0',
  '10.0.0.1', '192.168.1.2', '172.16.0.1', '169.254.169.254',
  '[::1]', '::', '[fe80::1]', '[fc00::1]',
  '[::ffff:127.0.0.1]', '[::ffff:7f00:1]', '[::ffff:a9fe:a9fe]',
];
for (const host of bad) assert.equal(isBlockedHost(host), true, host + ' must be blocked');

const good = ['example.com', 'api.openai.com', '8.8.8.8', '172.15.0.1', '172.32.0.1', '192.167.1.1'];
for (const host of good) assert.equal(isBlockedHost(host), false, host + ' must be allowed');

console.log('host-guard-smoke: ' + bad.length + ' blocked / ' + good.length + ' allowed; all passed');
