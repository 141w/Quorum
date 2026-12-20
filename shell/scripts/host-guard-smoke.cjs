#!/usr/bin/env node
const assert = require('node:assert/strict');
const dns = require('node:dns/promises');
const { isBlockedHost, resolvePublicHost } = require('../dist-electron/main/host-guard.js');

const bad = [
  'localhost', 'localhost.', 'foo.localhost',
  '127.0.0.1', '127.0.0.1.', '127.1', '2130706433', '0x7f000001', '0177.0.0.1', '0.0.0.0', '0',
  '10.0.0.1', '100.64.0.0', '100.100.100.200', '100.127.255.255',
  '192.168.1.2', '172.16.0.1', '169.254.169.254',
  '192.0.0.1', '192.0.2.1', '192.88.99.1', '198.18.0.0', '198.19.255.255',
  '198.51.100.1', '203.0.113.1', '224.0.0.0', '239.255.255.255', '240.0.0.0', '255.255.255.255',
  '[::1]', '::', '[fe80::1]', '[fc00::1]',
  '[::ffff:127.0.0.1]', '[::ffff:7f00:1]', '[::ffff:a9fe:a9fe]', '[::ffff:100.64.0.1]',
  '[ff02::1]', '[2001:db8::1]',
];
for (const host of bad) assert.equal(isBlockedHost(host), true, host + ' must be blocked');

const good = [
  'example.com', 'api.openai.com', '8.8.8.8', '172.15.0.1', '172.32.0.1', '192.167.1.1',
  '100.63.255.255', '100.128.0.0', '198.17.255.255', '198.20.0.0', '223.255.255.255',
  '192.0.1.1', '198.51.99.1', '203.0.112.1',
];
for (const host of good) assert.equal(isBlockedHost(host), false, host + ' must be allowed');

async function main() {
  const originalLookup = dns.lookup;
  const originalNow = Date.now;
  try {
    let now = 1_000_000;
    Date.now = () => now;
    let calls = 0;
    dns.lookup = async () => {
      calls++;
      return [
        { address: '8.8.8.8', family: 4 },
        { address: '2606:4700:4700::1111', family: 6 },
      ];
    };
    const first = await resolvePublicHost('ttl.example');
    now += 999;
    const second = await resolvePublicHost('ttl.example');
    assert.equal(calls, 1, 'valid DNS answers should be cached within TTL');
    assert.deepEqual(second, first);
    now += 2;
    await resolvePublicHost('ttl.example');
    assert.equal(calls, 2, 'valid DNS answers should expire after TTL');

    dns.lookup = async () => [
      { address: '8.8.8.8', family: 4 },
      { address: '127.0.0.1', family: 4 },
    ];
    await assert.rejects(resolvePublicHost('mixed.example'), /内网或保留/);
  } finally {
    dns.lookup = originalLookup;
    Date.now = originalNow;
  }
  console.log('host-guard-smoke: ' + bad.length + ' blocked / ' + good.length + ' allowed; DNS cache/all-address checks passed');
}

main().catch((err) => { console.error(err); process.exit(1); });
