# OMB 会诊页收尾（T1–T6）总结报告

- 日期：2026-11-25
- 计划来源：`docs/superpowers/plans/2026-11-24-omb-shell-polish.md`
- 基线：`a8e51a3`（线程跟随 OCR 修复完成）
- 目标状态：**complete**（goal-ecc553f6，revision 8）
- 代码规模：16 个文件，+1122 / −175 行，8 个提交

---

## 一、目标与背景

上一阶段（线程选中跟随）完成后，OMB 会诊页仍是「结构 1:1 的精致原型」：侧栏是字母占位、CLI Agent 走内置 xterm、默认入口还是旧工作台、设置按钮无响应。本目标把它收尾为**可直接作为默认主界面的正式版本**，严格对齐 NEXT_PLAN.md 的设计约定。

计划共 6 个任务，要求按依赖顺序推进，每批独立测试、提交并记录到 `docs/DELIVERY.md`，且**不得修改 `web/app.js` 主体**（该文件是封闭 IIFE，历史上多次融合尝试因此失败）。

## 二、执行顺序（与计划文档不同）

计划文档顺序为 T1→T6。实际执行时我调整为 **T2+T3 → T4 → T5（拆两批）→ T1 → T6**，理由：

- T1 是「翻开关」（切换默认入口）。若先做，用户在 T2–T5 完成前会看到字母占位、假头像、内置 xterm 的中间态。
- T2/T3 是纯前端视觉与数据，可独立验收，先做能尽早暴露品牌素材与 Bot 运行时问题。
- T4 风险最高（涉及原生窗口定位与权限），放在视觉稳定后单独攻坚。

## 三、逐任务交付

### T2 · 品牌 Logo + 活体 Bot + HUD 双尺寸

**新增 `web/omb-brand.js`（195 行）**，职责单一：

- **原厂品牌渲染**：复用 `web/assets/*.png`（claude/deepseek/chatgpt/opencode/opencode-dark/pi）与 quorum-logo.svg；对纯黑模板图（chatgpt/pi）用离屏 canvas `source-in` 按主题铺色（`#10a37f` / 深`#ffffff` 浅`#1d1d1f`），结果按主题缓存。
- **活体 Bot**：活跃态动态 `import('./vendor/bots/index.js')` 调 `createBotMark`；`idle` / `prefers-reduced-motion` / 无素材时回落静态图。
- **生命周期**：`mountBot` 返回的 mark 存入 Map，`disposeAllBots` 在重渲染/切肤/pagehide 时统一回收；`IntersectionObserver` 让不可见 Canvas 停止绘制。

**HUD 环双尺寸**（`hudMetrics()`）：

| 状态 | 环径 | 线宽 | Logo |
|---|---|---|---|
| 展开（280px 侧栏，54px 行高） | 40px | 3px | 22px |
| Rail（88px 侧栏，64px 行高） | 52px | 3.5px | 28px |

Rail 态悬停 400ms 弹出毛玻璃状态详情卡（名称/副标题/状态）。

**实测证据**：浏览器内 3 个活跃 Bot canvas 均创建（quorum 71×71、claude 99×99、pi 71×71）；Claude canvas 签名在 1200ms 内由 20811 → 22107（逐帧动画）；展开态 40px / Rail 态 52px+28px 与 400ms 详情卡均验证。

### T3 · 本机探测聚合 roster

子代理 `roster-t3` 在 `web/omb-data.js` 实现（写作用域隔离，未碰 omb.js/css/html）：

- `loadAgents()` 并发 `statusSnapshot()` + `getHosts()`；
- 剔除 `human` / `quorum`；
- 按厂商聚合（`claude-main` + `claude-consult` → `claude`「Claude Code」；`dsh-main` + `deepseek-web` → `deepseek`；`opencode/pi/codex/chatgpt/gemini/qwen/crush` 同理），状态取组内最高优先级（failed>waiting>working>done>idle），`open_threads` 求和，保留 `members` 原身份数组；
- 合入 `/v1/hosts` 中 `installed=true` 但未注册的 CLI（idle 态，标注「未注册」）。

**实测证据**：壳内验收 roster 显示 `claude-main→Claude Code`、`dsh-main→DeepSeek`、`opencode-main→OpenCode`、`pi-consult→Pi Agent` 聚合，且 **`qwen` 自动出现**（hub.json 未注册但本机已装），`人类观察员` 已剔除。

### T4 · CLI 走默认终端，剥离内置 xterm

**壳侧**（`shell/src/main/desktop-pane.ts` +103 行）：

- `TERMINAL_CATALOG`：warp / iterm2 / ghostty / wave / terminal，每个带 `apps` 与 `bundleIds` 候选；
- `resolveTerminal()`：**按本机实际 `.app` 探测 bundleId**，不硬编码；
- `openTerminal(terminalId, rect)`：复用 `open()` 的定位 / 600ms 跟随 / 还原 / dispose 链路，键名 `terminal:<id>`；
- `openTerminalNative(terminalId)`：rect 为 null 时只用原生位置打开（避免 0×0 被钳成 200×120）；
- `listTerminals()` 供设置页；`specForKey()` 统一 close/restoreOriginal 的键解析。

**前端**：路由优先级改为 **桌面应用 > 默认终端 > 网页版 > 详情卡**；`CLI_RUNTIMES`（claude/opencode/codex/gemini/qwen/crush/dsh/pi）走 `shell.defaultTerminal`；**完全移除** omb.js 的 xterm/pty 实现、omb.html 的 xterm 脚本与 cli 槽位（`grep -c 'xterm|ptyTerm' web/omb.js` = 0）。

**实测证据**（`terminal-pane-test`，6/6）：

```
[state] {"agentId":"terminal:warp","appName":"WarpOss","active":true,"error":null,"needsAccessibility":false}
PASS 默认终端打开并激活 / 终端窗口已按请求矩形落位 / 可还原终端窗口
```

**关键发现**：本机安装的是 `WarpOss.app`（bundle `dev.warp.WarpOss`），而非计划文档写的 `dev.warp.Warp-Stable`。硬编码会失败，运行时探测才命中。

### T5 · 设置视图与顶栏真实联动（拆两批）

**T5a 设置视图**（点左下「终端与 Agents」或「Quorum 在线」进入右侧舞台）：

- 终端单选组（`listTerminals()` 探测，未安装禁用），切换即 `patchConfig({shell:{defaultTerminal}})` 持久化；
- 本机 Agent CLI 探测清单（版本 + 可用/缺失徽标）+ 重新扫描；
- 群主开关与模型下拉（`getConfig`/`quorumModels`/`saveQuorumModel`）；
- 外观分区切换 Midnight/Daylight。

**T5b 顶栏真实联动**：

- `#btnModel` 显示 `getConfig` 的真实群主模型（不再硬编码）；
- `#btnStop` 急停：有 working/waiting agent 时出现，调 `emergencyStop` 后刷新 roster；
- `#btnInspect` 巡检：调 `quorumReview`；
- **审批卡真实闭环**：Hub 线程的 `pendingQuestionJson` 渲染为审批卡，选项/自定义答案（IME 安全回车，`!e.isComposing`）经 `replyThread` 回写，提交后禁用并提示；失败时恢复可交互。

**实测证据**：终端切换 iterm2 → `patchConfig` 被调用且状态文案更新；探测清单 `claude 2.1.322 可用`、`codex 未安装 缺失`；模型名 `claude-opus-4-1`；审批卡点选项 → `replyThread('thr_x','采纳并实施')` + 「已提交」+ 按钮禁用；急停/巡检均被调用。

### T1 · 默认入口 + 真毛玻璃

- `window.ts`：默认视图改 `omb.html`；`--view=legacy` / `QUORUM_VIEW=legacy` 回退旧工作台；
- macOS 下 `backgroundColor` 改 `#00000000`（原 `#1d2022` 实色会盖死 vibrancy 透景）；
- `html/body/.omb-app` 背景改 `transparent`，仅右侧 `.stage` 涂实色 `var(--app)`；`.sidebar` 半透明 72% → 58%。

**实测证据**：`view-route-test` → `RESULT view=omb isOmb=true bg=#000000`；legacy → `view=index isOmb=false`。

### T6 · 全量验证 + OCR 评审

**OCR 评审**（会话 `4adf4a85`，范围 `a982849..HEAD`，12 文件，18m56s）：**1 critical / 4 high / 15 medium**，全部修复（`e3e353e`）。

关键修复：

- **CRITICAL**：`renderDetail` 在剥离 pty 时被误删，但 desktop/browser 降级路径仍在调用 → `ReferenceError`。已恢复并补 `no-terminal` 说明。
- **HIGH**：`close()` 用 `getApps()[key]` 查不到 `terminal:<id>` → 终端关闭不还原。抽出 `specForKey()`。
- **HIGH**：`openTerminalPane` 传 0×0 被钳成 200×120 小窗 → 改 null + `openTerminalNative`。
- **HIGH**：审批卡提交失败后按钮永久禁用 → 失败时恢复可交互。
- **MEDIUM 择要**：resize 补终端槽位分支、`showSettings` 先 `closeNative`、`updateStopButton` 防御 rosterCache、fire-and-forget 补 catch、view-route-test 路径与主文档判负、`defaultTerminalId` 增加「第一个已安装终端」兜底并修 `window.shell`/`shell()` 命名混淆。

**一条误报**：报告称 `parsePendingQuestion` 条件反了（`if (raw || ...)`）。核实实际代码为 `if (!raw || ...)`，正确；浏览器测试也证明审批卡能渲染，故未按报告改动。

## 四、Hub 重启与 getHosts 真实验证

旧 Hub（PID 72914）是重启前构建，`/v1/hosts` 返回 401，壳报「未知路由」。重启到新构建后：

```
defaultTerminal=warp
appPath=/Applications/WarpOss.app   ← 印证 T4 运行时探测的必要性
installedCli=claude@2.1.322, opencode@1.19.5, pi@1.5.2, qwen@1.0.0-preview
missingCli=codex, dsh, gemini, crush
```

壳桥（`shell.getHosts/listTerminals`）与 OMB 页面均消费到真实数据；新增 `hosts-bridge-test.cjs` 与 `omb-hosts-e2e.cjs` 两个固化验证脚本。

## 五、最终验证结果（本轮实测）

```
npm run verify        exit=0  16 套件全过、0 FAIL
omb-accept            17/17 PASS
terminal-pane-test    6/6
view-route-test       默认 omb / legacy 均通过
hosts-bridge-test     真实透传
Hub health            200
```

工作树干净；`web/app.js` 未被改动（最后提交仍是上轮 `1c5fbd5`）。

## 六、提交序列

| 提交 | 内容 |
|---|---|
| `a982849` | T2+T3 品牌 Logo/活体 Bot/HUD 双尺寸与探测聚合 roster |
| `370f385` | T4 CLI 走默认终端原生贴合，剥离 xterm/pty |
| `c61b23f` | T5 设置视图与顶栏真实联动 |
| `954091a` | T1 默认入口切换 + macOS 真毛玻璃 |
| `e3e353e` | T6 OCR 评审修复（1c/4h/15m） |
| `3b7a286` | 文档：T1–T6 与评审闭环 |
| `b7649e7` | Hub 重启后 getHosts 真实验证 |

## 七、遗留与建议

1. **真机毛玻璃需肉眼确认**：`screencapture` 在沙箱被拒，Daylight 下 58% 侧栏透明度的对比度需人眼核验。手动跑 `cd shell && env -u ELECTRON_RUN_AS_NODE ./node_modules/.bin/electron .`。
2. **`dsh` CLI 未安装**：探测显示缺失，故 `dsh-main` 只走桌面贴合（DeepSeek Harness.app），装了才能从终端启动。
3. **计划延后项未动**：卸载 `node-pty`/`@electron/rebuild`、删旧 `index.html`、Pi 动态扩展桥接——按计划留待稳定运行一轮后。
4. **可选探测的静默降级**：老版本 Hub 无 `/v1/hosts` 时不再刷错误，但设置页探测清单会为空（已有空态文案）。
