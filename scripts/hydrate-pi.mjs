#!/usr/bin/env node
/** 在 build:pi 前补齐被 gitignore 的模型目录：校验 catalog revision 后 hydrate。 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const rev = JSON.parse(readFileSync('vendor/pi/nix/model-catalog.json', 'utf8')).revision;
// Windows checkout 可能把 LF 改成 CRLF，哈希前统一回 LF。
const catalog = readFileSync('vendor/pi-model-catalog/models.all.json', 'utf8').replace(/\r\n/g, '\n');
const digest = 'sha256-' + createHash('sha256').update(Buffer.from(catalog, 'utf8')).digest('hex');
if (digest !== rev) {
  console.error('catalog revision mismatch: ' + digest + ' != ' + rev);
  process.exit(1);
}
const script = resolve('vendor/pi/packages/ai/scripts/hydrate-model-catalog.ts');
const { hydrateModelCatalog } = await import(pathToFileURL(script).href);
hydrateModelCatalog(resolve('vendor/pi/packages/ai'), resolve('vendor/pi-model-catalog/models.all.json'));
console.log('pi model catalog hydrated: ' + rev);
