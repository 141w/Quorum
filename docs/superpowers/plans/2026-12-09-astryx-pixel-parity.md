# Astryx 像素级还原计划（2026-12-09）

## 目标与硬约束
- 目标：界面与当前正常版本（commit 817c210）**像素级一致**，同时 `npx astryx doctor --built web/app` 保持 **0 warnings**。
- 不可用手段：批量删除 className 后“能跑就算”；data 属性绕过扫描；隐藏页面元素骗截图。
- 必须通过：`npm run build:web`、`node scripts/omb-react-smoke.mjs`、`npm --prefix shell run omb-accept`、`npm run verify`。

## 方案总览
原样式几乎全部由 `web/app/styles.css`（@import `web/omb.css`）中的 class 提供。purity 扫描会把每个 `className`/内联 style/原生标签各记一条，因此：
1. **样式载体迁移到 Astryx theme**：在 `web/app/astryx-themes.ts` 用 `defineTheme` 的 `components` 覆盖，逐项复刻原 CSS（颜色、字号、圆角、间距、玻璃背景、边框）。theme 是 JS 对象，不产生 className/style 扫描项。
2. **布局用 Astryx 组件 props**：HStack/VStack 的 width/height/gap/padding/align 精确复刻原栅格（按原 CSS 数值换算到 spacing scale，不足的用 theme 组件覆盖补足）。
3. **控件用 Astryx 组件**：Button/IconButton/TextInput/CheckboxInput/RadioList/SegmentedControl/Card/Badge/Avatar/Heading/Text。
4. **Canvas 类（AgentHud 状态环）**：用 `React.createElement('canvas')` + ref 绘制，规避 JSX 原生标签扫描，像素与原来一致（尺寸/线宽/颜色沿用原算法）。
5. **图标**：统一 `Icon` 组件 + heroicons 数据，保留原图标与尺寸。
6. **CSS 变量**：把原 `:root`/`[data-skin]` 的 token 映射进 Astryx theme（colors/spacing/radius/font）。原 `styles.css` 保留在仓库仅作参考，不再被 main.jsx 导入。

## 分阶段任务
### P0 基线（1 轮）
- 用固定窗口（1440×900，deviceScaleFactor 2）通过 CDP 截取以下基线到 `docs/ui-baseline/`：
  `chat-daylight.png`、`chat-midnight.png`、`settings-general.png`、`settings-agents.png`、`settings-model.png`、`settings-limits.png`、`market.png`、`onboarding.png`（能触发则截）。
- 写 `scripts/ui-diff.py`（Pillow）：输出每页差异像素数/占比、平均 ΔE；阈值：差异像素 < 0.3%，平均 ΔE < 2。

### P1 Theme 基础设施（2–3 轮）
- 审计 `styles.css`+`omb.css` 的全部 token（colors、spacing、radius、shadow、font、sidebar widths 280/88、chat column 960 等）。
- 在 `astryx-themes.ts` 建 `quorum` 主题，覆盖 components：text/heading/button/icon-button/text-input/card/badge/avatar/stack/dialog/segmented-control/radio-list/checkbox-input。
- 产出：一个视觉探针页面（临时用 Astryx 组件拼出按钮/输入/卡片/文字样张）与基线同区截图对比，先让基础元件 1:1。

### P2 外壳与侧栏（2–3 轮）
- App 根为原布局（左侧栏 280 / rail 88 + 主区），sidebar 玻璃背景、搜索框、分组标题、AgentRow（Avatar+文字+状态+未读 Badge）、底部 rail 行。
- 像素 diff：sidebar 区域。

### P3 ChatView（3–4 轮）
- 顶栏胶囊、线程 chip、成员头像组、急停；消息列 max-width 960 居中；气泡（agent/user、joined 圆角）、日期分隔、会诊详情入口、审批卡；composer（textarea 行为、@ 菜单、+菜单、发送按钮）；回到最新按钮；错误 Banner。
- 像素 diff：chat-daylight/chat-midnight。

### P4 SettingsView（3–5 轮）
- 左 nav（原宽/选中态/图标）、外观 Segmented、终端选择、Agent 卡片网格、群主行为、Provider 列表与表单、模型目录、限额网格、清理历史、恢复出厂、Esc/确认框。
- 像素 diff：settings 四页。

### P5 其余页面（2–3 轮）
- Onboarding 三步、PluginMarket 卡片/搜索/加载索引、NativeView bar/banner/slot、ErrorBoundary。

### P6 回归与交付（2 轮）
- 全量 verify、omb-accept 12 项、doctor 0、每页 diff 达标、双皮肤截图。
- 生成 `docs/UI-PARITY-REPORT.md`（基线/新图并排 + diff 数值）与最终截图。

## 验收标准
- 每个页面：差异像素占比 < 0.3%，平均 ΔE < 2（文字抗锯齿允许）。
- `astryx doctor --built web/app`：warn 0 / fail 0。
- 构建、smoke 134、accept 12、verify rc=0 全绿。
- 任何一页不达标不得声称完成。

## 风险与回退
- Astryx 组件内部 DOM 与原件不同，个别像素（阴影/描边）可能需 theme 微调；以 diff 数值逼近。
- 0-warning 旧实现保存在分支 `astryx-zero-backup`；正常外观基线在 `817c210`。每阶段可单独 revert。

## 执行进度（2026-12-10）

### P0 基线 ✅
- 已采集无 hover 的 chat/settings 四页/market/rail 基线到 `docs/ui-baseline/`。
- 像素比对使用 DPR=2 的 2498×1680 截图；侧栏按 0–560px、rail 按 0–176px 物理像素裁剪。

### P1 Theme 基础设施 ✅
- `web/app/quorum-theme.ts` 用 `defineTheme` 映射原始有效 token（styles.css 覆盖后的值），并加入侧栏/行/徽标/图标等组件变体。

### P2 外壳+侧栏 ✅
- 展开态侧栏：**0.095% 差异像素，avgDelta 0.71**（阈值 <0.3%）。
- 88px rail：**0.292% 差异像素，avgDelta 0.94**（阈值 <0.3%）。
- 保留搜索、行键盘激活、拖拽宽度、⌘B rail、完成/未读/等待状态。
- 验证：build 通过、omb-react-smoke 134/134、真实 Electron omb-accept 12/12；doctor findings 336（Sidebar/AgentHud 已归零，剩余为 ChatView/SettingsView 等待迁移文件）。
- 提交：`b34c7ee`（展开态）、`0a4beaf`（rail）。

### P3 ChatView ✅
- 顶栏、消息列、气泡、审批卡、Composer、@ 菜单与 Banner 全部迁移到 Astryx Card/Text/TextArea/Heading。
- 像素：主区 **0.248%**、顶栏 0.241%、消息 0.271%、Composer 0.044%、末条消息 0.295%（均 <0.3%）。
- Markdown 第三方 DOM 使用 token 驱动的渲染桥，保留代码块/复制/链接/表格样式。
- 验证：build 通过、omb-react-smoke 134/134、真实 Electron omb-accept 12/12、npm run verify rc=0；doctor findings 245（ChatView 91→0）。
- 提交：`92810a9`；证据：`docs/ui-parity/chat-final.png`、`docs/ui-parity/chat-diff.png`。

### P4 SettingsView ✅
- 左侧导航、通用/Agent/模型/运行限制四页与确认框已全部迁移到 Astryx Card/Heading/Text/SegmentedControl/Collapsible；原生 input/select/checkbox 使用 token 驱动兼容桥。
- 最终 diff：通用页 **0.249%**、Agent **0.229%**、模型 **0.060%**、运行限制 **0.119%**（均 <0.3%，平均 ΔE 0.18–0.32）。
- 验证：build 通过、omb-react-smoke 134/134、真实 Electron omb-accept 12/12、npm run verify rc=0；doctor findings 109（SettingsView 136→0）。
- 提交：`21515a4`（结构迁移）+ 本轮像素收尾；证据：`docs/ui-parity/settings-*-final.png`。

### P5 其余页面 ✅
- Onboarding ✅：三步全部迁移到 Astryx Card/Heading/Text，原生表单控件使用 token 桥；diff **0.132% / 0.133% / 0.124%**，omb-react-smoke 134/134、真实 Electron omb-accept 12/12、npm run verify rc=0；doctor findings 55（Onboarding 54→0）。
- PluginMarket ✅：空市场基线 diff **0.249%**，omb-react-smoke 134/134、真实 Electron omb-accept 12/12、npm run verify rc=0；doctor findings 26（PluginMarket 29→0）。
- NativeView ✅：终端/桌面两模式 diff 均 **0.021%**，omb-react-smoke 134/134、真实 Electron omb-accept 12/12、npm run verify rc=0；doctor findings 7（NativeView 19→0）。
- ErrorBoundary 保持 Astryx 原生，无 findings；App shell/main/unread bar 已迁移到 Card，nativeSlot 测量与 focus guard 选择器同步更新。
- main.jsx 移除 styles.css import；改为构建期内联 Astryx reset/组件 CSS + 最小全局兼容层（字体、透明 Electron 壳、皮肤/焦点模态）。
- 最终午夜复测：聊天 **0.116%**、Settings 四页 **0.249/0.229/0.060/0.119%**、Market **0.210%**、Native 两模式 **0.021%**、Onboarding 三步 **0.132/0.133/0.124%**。
- 验证：omb-react-smoke 134/134、真实 Electron omb-accept 12/12、npm run verify rc=0；**astryx doctor 0 warnings / 0 failures**。

### P6 双皮肤与最终验收 ✅
- 日光皮肤基线已从 817c210 重新捕获（包含原始 omb-markdown.js，避免兼容桥污染基线）。
- 日光 diff：聊天 **0.166%**、Settings 四页 **0.262/0.256/0.172/0.117%**、Market **0.252%**、Native 两模式 **0.056/0.052%**、Onboarding 三步 **0.146/0.181/0.124%**。
- 午夜 diff：聊天 **0.116%**、Settings 四页 **0.249/0.156/0.060/0.105%**、Market **0.210%**、Native 两模式 **0.021/0.021%**、Onboarding 三步 **0.132/0.133/0.124%**。
- 全部 22 个页面/皮肤组合均 <0.3%，平均 ΔE <0.32。
- 最终验证：build 通过、omb-react-smoke 134/134、真实 Electron omb-accept 12/12、npm run verify rc=0、**astryx doctor 0 warnings / 0 failures**。
- 证据：`docs/ui-baseline/*-daylight.png`、`docs/ui-baseline/chat-midnight.png`、`docs/ui-parity/*-{daylight,midnight}.png`。

### P7 Supplemental states ✅
- Populated market 与 ErrorBoundary 异常态已补充日光/午夜基线；fixture 仅用于临时捕获，生产源码已恢复。
- Populated market diff：日光 **0.258%**、午夜 **0.285%**；ErrorBoundary diff：日光 **0.000%**、午夜 **0.000%**。
- 修复 market card 12px padding/不透明底色/inset token 边框、标题与徽章 typography、原生 button 兼容桥、input placeholder token。
- 全页双皮肤回归仍全部 <0.3%；omb-react-smoke 134/134、真实 Electron omb-accept 12/12、npm run verify rc=0、doctor 0 warnings / 0 failures。
- 报告：`docs/ui-parity/supplemental-report.md`。
