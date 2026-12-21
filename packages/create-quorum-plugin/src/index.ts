#!/usr/bin/env node
import { closeSync, constants as fsConstants, existsSync, lstatSync, mkdirSync, openSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const FENCE = String.fromCharCode(96, 96, 96);
const QUOTE = String.fromCharCode(39);

interface Options {
  dir: string;
  id: string;
  runtime: string;
  name: string;
  template: 'status' | 'probe';
  force: boolean;
}


function usage(): void {
  console.log('用法: create-quorum-plugin <dir> [--id <id>] [--runtime <runtime>] [--name <name>] [--template status|probe] [--force]');
}

function validIdentifier(value: string): boolean {
  return /^[a-zA-Z0-9._-]+$/.test(value) && value !== '.' && value !== '..';
}

function rejectSymlink(path: string): void {
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (stat?.isSymbolicLink()) throw new Error('拒绝符号链接: ' + path);
}

function parse(argv: string[]): Options {
  const positional: string[] = [];
  const flags: Record<string, string | boolean> = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith('--')) { positional.push(arg); continue; }
    const key = arg.slice(2);
    const next = argv[i + 1];
    if (next === undefined || next.startsWith('--')) flags[key] = true;
    else { flags[key] = next; i++; }
  }
  if (flags.help) { usage(); process.exit(0); }
  if (flags.id !== undefined && typeof flags.id !== 'string') throw new Error('--id 需要值');
  if (flags.runtime !== undefined && typeof flags.runtime !== 'string') throw new Error('--runtime 需要值');
  const dir = resolve(positional[0] || 'my-agent-plugin');
  const id = typeof flags.id === 'string' ? flags.id : basename(dir);
  if (!validIdentifier(id)) throw new Error('id 只能包含字母数字 . _ -，且不能为 . 或 ..');
  const runtime = typeof flags.runtime === 'string' ? flags.runtime : id;
  if (!validIdentifier(runtime)) throw new Error('runtime 只能包含字母数字 . _ -，且不能为 . 或 ..');
  return {
    dir,
    id,
    runtime,
    name: typeof flags.name === 'string' ? flags.name : id,
    template: flags.template === 'probe' ? 'probe' : 'status',
    force: flags.force === true || flags.force === 'true',
  };
}

function sdkDependency(dir: string): string {
  const sdk = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', 'plugin-sdk');
  if (!existsSync(join(sdk, 'package.json'))) return '^0.1.0';
  return 'file:' + (relative(realpathSync(dir), realpathSync(sdk)).replaceAll('\\', '/') || '.');
}

function statusFiles(o: Options): Record<string, string> {
  const manifest = {
    schemaVersion: 1,
    id: o.id,
    runtime: o.runtime,
    displayName: o.name,
    version: '0.1.0',
    capabilities: ['status'],
    entry: { runtime: 'node', command: './index.js', args: [] },
    permissions: { fs: [], process: [], network: false },
  };
  const pkg = {
    name: o.id + '-quorum-plugin',
    version: '0.1.0',
    private: true,
    type: 'module',
    scripts: { start: 'node index.js' },
    dependencies: { '@quorum/plugin-sdk': sdkDependency(o.dir) },
  };
  const index = [
    "import { runPlugin } from '@quorum/plugin-sdk';",
    '',
    'runPlugin({',
    '  runtime: ' + JSON.stringify(o.runtime) + ',',
    '  async status({ agents }) {',
    '    // TODO: read your agent session/status file.',
    '    // Return null when unknown; do not guess busy.',
    '    return null;',
    '  },',
    '});',
    '',
  ].join('\n');
  const readme = [
    '# ' + o.name,
    '',
    'Quorum status plugin (Node sidecar).',
    '',
    FENCE + 'bash',
    'npm install',
    'agent-hub plugin add .',
    FENCE,
    '',
    'Edit index.js: status() returns busy / waiting / idle or null.',
    'Protocol and permissions: docs/PLUGIN-ARCHITECTURE.md.',
    '',
  ].join('\n');
  return {
    'plugin.json': JSON.stringify(manifest, null, 2) + '\n',
    'package.json': JSON.stringify(pkg, null, 2) + '\n',
    'index.js': index,
    'README.md': readme,
  };
}

function probeFiles(o: Options): Record<string, string> {
  const base = '~/.' + o.id;
  const manifest = {
    schemaVersion: 1,
    id: o.id,
    runtime: o.runtime,
    displayName: o.name,
    version: '0.1.0',
    capabilities: ['status'],
    probe: {
      kind: 'json',
      path: base + '/session.json',
      fields: { state: '$.status', since: '$.since', pid: '$.pid' },
    },
    permissions: { fs: [base], process: [], network: false },
  };
  const readme = [
    '# ' + o.name,
    '',
    'Quorum Tier 1 declarative read-only probe (no code, no sidecar).',
    '',
    FENCE + 'bash',
    'agent-hub plugin add .',
    'mkdir -p ' + base,
    'echo ' + QUOTE + JSON.stringify({ status: 'busy' }) + QUOTE + ' > ' + base + '/session.json',
    FENCE,
    '',
    'The status service reads session.json every 2 seconds.',
    'Supports json / jsonl / sqlite; see docs/PLUGIN-ARCHITECTURE.md.',
    '',
  ].join('\n');
  return {
    'plugin.json': JSON.stringify(manifest, null, 2) + '\n',
    'README.md': readme,
  };
}

function main(): void {
  const options = parse(process.argv.slice(2));
  rejectSymlink(options.dir);
  if (existsSync(options.dir) && !options.force) {
    const entries = readdirSync(options.dir);
    if (entries.length > 0) throw new Error('目录非空: ' + options.dir + '（用 --force 覆盖）');
  }
  mkdirSync(options.dir, { recursive: true });
  const files = options.template === 'probe' ? probeFiles(options) : statusFiles(options);
  for (const name of Object.keys(files)) rejectSymlink(join(options.dir, name));
  for (const [name, content] of Object.entries(files)) {
    const target = join(options.dir, name);
    const fd = openSync(target, fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_TRUNC | fsConstants.O_NOFOLLOW, name.endsWith('.js') ? 0o755 : 0o644);
    try { writeFileSync(fd, content); } finally { closeSync(fd); }
  }
  console.log('已创建插件 ' + options.id + '（' + options.template + '）→ ' + options.dir);
  console.log('下一步:');
  if (options.template === 'status') console.log('  cd ' + options.dir + ' && npm install && agent-hub plugin add .');
  else console.log('  agent-hub plugin add ' + options.dir);
}

main();
