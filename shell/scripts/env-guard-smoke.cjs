#!/usr/bin/env node
/**
 * $ENV 展开的安全边界：渲染进程传入的变量名必须已在 models.json 登记，
 * 否则一段注入脚本就能把 $AGENT_HUB_TOKEN 之类发到任意主机。
 */
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

let failures = 0;
function check(name, cond, extra = '') {
  console.log((cond ? '  PASS ' : '  FAIL ') + name + (cond || !extra ? '' : ' — ' + extra));
  if (!cond) failures++;
}

const src = readFileSync(join(__dirname, '..', 'dist-electron', 'main', 'hub-client.js'), 'utf8');

check('存在已登记变量白名单方法', src.includes('allowedProviderKeyEnvs'));
check('解析前先校验白名单', /allowedProviderKeyEnvs\(\)[\s\S]{0,200}allowed\.has/.test(src), '缺少白名单校验');
check('未登记变量直接抛错', src.includes('未登记为模型提供商密钥'));
check('变量未设置时显式报错', src.includes('未设置'));
check('白名单只认大写变量名', src.includes('[A-Z][A-Z0-9_]*'));
check('白名单来源是 /v1/quorum/models', src.includes('/v1/quorum/models'));

console.log(failures === 0 ? '\n$ENV 安全边界冒烟测试全部通过' : '\n有 ' + failures + ' 项失败');
process.exit(failures === 0 ? 0 : 1);
