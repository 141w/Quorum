#!/usr/bin/env node
/**
 * F27 per-agent key 冒烟：同一 runtime 的多个 Agent 各自独立接入、互不覆盖。
 * 用隔离 HOME，不碰真实配置。运行：node scripts/mcp-per-agent-smoke.mjs（需先 npm run build）
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url)).replace(/\/$/, '');
const FAKE = join(ROOT, '.mcp-per-agent-home');
rmSync(FAKE, { recursive: true, force: true });
mkdirSync(FAKE, { recursive: true });
process.env.HOME = FAKE;

const { installMcp, uninstallMcp, agentMcpKey, shimPath } = await import('../dist/installers.js');
const { isMcpInstalled } = await import('../dist/mcp-info.js');

let failures = 0;
function check(name, cond, extra) {
  console.log((cond ? '  PASS ' : '  FAIL ') + name);
  if (!cond) { failures++; if (extra !== undefined) console.log('        -> ' + JSON.stringify(extra).slice(0, 400)); }
}
const HUB = 'http://127.0.0.1:7676';
const mk = (id, runtime) => ({
  id, runtime, token: 'tok-' + id, cwd: ROOT, skills: [],
  wakeMode: 'consult', wake: { command: '', args: [], stdinPrompt: true, parse: 'raw' },
  role: 'member', dispatchable: true, createdAt: '',
});
const readJson = (p) => JSON.parse(readFileSync(p, 'utf8'));
const claudePath = join(FAKE, '.claude.json');
const opencodePath = join(FAKE, '.config', 'opencode', 'opencode.json');
const codexPath = join(FAKE, '.codex', 'config.toml');
const dshPath = join(FAKE, '.dsh', 'profiles', 'desktop', 'cordis.patch.yml');
const dshServerName = (key) => 'serverName: ' + JSON.stringify(key);

console.log('1) claude：同 runtime 两个 Agent 独立 key');
installMcp({ target: 'claude', agent: mk('claude-a', 'claude'), hubUrl: HUB });
installMcp({ target: 'claude', agent: mk('claude-b', 'claude'), hubUrl: HUB });
const c1 = readJson(claudePath);
check('A 写入自己的 key', !!c1.mcpServers[agentMcpKey('claude-a')]);
check('B 写入自己的 key', !!c1.mcpServers[agentMcpKey('claude-b')]);
check('A/B token 各自正确',
  c1.mcpServers[agentMcpKey('claude-a')].headers.Authorization === 'Bearer tok-claude-a' &&
  c1.mcpServers[agentMcpKey('claude-b')].headers.Authorization === 'Bearer tok-claude-b');
check('装 B 未覆盖 A', c1.mcpServers[agentMcpKey('claude-a')].headers.Authorization === 'Bearer tok-claude-a');

console.log('2) claude：重装幂等 + 按 Agent 判断安装态');
installMcp({ target: 'claude', agent: mk('claude-a', 'claude'), hubUrl: HUB });
const c2 = readJson(claudePath);
const keys2 = Object.keys(c2.mcpServers).filter((k) => k.startsWith('quorum-'));
check('重装后仍是两个 key', keys2.length === 2, keys2);
check('isMcpInstalled 按 Agent：B 已装', isMcpInstalled('claude', 'desktop', 'claude-b') === true);
check('isMcpInstalled 按 Agent：C 未装', isMcpInstalled('claude', 'desktop', 'claude-c') === false);

console.log('3) claude：按 Agent 精确卸载');
uninstallMcp('claude', undefined, undefined, 'claude-a');
const c3 = readJson(claudePath);
check('卸载 A 后 A 消失', !c3.mcpServers[agentMcpKey('claude-a')]);
check('卸载 A 后 B 仍在', !!c3.mcpServers[agentMcpKey('claude-b')]);

console.log('4) opencode：两个 Agent 共存');
installMcp({ target: 'opencode', agent: mk('oc-a', 'opencode'), hubUrl: HUB });
installMcp({ target: 'opencode', agent: mk('oc-b', 'opencode'), hubUrl: HUB });
const o1 = readJson(opencodePath);
check('opencode A key 存在', !!o1.mcp[agentMcpKey('oc-a')]);
check('opencode B key 存在', !!o1.mcp[agentMcpKey('oc-b')]);
check('opencode token 各自正确',
  o1.mcp[agentMcpKey('oc-a')].headers.Authorization === 'Bearer tok-oc-a' &&
  o1.mcp[agentMcpKey('oc-b')].headers.Authorization === 'Bearer tok-oc-b');
uninstallMcp('opencode', undefined, undefined, 'oc-a');
const o2 = readJson(opencodePath);
check('opencode 卸载 A 后 B 仍在', !o2.mcp[agentMcpKey('oc-a')] && !!o2.mcp[agentMcpKey('oc-b')]);

console.log('5) codex：两个 Agent 共存');
installMcp({ target: 'codex', agent: mk('cx-a', 'codex'), hubUrl: HUB });
installMcp({ target: 'codex', agent: mk('cx-b', 'codex'), hubUrl: HUB });
const x1 = existsSync(codexPath) ? readFileSync(codexPath, 'utf8') : '';
check('codex A table 存在', x1.includes('[mcp_servers.' + agentMcpKey('cx-a') + ']'));
check('codex B table 存在', x1.includes('[mcp_servers.' + agentMcpKey('cx-b') + ']'));
uninstallMcp('codex', undefined, undefined, 'cx-a');
const x2 = existsSync(codexPath) ? readFileSync(codexPath, 'utf8') : '';
check('codex 卸载 A 后 A 消失', !x2.includes('[mcp_servers.' + agentMcpKey('cx-a') + ']'));
check('codex 卸载 A 后 B 仍在', x2.includes('[mcp_servers.' + agentMcpKey('cx-b') + ']'));

console.log('6) dsh：两个 Agent 共存（merge 而非覆盖）');
installMcp({ target: 'dsh', agent: mk('dsh-a', 'dsh'), hubUrl: HUB });
installMcp({ target: 'dsh', agent: mk('dsh-b', 'dsh'), hubUrl: HUB });
const d1 = existsSync(dshPath) ? readFileSync(dshPath, 'utf8') : '';
check('dsh A serverName 存在', d1.includes(dshServerName(agentMcpKey('dsh-a'))));
check('dsh B serverName 存在', d1.includes(dshServerName(agentMcpKey('dsh-b'))));
check('dsh A token 未被子安装覆盖', d1.includes('tok-dsh-a'));
uninstallMcp('dsh', 'desktop', undefined, 'dsh-a');
const d2 = existsSync(dshPath) ? readFileSync(dshPath, 'utf8') : '';
check('dsh 卸载 A 后 B 仍在', !d2.includes(dshServerName(agentMcpKey('dsh-a'))) && d2.includes(dshServerName(agentMcpKey('dsh-b'))));

console.log('7) 迁移：旧版共享键按 token 归属清理');
writeFileSync(claudePath, JSON.stringify({
  mcpServers: {
    quorum: { type: 'http', url: HUB + '/mcp', headers: { Authorization: 'Bearer tok-mig-a' } },
    other: { type: 'stdio', command: 'other' },
  },
}, null, 2));
installMcp({ target: 'claude', agent: mk('mig-a', 'claude'), hubUrl: HUB });
const m1 = readJson(claudePath);
check('迁移：属于本 Agent 的旧共享键被清掉', !m1.mcpServers.quorum);
check('迁移：本 Agent 新键存在', !!m1.mcpServers[agentMcpKey('mig-a')]);
check('迁移：不碰非托管键', !!m1.mcpServers.other);
writeFileSync(claudePath, JSON.stringify({
  mcpServers: { quorum: { type: 'http', headers: { Authorization: 'Bearer tok-someone-else' } } },
}, null, 2));
installMcp({ target: 'claude', agent: mk('mig-b', 'claude'), hubUrl: HUB });
const m2 = readJson(claudePath);
check('迁移：别人的共享键保留', !!m2.mcpServers.quorum);

console.log('8) dsh：丢标记 / 重复项自动去重');
writeFileSync(dshPath, [
  '- id: other-plugin',
  '- insert:',
  '    - id: agent-hub-dsh-a',
  '      name: dsh-mcp',
  '      config:',
  '        serverName: quorum-dsh-a',
  '',
  '# >>> agent-hub — managed block, do not edit >>>',
  '- insert:',
  '    - id: agent-hub-quorum-dsh-a',
  '      name: dsh-mcp',
  '      config:',
  '        serverName: quorum-dsh-a',
  '# <<< agent-hub — managed block <<<',
  '',
].join('\n'));
installMcp({ target: 'dsh', agent: mk('dsh-a', 'dsh'), hubUrl: HUB });
const d3 = readFileSync(dshPath, 'utf8');
check('dsh 去重后只剩一个 agent-hub 项', (d3.match(/- id:\s*["']?agent-hub/g) || []).length === 1);
check('dsh 保留非托管插件', d3.includes('- id: other-plugin'));
check('dsh 去重后 serverName 正确', d3.includes(dshServerName('quorum-dsh-a')));

console.log('9) dsh：同块用户插件不被误删 / 无归属项不丢');
writeFileSync(dshPath, [
  '- insert:',
  '    - id: user-plugin',
  '      name: user',
  '    - id: agent-hub-dsh-a',
  '      config:',
  '        serverName: quorum-dsh-a',
  '    - id: agent-hub-unknown',
  '      config:',
  '        transport: stdio',
  '',
].join('\n'));
installMcp({ target: 'dsh', agent: mk('dsh-a', 'dsh'), hubUrl: HUB });
const d4 = readFileSync(dshPath, 'utf8');
check('同块用户插件保留', d4.includes('- id: user-plugin'));
check('本 Agent 项已写入', d4.includes(dshServerName('quorum-dsh-a')));
check('无 serverName 的项未被丢弃', d4.includes('- id: agent-hub-unknown'));
const { buildMcpSnippet } = await import('../dist/mcp-info.js');
const snip = buildMcpSnippet('dsh', 7676, 'http');
check('无 agentId 的 dsh 片段 id 不为空', !/agent-hub-\s*$/m.test(snip) && !snip.includes('- id: agent-hub-\n'));
const codexSnippet = buildMcpSnippet('codex', 7676, 'http', 'codex.dot');
check('Codex snippet 与 installer key/转义一致', codexSnippet.includes('[mcp_servers.' + JSON.stringify(agentMcpKey('codex.dot')) + ']'));
const dshSnippet = buildMcpSnippet('dsh', 7676, 'http', 'dsh.special');
check('DSH snippet 与 installer YAML 字符串规则一致', dshSnippet.includes('serverName: ' + JSON.stringify(agentMcpKey('dsh.special'))) && dshSnippet.includes('command: ' + JSON.stringify(process.execPath)) && dshSnippet.includes('args: [' + JSON.stringify(shimPath()) + ']'));

console.log('10) MCP key 编码单射 / 安全 id 兼容');
check('安全 id 保持原 key', agentMcpKey('claude-a') === 'quorum-claude-a');
check('点号与连字符不再碰撞', agentMcpKey('a.b') !== agentMcpKey('a-b'));
check('不同非法字符序列不再碰撞', agentMcpKey('a/b') !== agentMcpKey('a?b') && agentMcpKey('a b') !== agentMcpKey('a  b'));
check('UTF-8 编码稳定且单射', agentMcpKey('代理.1') === 'quorum-%E4%BB%A3%E7%90%86%2E1' && agentMcpKey('代理.1') !== agentMcpKey('代理-1'));
check('空 id 明确拒绝', (() => { try { agentMcpKey(''); return false; } catch { return true; } })());
installMcp({ target: 'opencode', agent: mk('oc-session', 'opencode'), hubUrl: HUB, sessionKey: 'alpha.beta' });
check('OpenCode session key 复用单射编码', Boolean(readJson(opencodePath).mcp[agentMcpKey('alpha.beta')]));
uninstallMcp('opencode', undefined, 'alpha.beta');

console.log('11) Codex 转义 key 的 TOML 表名与重装');
installMcp({ target: 'codex', agent: mk('codex.dot', 'codex'), hubUrl: HUB });
const quotedTable = '[mcp_servers.' + JSON.stringify(agentMcpKey('codex.dot')) + ']';
check('转义 key 使用 quoted TOML table', readFileSync(codexPath, 'utf8').includes(quotedTable));
installMcp({ target: 'codex', agent: mk('codex.dot', 'codex'), hubUrl: HUB });
check('quoted TOML table 重装后不重复', readFileSync(codexPath, 'utf8').split(quotedTable).length - 1 === 1);
uninstallMcp('codex', undefined, undefined, 'codex.dot');
check('quoted TOML table 可按 Agent 卸载', !readFileSync(codexPath, 'utf8').includes(quotedTable));

console.log('12) DSH YAML 字符串转义');
const specialToken = "tok-'\"\\\nline";
const specialUrl = HUB + "/a'b\\c";
installMcp({ target: 'dsh', agent: { ...mk('dsh.special', 'dsh'), token: specialToken }, hubUrl: specialUrl });
const d5 = readFileSync(dshPath, 'utf8');
check('token 以 JSON/YAML 字符串写入', d5.includes('AGENT_HUB_TOKEN: ' + JSON.stringify(specialToken)));
check('URL 以 JSON/YAML 字符串写入', d5.includes('AGENT_HUB_URL: ' + JSON.stringify(specialUrl)));
check('command/args 以 JSON/YAML 字符串写入', d5.includes('command: ' + JSON.stringify(process.execPath)) && d5.includes('args: [' + JSON.stringify(shimPath()) + ']'));
uninstallMcp('dsh', 'desktop', undefined, 'dsh.special');

console.log('13) DSH 只切顶层 list item');
writeFileSync(dshPath, [
  '- insert:',
  '    - id: user-plugin',
  '      config:',
  '        nested:',
  '          - id: agent-hub-nested',
  '            serverName: quorum-nested',
  '    - name: name-first-plugin',
  '      id: agent-hub-name-first',
  '      config:',
  '        serverName: quorum-name-first',
  '    - id: agent-hub-dsh-a',
  '      config:',
  '        serverName: quorum-dsh-a',
  '',
].join('\n'));
installMcp({ target: 'dsh', agent: mk('dsh-a', 'dsh'), hubUrl: HUB });
const d6 = readFileSync(dshPath, 'utf8');
check('嵌套 list item 原样保留', d6.includes('          - id: agent-hub-nested\n            serverName: quorum-nested'));
check('非 id 开头的顶层 list item 原样保留', d6.includes('    - name: name-first-plugin\n      id: agent-hub-name-first\n      config:\n        serverName: quorum-name-first'));
check('顶层 managed item 仍被替换', d6.includes(dshServerName('quorum-dsh-a')) && d6.includes('- id: "agent-hub-dsh-a"'));

console.log('14) 路径辅助跨平台');
const expectedShim = join(dirname(fileURLToPath(new URL('../dist/installers.js', import.meta.url))), 'mcp-shim.js');
check('shimPath 与 fileURLToPath 结果一致', shimPath() === expectedShim);

rmSync(FAKE, { recursive: true, force: true });
console.log('');
console.log(failures === 0 ? 'mcp-per-agent-smoke: 全部通过' : 'mcp-per-agent-smoke: ' + failures + ' 项失败');
process.exit(failures === 0 ? 0 : 1);
