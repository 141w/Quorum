#!/usr/bin/env node
import { closeSync, constants as fsConstants, existsSync, lstatSync, mkdirSync, openSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const FENCE = String.fromCharCode(96, 96, 96);
const TEMPLATES: readonly Options['template'][] = ['status', 'probe'];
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

/** 与 Node 插件安装器的 ID_PATTERN 同源（shell/src/main/plugin-meta.ts）：首字符必须是字母或数字。 */
const IDENTIFIER_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/;

function validIdentifier(value: string): boolean {
  return IDENTIFIER_PATTERN.test(value);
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
    // 布尔开关不消费下一个参数，保证 --force 放到目录前面也能正确解析。
    if (key === 'force' || key === 'help') { flags[key] = true; continue; }
    const next = argv[i + 1];
    if (next === undefined || next.startsWith('--')) flags[key] = true;
    else { flags[key] = next; i++; }
  }
  if (flags.help) { usage(); process.exit(0); }
  if (flags.id !== undefined && typeof flags.id !== 'string') throw new Error('--id 需要值');
  if (flags.runtime !== undefined && typeof flags.runtime !== 'string') throw new Error('--runtime 需要值');
  if (flags.name !== undefined && typeof flags.name !== 'string') throw new Error('--name 需要值');
  if (flags.template !== undefined && typeof flags.template !== 'string') throw new Error('--template 需要值（status|probe）');
  if (typeof flags.template === 'string' && !(TEMPLATES as readonly string[]).includes(flags.template)) {
    throw new Error('--template 不支持: ' + flags.template + '（可选 ' + TEMPLATES.join('|') + '）');
  }
  const dir = resolve(positional[0] || 'my-agent-plugin');
  const id = typeof flags.id === 'string' ? flags.id : basename(dir);
  if (!validIdentifier(id)) throw new Error('id 必须以字母或数字开头，且只能包含字母数字 . _ -');
  const runtime = typeof flags.runtime === 'string' ? flags.runtime : id;
  if (!validIdentifier(runtime)) throw new Error('runtime 必须以字母或数字开头，且只能包含字母数字 . _ -');
  const name = typeof flags.name === 'string' ? flags.name : id;
  if (!name.trim()) throw new Error('--name 不能为空');
  return {
    dir,
    id,
    runtime,
    name,
    template: (flags.template as Options['template'] | undefined) ?? 'status',
    force: flags.force === true || flags.force === 'true',
  };
}

function sdkDependency(dir: string): string {
  const sdk = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', 'plugin-sdk');
  if (!existsSync(join(sdk, 'package.json'))) return '^0.1.0';
  const rel = relative(realpathSync(dir), realpathSync(sdk)).replaceAll('\\', '/');
  // 跨盘符时 relative() 会返回绝对路径，file: 无法表达；普通 ../ 相对路径仍然有效。
  if (!rel || rel === '.' || isAbsolute(rel)) return '^0.1.0';
  return 'file:' + rel;
}

function statusFiles(o: Options): Record<string, string> {
  const manifest = {
    schemaVersion: 1,
    id: o.id,
    runtime: o.runtime,
    displayName: o.name,
    version: '0.1.0',
    capabilities: ['status'],
    // 声明协议版本：Go 加载器读 engines.protocol，缺省是 0 而不是 v1。
    engines: { protocol: 1 },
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
    engines: { protocol: 1 },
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
