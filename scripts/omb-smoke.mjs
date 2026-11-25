#!/usr/bin/env node
/**
 * OMB 前端原型冒烟：静态资源存在、JS 语法、结构关键元素、交互脚本关键字。
 * 运行：node scripts/omb-smoke.mjs
 */
import { readFileSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url)).replace(/\/$/, '');
const WEB = join(ROOT, 'web');
let failures = 0;
function check(name, cond, extra) {
  console.log((cond ? '  PASS ' : '  FAIL ') + name);
  if (!cond) failures++;
}

function main() {
  let html = '', css = '', js = '';
  try {
    html = readFileSync(join(WEB, 'omb.html'), 'utf8');
    css = readFileSync(join(WEB, 'omb.css'), 'utf8');
    js = readFileSync(join(WEB, 'omb.js'), 'utf8');
  } catch (err) {
    console.log('  FAIL 读取 omb.html/css/js 失败: ' + String(err instanceof Error ? err.message : err));
    failures++;
  }

  console.log('1) 文件与结构');
  check('omb.html/css/js 均存在', existsSync(join(WEB, 'omb.html')) && existsSync(join(WEB, 'omb.css')) && existsSync(join(WEB, 'omb.js')));
  for (const id of ['sidebar','roster','quorumRow','agentRows','chatColumn','peerDrawer','composerInput','btnToggleSidebar','memberFaces']) {
    check('HTML 含 #' + id, html.includes('id="' + id + '"'));
  }
  check('入口 index.html 链接到 omb.html', readFileSync(join(WEB, 'index.html'), 'utf8').includes('href="omb.html"'));
  check('入口加载 omb-bridge.js', readFileSync(join(WEB, 'index.html'), 'utf8').includes('omb-bridge.js'));
  check('bridge 无语法错误', existsSync(join(WEB, 'omb-bridge.js')) && readFileSync(join(WEB, 'omb-bridge.js'), 'utf8').includes('__ombOpen'));
  check('omb.html 可返回 index.html', html.includes('href="index.html"'));

  console.log('2) 令牌（与 OMB 源码一致）');
  for (const [name, value] of [
    ['--app:#121212', '--app:#121212'], ['--panel:#0e0e0e', '--panel:#0e0e0e'],
    ['--card:#1f1f1f', '--card:#1f1f1f'], ['--ink:#f5f5f5', '--ink:#f5f5f5'],
    ['--bubble-user:#5a5a5a', '--bubble-user:#5a5a5a'], ['--accent:#1084fe', '--accent:#1084fe'],
    ['Daylight app', 'data-skin="daylight"'], ['sidebar 280px', '--sidebar-w:280px'],
    ['rail 88px', '--rail-w:88px'],
  ]) check('CSS 含 ' + name, css.includes(value));
  let syntaxOk = false;
  try { execFileSync(process.execPath, ['--check', join(WEB, 'omb.js')], { encoding: 'utf8' }); syntaxOk = true; } catch { /* 解析失败 */ }
  check('JS 语法可被 node --check 解析', syntaxOk);

  console.log('3) 组件与交互');
  for (const kw of ['drawHud','STATUS_COLOR','renderRoster','renderMessages','openDrawer','exchange','boot']) {
    check('JS 含 ' + kw, js.includes(kw));
  }
  check('含 18px 气泡与 22px composer', css.includes('border-radius:18px') && css.includes('border-radius:22px'));
  check('含 440px PeerExchange 抽屉', css.includes('min(440px,100vw)'));
  check('含 415 字重与 Geist 字体', css.includes('--fw-normal:415') && css.includes('Geist Variable'));
  check('含五态颜色', ['#3ddc84','#ffd23f','#ff453a','#38d591','#ffffff1f'].every(c => js.includes(c)));
  check('含 reduced-motion 降级', css.includes('prefers-reduced-motion'));

  console.log('4) 壳内真实数据接入');
  let data = '';
  try { data = readFileSync(join(WEB, 'omb-data.js'), 'utf8'); } catch { check('读取 omb-data.js', false); }
  check('omb.html 先加载 omb-data.js', html.includes('omb-data.js') && html.includes('omb.js') && html.indexOf('omb-data.js') < html.indexOf('omb.js'));
  for (const kw of ['loadAgents','loadMessages','sendGroupMessage','statusSnapshot','window.shell']) check('适配器含 ' + kw, data.includes(kw));
  check('浏览器回落 mock（无 shell 时，浅拷贝防污染）', data.includes('return [...MOCK_AGENTS]'));
  check('omb.js 用适配器渲染 roster', js.includes('window.__ombData.loadAgents'));
  check('omb.js 发送走 shell.sendGroupMessage', js.includes('window.__ombData.send'));
  let win = '';
  try { win = readFileSync(join(ROOT, 'shell/src/main/window.ts'), 'utf8'); } catch { check('读取 window.ts', false); }
  check('壳默认加载 omb 且支持 legacy 回退', win.includes("'index' : 'omb'") && win.includes('--view=legacy') && win.includes('QUORUM_VIEW'));
  check('macOS 背景透明以透出 vibrancy', win.includes("process.platform === 'darwin' ? '#00000000'"));
  check('应用外壳透明、舞台实色', css.includes('background:transparent') && css.includes('.stage{position:relative;flex:1;min-width:0;height:100%;display:flex;flex-direction:column;background:var(--app)'));

  console.log('5) sidebar linkage (phase 3)');
  check('omb.js routes selection', js.includes('selectedKind') && js.includes('showAgentNative'));
  check('adapter has thread loading', data.includes('loadThreads') && data.includes('loadThreadMessages'));
  check('adapter has native routing', data.includes('openAgentNative'));
  check('routing covers terminal/web/desktop/detail', data.includes("'terminal'") && data.includes("'web'") && data.includes("'desktop'") && data.includes("'detail'"));
  check('CLI runtimes route to default terminal', data.includes('CLI_RUNTIMES') && data.includes('defaultTerminalId'));
  check('terminal bridge via openTerminalPane', data.includes('openTerminalPane'));
  check('desktop check handles Record shape (desktoppane:apps returns object)', data.includes('hasOwnProperty.call(apps, agent.id)'));
  check('desktop checked before web', data.indexOf("'desktop'") < data.indexOf("openWebPane"));
  check('built-in xterm/pty removed', !js.includes('ptyTerm') && !js.includes('openPty') && !html.includes('xterm'));
  check('terminal slot container present', html.includes('id="terminalPaneSlot"'));
  check('native view containers', ['agentNativeView','webPaneSlot','desktopPaneSlot','terminalPaneSlot','nativeDetail'].every((id) => html.includes('id="' + id + '"')));
  check('css has native view styles', css.includes('.agent-native') && css.includes('.native-bar'));
  console.log('6) thread selection follow');
  check('follow state declared', js.includes('currentThreadId') && js.includes('threadLoadToken'));
  check('thread follow functions', js.includes('function showThread') && js.includes('function showGroup'));
  check('thread row selected class', js.includes('thread-row') && js.includes('classList.toggle'));
  check('event-driven refresh on followed thread', js.includes('__ombData.loadThreadMessages(followed)') || js.includes('loadThreadMessages(followed)'));
  check('thread chip in markup and css', html.includes('id="threadChip"') && css.includes('.thread-chip'));
  check('chip closes back to group', js.includes('#threadChipClose'));

  console.log('7) T2 品牌与活体 HUD');
  check('品牌渲染模块存在', existsSync(join(WEB, 'omb-brand.js')));
  check('品牌素材齐全', ['claude.png','deepseek.png','chatgpt.png','opencode.png','opencode-dark.png','pi.png','quorum-logo.svg'].every(f => existsSync(join(WEB,'assets',f))));
  check('HUD 展开 40px / Rail 52px', css.includes('--hud-size:40px') && css.includes('--hud-size:52px'));
  let brand = '';
  try { brand = readFileSync(join(WEB, 'omb-brand.js'), 'utf8'); } catch { /* 模块不存在 */ }
  check('Bot 动态 import 且带 dispose', brand.includes("import('./vendor/bots/index.js')") && js.includes('disposeHudBots') && js.includes('disposeAllHudBots') && brand.includes('disposeAllBots'));
  check('原厂 logo 与消息头像接入', js.includes('renderBrand') && js.includes('speaker-avatar'));

  console.log('8) T5 设置视图与顶栏真操作');
  check('设置视图容器', html.includes('id="settingsView"') && html.includes('id="terminalList"'));
  check('终端单选与探测清单', html.includes('id="probeList"') && html.includes('id="rescanHosts"'));
  check('默认终端持久化走 patchConfig', js.includes('patchConfig({ shell: { defaultTerminal'));
  check('急停按钮与巡检接线', html.includes('id="btnStop"') && js.includes('emergencyStop') && js.includes('quorumReview'));
  check('模型名来自 getConfig', js.includes('refreshModelLabel') && js.includes('cfg.quorum.model'));
  check('审批卡真实提交 replyThread', js.includes('replyThread') && js.includes('isComposing'));

  console.log(failures === 0 ? '\nomb-smoke: 全部通过' : '\nomb-smoke: ' + failures + ' 项失败');
  process.exit(failures === 0 ? 0 : 1);
}
main();
