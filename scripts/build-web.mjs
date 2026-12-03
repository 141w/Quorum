import {build} from 'esbuild';
import {mkdirSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const outdir = join(root, 'web', 'dist');
mkdirSync(outdir, {recursive: true});

await build({
  entryPoints: [join(root, 'web', 'app', 'main.jsx')],
  outdir,
  entryNames: 'app',
  assetNames: 'assets/[name]-[hash]',
  bundle: true,
  format: 'iife',
  target: ['chrome120'],
  jsx: 'automatic',
  loader: {
    '.png': 'file',
    '.svg': 'file',
    '.woff': 'file',
    '.woff2': 'file',
    '.ttf': 'file',
    '.css': 'css',
  },
  logLevel: 'info',
});
