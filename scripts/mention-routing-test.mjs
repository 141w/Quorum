#!/usr/bin/env node
/**
 * 群聊路由边界的真实单元测试。
 *
 * 直接 import 编译产物里的路由纯函数，用构造的 cfg 断言匹配行为：
 * 邮箱不误命中、长名字不重复命中、多 @ 超限、别名生效。
 * 这些是 T4 修过的边界，原来一条测试都没有。
 */
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const dist = join(here, '..', 'dist', 'quorum.js');

let failures = 0;
function check(name, cond, extra = '') {
  console.log((cond ? '  PASS ' : '  FAIL ') + name + (cond || !extra ? '' : ' — ' + extra));
  if (!cond) failures++;
}

async function main() {
  const mod = await import('file://' + dist);
  // 这些函数没有 export，只能通过内部符号拿；拿不到就明确失败而不是静默跳过。
  const fn = mod.mentionedMembers || mod.__mentionedMembers;
  if (typeof fn !== 'function') {
    console.log('  FAIL 无法访问 mentionedMembers（未导出）');
    process.exit(1);
  }

  const cfg = {
    agents: [
      { id: 'claude', displayName: 'Claude', runtime: 'claude', role: 'member', dispatchable: true, wakeMode: 'consult' },
      { id: 'claude-code', displayName: 'Claude Code', runtime: 'claude-code', role: 'member', dispatchable: true, wakeMode: 'consult' },
      { id: 'worker', displayName: 'Worker', runtime: 'worker', role: 'member', dispatchable: true, wakeMode: 'consult' },
      { id: 'manual-one', displayName: 'ManualOne', runtime: 'manual-one', role: 'member', dispatchable: false, wakeMode: 'manual' },
    ],
    quorum: { aliases: { worker: ['小工'] } },
  };

  const ids = (text) => fn(cfg, text).map((a) => a.id);

  // 1) 邮箱不误命中
  check('user@claude.com 不触发', ids('请联系 user@claude.com 处理').length === 0, JSON.stringify(ids('请联系 user@claude.com 处理')));

  // 2) 词边界
  check('@worker2 不命中 worker', ids('@worker2 你好').length === 0, JSON.stringify(ids('@worker2 你好')));
  check('@worker 命中', ids('@worker 你好').includes('worker'), JSON.stringify(ids('@worker 你好')));

  // 3) 长名字优先，不重复命中。
  // 注意 displayName 是「Claude Code」（带空格），@ 后必须原样跟这个名字；
  // 用它测「@claude 不会顺带命中 claude-code」这层掩码语义。
  const cc = ids('@Claude Code 帮我看看');
  check('@Claude Code 只命中 claude-code', cc.length === 1 && cc[0] === 'claude-code', JSON.stringify(cc));
  const onlyClaude = ids('@claude 帮我看看');
  check('@claude 不误命中 claude-code', onlyClaude.length === 1 && onlyClaude[0] === 'claude', JSON.stringify(onlyClaude));

  // 3b) CJK / 标点边界：中文群聊里 @ 前面常直接跟汉字或标点。
  for (const t of ['请@worker 看下', '，@worker 帮看', '（@worker）', '你好**@worker**']) {
    check('CJK/标点边界命中：' + t, ids(t).includes('worker'), JSON.stringify(ids(t)));
  }

  // 4) 多个 @ 都能命中
  const multi = ids('@worker @claude 一起看');
  check('多 @ 各自命中', multi.includes('worker') && multi.includes('claude'), JSON.stringify(multi));

  // 5) 自定义别名
  check('自定义别名生效', ids('@小工 看下').includes('worker'), JSON.stringify(ids('@小工 看下')));

  // 6) 不可派发的成员不进派发列表
  check('manual 成员不被派发', !ids('@ManualOne 你好').includes('manual-one'), JSON.stringify(ids('@ManualOne 你好')));

  console.log(failures === 0 ? '\n群聊路由边界测试全部通过' : '\n有 ' + failures + ' 项失败');
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error('测试异常：', err && err.message || err);
  process.exit(1);
});
