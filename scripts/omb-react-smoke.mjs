#!/usr/bin/env node
/** React/Astryx OMB 迁移的静态守护：入口、IconButton、Grid、窄侧栏、主题、构建链路。 */
import {readFileSync} from 'node:fs';
import {join} from 'node:path';

const ROOT = join(import.meta.dirname, '..');
const read = (path) => readFileSync(join(ROOT, path), 'utf8');
let pass = 0;
let fail = 0;
function check(name, ok) {
  if (ok) { pass++; console.log('  PASS ' + name); }
  else { fail++; console.log('  FAIL ' + name); }
}

const appHtml = read('web/app.html');
const windowTs = read('shell/src/main/window.ts');
const pkg = JSON.parse(read('package.json'));
const sidebar = read('web/app/Sidebar.jsx');
const settings = read('web/app/SettingsView.jsx');
const app = read('web/app/App.jsx');
const css = read('web/app/styles.css');
const main = read('web/app/main.jsx');
const hud = read('web/app/AgentHud.jsx');

check('壳加载 React 入口 app.html', windowTs.includes('web/app.html'));
check('app.html 加载 bundle 与数据桥', appHtml.includes('./dist/app.js') && appHtml.includes('./omb-data.js'));
check('app.html 不再加载 legacy omb.js', !appHtml.includes('./omb.js'));
check('设置按钮是 Astryx IconButton', sidebar.includes("from '@astryxdesign/core/IconButton'") && sidebar.includes('label="设置"'));
check('设置页使用 Astryx Grid', settings.includes("from '@astryxdesign/core/Grid'") && (settings.match(/<Grid/g) || []).length >= 2);
check('侧栏可拖拽且最小宽度放开到 96', app.includes('Math.max(96') && app.includes('startResize'));
check('窄侧栏进入 rail 只留头像', sidebar.includes('size < 168') && sidebar.includes("data-state={rail ? 'rail' : 'expanded'}"));
check('复用旧 OMB 视觉基座', css.includes('@import "../omb.css"'));
check('侧栏头像带 canvas 状态圆环（旧版 HUD）', hud.includes('canvas') && hud.includes('hud-ring') && hud.includes('hud-logo'));
check('rail 态圆环放大到 52/3.5/28', hud.includes('{size: 52, ring: 3.5, logo: 28}') && hud.includes('{size: 40, ring: 3, logo: 22}'));
check('AgentRow 使用 AgentHud 而非裸 Avatar', sidebar.includes('AgentHud') && !sidebar.includes('@astryxdesign/core/Avatar'));
check('主题 mode 跟随皮肤设置', main.includes('mode={mode}') && main.includes('resolveSkin(skin, dark)'));
check('data-skin 与 Astryx mode 同步', main.includes('document.documentElement.dataset.skin = resolved'));
check('Astryx 组件按皮肤强制 color-scheme', css.includes('html[data-skin="midnight"] #root *') && css.includes('html[data-skin="daylight"] #root *'));
check('构建脚本存在并接入 verify', pkg.scripts['build:web'] && pkg.scripts.verify.includes('build:web'));

console.log('\nomb-react-smoke: ' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);