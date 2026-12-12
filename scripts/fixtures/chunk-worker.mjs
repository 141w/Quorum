#!/usr/bin/env node
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
process.stdout.write('AAA');
await sleep(120);
process.stdout.write('BBB');
await sleep(120);
process.stdout.write('CCC');
