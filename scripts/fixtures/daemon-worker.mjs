#!/usr/bin/env node
const ms = Number(process.argv[2] ?? 800);
let input = '';
for await (const c of process.stdin) input += c;
await new Promise((r) => setTimeout(r, ms));
process.stdout.write('echo:' + input.trim());
