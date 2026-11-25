# Quorum 下一步执行计划：OMB 前端视觉收尾与默认终端联动（2026-11-24）

> 目标：解决上轮验收核查出的 5 项偏差，将 [web/omb.html](../../../web/omb.html) 从“结构原型”收尾为**可直接作为默认主界面的正式版本**，严格对齐 `NEXT_PLAN.md` 的设计约定。
> 前置基线：commit `a8e51a3`（编排内核 v2 + OMB 基础联动 + 16 套件 verify 全绿）。

---

## 任务总览（T1–T7 全部完成）

| 序号 | 任务 | 状态 | 核心目标 | 涉及文件 |
| :--- | :--- | :--- | :--- | :--- |
| **T1** | **真毛玻璃透景 & 默认入口切换** | ✅ 已提交 | 解除底层实色背景遮挡，让左侧侧栏透出 macOS 原生 Vibrancy；默认启动进入 `omb.html` | `shell/src/main/window.ts`、`web/omb.css` |
| **T2** | **原厂品牌 Logo + 活体 Canvas Bot 接入** | ✅ 已提交 | 替换单字母 `C/D/O/P` 占位，接入 `web/assets/*.png` 与 `web/vendor/bots/` 活体动画，修正展开/Rail 环尺寸 | `web/omb.js`、`web/omb-brand.js`、`web/omb.css` |
| **T3** | **本机探测聚合 Roster（去重内部角色）** | ✅ 已提交 | 结合 `/v1/hosts` 自动展示本机已安装 Agent，过滤 `human`，同厂商 `-main`/`-consult` 合并为一行 | `web/omb-data.js`、`web/omb.js` |
| **T4** | **CLI Agent 改走默认终端（Warp）唤起/贴合** | ✅ 已提交 | 剥离 OMB 页内置 `xterm/pty`，CLI Agent 按 `shell.defaultTerminal` 走 `DesktopPaneHost` 唤起贴合外部终端 | `shell/src/main/desktop-pane.ts`、`src/host-discovery.ts`、`web/omb-data.js`、`web/omb.js` |
| **T5** | **设置视图、顶栏真操作与真实交互接通** | ✅ 已提交 | 接通左下角「终端与 Agents」「设置 ⚙」、右上角真实参会头像/模型切换/巡检/急停、审批卡与群聊真实闭环 | `web/omb.html`、`web/omb.js`、`web/omb.css`、`web/omb-data.js` |
| **T6** | **回归验证、截图核验与 OCR 评审闭环** | ✅ 已提交 | 扩充 `omb-smoke` / `omb-accept` 断言，跑全量 `npm run verify` 与真机视觉截图，完成 OCR 评审 | `scripts/omb-smoke.mjs`、`shell/scripts/omb-accept.cjs`、`docs/DELIVERY.md` |
| **T7** | **检阅缺陷修复（4 P0 + 3 P1）** | ✅ 已提交 (908aaa2) | 修复 2026-11-25 检阅发现的头像溢出、活体 Bot 被误杀、IO 死循环、设置接口错配、群聊仍回落 MOCK、窗口拖拽/交通灯重影与 `Terminal.app` 漏扫 | `web/omb.css`、`web/omb.js`、`web/omb-brand.js`、`web/omb-data.js`、`web/omb.html`、`shell/src/main/desktop-pane.ts`、`src/host-discovery.ts` |

---

## 分任务详细规格与验收标准

### Task 1：真毛玻璃透景与默认入口切换
- **问题现状**：
  1. `shell/src/main/window.ts` 保留了 `backgroundColor: '#1d2022'`，导致 macOS `vibrancy: 'under-window'` 被窗口底色盖死；
  2. `web/omb.css` 在 `body` 和 `.omb-app` 上均写了不透明 `background: var(--app)`（`#121212`），左侧 `.sidebar` 无法透出桌面壁纸；
  3. 壳默认仍加载旧版 `index.html`，需传 `--view=omb` 才能进入新版。
- **实施方案**：
  1. `shell/src/main/window.ts`：macOS 下移除实色 `backgroundColor`（改为 `'#00000000'`），保持 `vibrancy: 'under-window'` 与 `visualEffectState: 'active'`；默认视图切为 `omb`（保留 `--view=legacy` / `QUORUM_VIEW=legacy` 回退旧工作台）；
  2. `web/omb.css`：`html, body, .omb-app` 改为 `background: transparent`；仅右侧 `.stage` 涂实色 `background: var(--app)`；左侧 `.sidebar` 调整半透明层 `color-mix(in srgb, var(--panel) 58%, transparent)`，兼顾毛玻璃透景与 4.5:1 文字可读性（Midnight / Daylight 双皮肤均核验）。
- **验收标准**：Electron 壳直接 `npm start` 启动即进入 `omb.html`，左侧栏可清晰透出桌面模糊色彩，右侧舞台保持 `#121212` / `#fcfcfc` 沉稳底色。

---

### Task 2：原厂品牌 Logo + 活体 Canvas Bot 接入与环尺寸校准
- **问题现状**：
  1. `web/omb.js` 的 `makeHud()` 和 `.speaker-avatar` 仅渲染了单字母 `C / D / O / P`；
  2. 展开态侧栏行高 `54px`，但 `--hud-size: 60px` 撑破行高；
  3. 未复用已移植好的 `web/vendor/bots/index.js`（BotActor + Clawd 精灵表）。
- **实施方案**：
  1. 抽取轻量品牌素材解析器（复用 `web/assets/claude.png`、`deepseek.png`、`chatgpt.png`、`opencode-dark.png`、`opencode.png`、`pi.png`、`quorum-logo.svg`；对纯黑 PNG `chatgpt` / `pi` 按深浅主题用离屏 canvas `source-in` 铺品牌色 `#10a37f` / `#ffffff`）；
  2. **HUD 环双尺寸适配**：
     - 展开态（`280px` 侧栏、`54px` 行高）：HUD 环 `40px`（线宽 `3px`，内 logo `22px`），视觉呼吸感对齐 OpenMausBot `36px–40px` 头像比例；
     - 折叠 Rail 态（`88px` 侧栏）：HUD 环 `52px`（线宽 `3.5px`，内 logo `28px`），且在 Rail 态下悬停 400ms 弹出毛玻璃状态详情卡片；
  3. **活体 Bot 挂载与回收**：
     - `idle` 空闲态：展示原厂多色品牌 Logo；
     - `working / waiting / done` 活跃态：动态 `import('./vendor/bots/index.js')` 调用 `createBotMark(canvas, vendorKey, isLight, { size, state }, fallback, true)` 渲染活体小机器人动画；
     - 在 `renderRoster()` 刷新或切肤时，统一调用旧实例的 `mark.dispose()` 防止 Canvas 与定时器泄漏；
  4. **会话页气泡头像**：`.speaker-avatar`（`20px`）与顶部 `#memberFaces`（`24px`）全部替换为真实原厂品牌 Logo（群主使用清晰版 Quorum 标）。
- **验收标准**：展开态与 Rail 态均无字母占位符，无圆环裁切；模拟或真实触发 `working` 状态时 Claude/DeepSeek/Pi 正确播放活体 Bot 动画，回落 `idle` 时平滑还原为原厂 PNG Logo。

---

### Task 3：左侧 Agent 列表按本机探测 + 厂商聚合
- **问题现状**：
  1. `web/omb-data.js` 直接把 `hub.json` 的 8 个内部身份全部铺在左侧栏，出现“人类观察员”以及两个 Claude、两个 DeepSeek；
  2. 没有消费已落地的 `window.shell.getHosts()`（`/v1/hosts` 本机探测结果）。
- **实施方案**：
  1. `loadAgents()` 并发调用 `statusSnapshot()` 与 `getHosts()`；
  2. 剔除 `role === 'human'` / `id === 'human'`；
  3. **按厂商/工具聚合**：定义归一化归组规则（`claude-main` + `claude-consult` → `claude`「Claude Code」；`dsh-main` + `deepseek-web` → `deepseek`「DeepSeek」；`opencode-*` → `opencode`「OpenCode」；`pi-*` → `pi`「Pi Agent」；`codex-*` → `codex`「Codex」；`chatgpt-*` → `chatgpt`「ChatGPT」）：
     - 聚合后的 `state` 取组内最高优先级（`failed > waiting > working > done > idle`）；
     - `open_threads` 取组内总和；
     - 副标题按打开方式动态展示（如 `默认终端: Warp · 会诊中` / `桌面应用 · 1 项待确认` / `网页版 AI · 空闲`）；
  4. **合入本机自动探测项**：`/v1/hosts` 中 `installed === true` 但尚未注册进 `hub.json` 的 CLI Agent（如已装 `codex` 或 `gemini`），自动出现在左侧栏（状态 `idle`，点击同样可通过默认终端唤起）。
- **验收标准**：左侧栏不再出现 `人类观察员` 和重复厂商项；本机实际安装的 Agent 自动可见，与 `GET /v1/hosts` 探测结果一致。

---

### Task 4：CLI Agent 改走默认终端（Warp 等）原生唤起/贴合，剥离 OMB 内置 xterm
- **问题现状**：
  1. `web/omb.html` 与 `web/omb.js` 仍嵌入 `xterm.js` 并调 `openPty` 跑内置终端；
  2. 虽已支持在设置中配置 `shell.defaultTerminal = 'warp'`，但点击左侧 CLI Agent 时未读取该配置。
- **实施方案**：
  1. 扩展 `shell/src/main/desktop-pane.ts`：
     - 内置主流 macOS 终端 `TERMINAL_APPS` 映射表（`warp`: `dev.warp.Warp-Stable` / `Warp`、`iterm2`: `com.googlecode.iterm2` / `iTerm2`、`ghostty`: `com.mitchellh.ghostty` / `Ghostty`、`wave`: `dev.commandline.waveterm` / `Wave`、`terminal`: `com.apple.Terminal` / `Terminal`）；
     - 新增 `openTerminal(terminalId, rect)`（或扩展 `open()` 支持 `terminal:<id>` 键），完全复用 `DesktopPaneHost` 经 OCR 验证过的窗口定位、600ms 跟随防脱位、离开归还原位与 `dispose()` 清理逻辑；
  2. 扩展 `shell/src/main/ipc.ts` 与 `shell/src/preload/index.ts`：暴露 `openTerminalPane(terminalId, rect)`（或复用 `openDesktopPane` 传 `terminal:<id>`）；
  3. 修改 `web/omb-data.js` 的 `openAgentNative(agent)` 路由优先级：
     - 桌面应用 Agent（如 `dsh`）→ `desktop` 贴合 `DeepSeek Harness.app`；
     - CLI 类 Agent（`claude / codex / opencode / pi / gemini / qwen`）→ 读取 `getHosts().defaultTerminal`（默认 `warp`），走 `terminal` 贴合用户选定的默认终端窗口（如 `Warp.app`）；
     - 网页版 Agent（`chatgpt-web` / `deepseek-web` 且无桌面端）→ `web` 全屏 `WebContentsView`；
  4. 移除 `web/omb.html` 与 `web/omb.js` 中的 `vendor/xterm/` 脚本/样式、`<div id="cliPaneSlot">` 及 `pty*` 相关代码，将 `.native-bar` 精简为右上角不占纵向高度的半透明悬浮胶囊（或极简返回条），让原生窗口/网页 100% 铺满右侧舞台。
- **验收标准**：点击左侧 `Claude Code` / `Pi` / `OpenCode` 时，右侧不再出现内置 xterm，而是精准唤起并贴合 `Warp`（或在设置页切换后的其他默认终端）原生窗口；切回 `Quorum` 会诊页时，外部终端窗口自动归还原位置与尺寸。

---

### Task 5：打通 OMB 设置视图、顶栏真操作与真实交互
- **问题现状**：
  1. 左下角 `#btnTerminals`（终端与 Agents）与 `#btnSettings`（设置 ⚙）无点击响应；
  2. 右上角 `#btnModel` 被临时绑成了切深浅色皮肤，`#memberFaces` 为写死假数据，`#btnInspect` 未绑真实巡检，缺少急停按钮；
  3. 审批卡片点击仅改了背景色，未回写 Hub。
- **实施方案**：
  1. **OMB 内置设置视图**（点击左下角 `#btnTerminals` 或 `#btnSettings` 切入右侧舞台，采用同一套 Midnight/Daylight 令牌）：
     - **终端与 Agents 分区**：展示 `getHosts()` 探测到的本机终端清单（可单选切换 `shell.defaultTerminal` 并立即 `patchConfig` 持久化）+ 已探测到的本机 Agent CLI 版本与 Hub 注册状态 + 「重新扫描」按钮；
     - **群主 Quorum 与模型分区**：开关 `quorum.enabled` / `mode (auto|suggest)`、配置 BaseURL / API Key / 模型（调 `quorumModels` / `saveQuorumModel`）；
     - **外观分区**：切换 Midnight（深色）/ Daylight（浅色）皮肤；
  2. **顶栏真实联动**：
     - `#memberFaces` 由真实 `roster` 中已安装/在线的 Agent 动态渲染真实品牌 Logo，当前处于 `working` 的成员带呼吸环；
     - `#btnModel` 从 `getConfig()` 读取真实群主模型名，点击展开模型/设置快捷菜单；
     - `#btnInspect` 绑定 `window.shell.quorumReview()`；当有任意 Agent 处于 `working` 或群主巡检中时显示 `■ 急停` 胶囊按钮绑定 `window.shell.emergencyStop()`；
  3. **真实会话与审批联动**：
     - 群聊频道消息真正从 `snapshot().groupMessages` 读取（修正当前 `loadMessages()` 在群聊模式下误读 `threads[0]` 的问题，区分为：点 Quorum 看真实群聊频道 + 会诊折叠摘要行 `PeerCompactRow`；点具体线程看该线程详情；点折叠行右侧滑出 `PeerExchange` 抽屉展示该线程完整消息）；
     - 内联审批卡 / `manual` 待回复卡点击选项或输入框回车后，调用 `window.shell.replyThread(threadId, answer)` 或 `sendGroupMessage` 真正闭环。
- **验收标准**：左下角设置页能真实切换默认终端并持久化；顶栏巡检/急停/模型显示均为真实数据；点 Quorum 显示真实群聊频道与会诊折叠条目，点折叠条滑出真实 `PeerExchange` 往来。

---

### Task 6：全量验证、真机视觉核验与 OCR 评审闭环
1. 更新 `scripts/omb-smoke.mjs` 与 `shell/scripts/omb-accept.cjs`，覆盖上述 T1–T5 全部新契约（品牌 Logo img/canvas 存在、无重复厂商/无 human 行、CLI Agent 路由到默认终端、设置页切换默认终端、群聊频道与线程分流）；
2. 运行全量回归：`npm run verify` + `npm --prefix shell run omb-accept` + 真机桌面贴合验证；
3. 检查真机截图（展开态、Rail 态、设置页、浅色 Daylight 皮肤），确认毛玻璃、Logo 清晰度、圆环比例无裁切；
4. 执行一轮 OCR 代码评审，清零 Critical / High 项并将结果记录进 `docs/DELIVERY.md`。

---

### Task 7：检阅修复清单（2026-11-25 对 `430952e` 检阅发现的 7 项缺陷）

> 检阅来源：人工核对真机验收截图 `/tmp/omb-accept/omb-shell-accept.png`（及 `-rail.png`）与前后端契约源码（`src/http.ts`、`web/omb*.{js,css,html}`、`shell/src/main/desktop-pane.ts`）。必须全部修复并重新截图核验后再收口。

#### P0-1 · 修复消息流头像与顶栏图标溢出（截图实锤：512px 原图遮挡半个聊天区）
- **位置**：`web/omb.css` 第 77 行（`.quorum-mark`）、第 85 行（`.member-face`）、第 95 行（`.speaker-avatar`）
- **根因**：`.speaker-avatar` 缺少 `overflow: hidden` 以及 `.speaker-avatar img { width: 100%; height: 100%; object-fit: contain; display: block; }`，导致 `OMBBrand.renderBrand()` 插入 512×512 PNG 后直接撑破 20px 容器盖住上方聊天内容；`.quorum-mark` 与 `.member-face` 同样缺少 `overflow: hidden` 及 `img` 约束。
- **修复**：为 `.speaker-avatar`、`.member-face`、`.quorum-mark` 补齐 `overflow: hidden`，并添加 `img { width: 100%; height: 100%; object-fit: contain; display: block; }`。

#### P0-2 · 修复 `renderFaces()` 误杀左侧活体 Bot
- **位置**：`web/omb.js` 第 275 行
- **根因**：`renderFaces()` 开头误调用了 `disposeAllHudBots()`，而 `boot()`、侧栏折叠、皮肤切换均在 `renderRoster()` 之后紧跟调用 `renderFaces()`，瞬间把左侧栏刚挂好的所有活体 Bot 销毁。
- **修复**：删除 `renderFaces()` 中的 `disposeAllHudBots()` 调用（Bot 生命周期统一由 `renderRoster()` 与 `pagehide` 管理）。

#### P0-3 · 修复 `observeBot()` 的 `IntersectionObserver` 初始回调死循环重挂与未退订泄漏
- **位置**：`web/omb-brand.js` 第 167–192 行
- **根因**：`mountBot()` 挂载完 Bot 后立即 `botObserver.observe(host)`，浏览器会马上派发一次 `isIntersecting === true` 回调；回调未检查 `botMarks.has(n)` 便再次调 `mountBot()`，导致刚创建的 Canvas 被立刻销毁重建；且 `releaseBot()` / `disposeAllBots()` 从未 `botObserver.unobserve(host)`，脱离文档的旧节点持续滞留在 Observer 中。
- **修复**：
  1. 在 `isIntersecting` 分支先判断 `if (botMarks.has(n)) continue;`；
  2. 在 `releaseBot(host, unobserve)` / `disposeAllBots()` 中对已移除节点执行 `botObserver?.unobserve(host)`。

#### P0-4 · 修复设置页「群主开关」静默失效与「群主模型」抛 `TypeError`
- **位置**：`web/omb.js` 第 573–590 行、第 676–691 行（对照 `src/http.ts` 第 222–276 行）
- **根因**：
  1. 后端 `PATCH /v1/config` 只处理 `body.shell`，完全忽略 `body.quorum`；前端 `#quorumEnabled` 调 `patchConfig({ quorum: { enabled } })` 静默无效；
  2. 后端 `GET /v1/quorum/models` 返回对象 `{ current: { model, baseUrl, apiKeyMask, configured }, ... }` 而非数组；前端直接 `(models || []).forEach(...)` 必抛 `TypeError`，且 `saveQuorumModel` 需要带上配置所需字段或按 `setQuorumConfig({ model })` 更新。
- **修复**：
  1. `#quorumEnabled` 改调 `window.shell.setQuorumConfig({ enabled: qEnabled.checked })`；
  2. `#quorumModel` 按 `quorumModels()` 真实返回结构读取 `current.model`（与已知模型/当前模型渲染选项或可编辑输入），变更时调用正确的保存接口（`setQuorumConfig({ model })` 或补全 BaseURL/Key 后调用 `saveQuorumModel`），并同步刷新顶栏 `#btnModel` 文案。

#### P1-5 · 修复设置页打开后无法经左侧栏切走 & 顶栏 `#btnModel` 误绑切皮肤
- **位置**：`web/omb.js` 第 385–445 行、第 745–752 行
- **根因**：
  1. `showConsultation()` 与 `showAgentNative()` 未隐藏 `#settingsView`，打开设置后点左侧 Quorum 或任何 Agent，设置页仍盖在上方；
  2. `#btnModel`（显示真实模型名如 `step-3.7-flash`）的 click 事件仍遗留着原型阶段的「切换 Midnight/Daylight 皮肤」逻辑。
- **修复**：
  1. 在 `showConsultation()` 与 `showAgentNative()` 开头调用 `hideSettings()`（或 `$('#settingsView').hidden = true`）；
  2. `#btnModel` 点击改为打开设置页并定位/聚焦到「群主模型」区域（深浅色皮肤统一在设置页外观区切换）。

#### P1-6 · 补齐 T5 遗漏：群聊频道读取真实 `snapshot().groupMessages`，不再空线程时强塞 MOCK 假数据
- **位置**：`web/omb-data.js` 第 142–172 行
- **根因**：壳内模式下 `loadMessages()` 仍去读 `s.threads()[0]`，导致线程为空时直接渲染写死的 `MOCK_MESSAGES`（真机截图里出现假对话，真实发送的群聊消息刷新即丢）。
- **修复**：壳内模式下 `loadMessages()` 读取 `s.snapshot()` 中的 `groupMessages` 与 `threads` 摘要（渲染真实群聊气泡 + 活跃会诊的 `PeerCompactRow` 折叠条，点击折叠条在 `PeerExchange` 抽屉中按 `getThread(id)` 加载真实往来）；无消息时展示干净的空态提示，**仅在无 `window.shell` 的纯浏览器预览模式下回落 `MOCK_MESSAGES`**。

#### P1-7 · 修复 macOS 原生交通灯重影、顶栏不可拖拽与 `Terminal.app` 漏扫
- **位置**：`web/omb.html` 第 16–19 行、`web/omb.css` 第 36 行 & 第 68 行、`shell/src/main/desktop-pane.ts` 第 108 行、`src/host-discovery.ts` 第 66 行
- **修复**：
  1. 壳内（存在 `window.shell`）隐藏 `.traffic-row` 里的 3 个手画 `.dot` 假圆点，保留 `72px` 原生交通灯占位，并为 `.traffic-row` 与 `.stage-head` 加上 `-webkit-app-region: drag`（内部可点按钮加 `-webkit-app-region: no-drag`）；
  2. `DesktopPaneHost.resolveTerminal()` 与 `src/host-discovery.ts` 的 `appDirs()` 补上 `/System/Applications/Utilities`，确保 macOS 自带 `Terminal.app` 正确探测为 `installed: true`。

#### T7 验收标准（必须附带截图与运行证据）
1. 在 `scripts/omb-smoke.mjs` 与 `shell/scripts/omb-accept.cjs` 中增加回归断言：
   - 所有 `.speaker-avatar img`、`.member-face img`、`.quorum-mark img` 的渲染宽高 ≤ 容器尺寸（防止 512px 溢出复发）；
   - `boot()` 后活跃 Agent 的 Bot Canvas 保持存活（未被 `renderFaces()` 销毁）；
   - 打开设置页无 console error、`quorumEnabled` 改动落盘生效、从设置页点左侧栏可正确隐藏设置页；
   - 壳内群聊页显示真实 `groupMessages` 而非 `MOCK_MESSAGES`；
   - `listTerminals()` 与 `getHosts()` 均能探测到 `Terminal.app`（`installed: true`）。
2. 重跑 `npm run verify` + `npm --prefix shell run omb-accept`，人工目视检查新生成的 `/tmp/omb-accept/omb-shell-accept.png` 与 `omb-shell-accept-rail.png` 确认视觉干净无溢出。

---

## 延后项（明确不塞进本轮，保持单轮聚焦）
- 从 `shell/package.json` 彻底卸载 `node-pty` / `@electron/rebuild` 及删除旧版 `index.html`（待新版 OMB 稳定运行一轮、确认无需 `--view=legacy` 回退后再做清理）；
- Pi 动态扩展桥接（绕过 60s 原生 MCP 超时）与 Codex 双入口配置安装器（属于安装器增强，另起小迭代）。
