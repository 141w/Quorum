# Warp Adeberry 设计令牌（配色参考）

> 来源：Warp 官方开源仓库 `github.com/warpdotdev/warp`（2026-04-30 开源，默认分支 `master`）。
> 本文件记录的色值与混色算法均取自该仓库源码，用于 [web/style.css](../web/style.css) `:root` 的 `--warp-*` 变量。
> 抓取日期：2026-10-26。本地参考副本：`~/refs/warp-src/`（项目外，勿入 git）。

## 一、许可边界（重要）

| 范围 | 许可 | 能否参考/拷贝 |
|---|---|---|
| `crates/warpui_core`、`crates/warpui`（UI 框架） | **MIT** | 可自由参考、拷贝（保留版权声明） |
| 其余全部代码（`app/`、`ui_components`、`warp_core`、主题定义…） | **AGPL v3** | 只能看设计/算法；**拷代码进本项目会导致衍生作品必须开源** |
| Oz 云编排、服务端、企业版 | 未开源 | — |

配色数值（色值本身不受版权保护）与"用前景色按透明度叠出层级"的算法思路可以自由使用；
组件代码（button/dialog/tooltip/switch/lightbox/keyboard_shortcut 在 `crates/ui_components`，属 AGPL）只看结构，不拷贝。

## 二、Adeberry 主题基色

源码位置：`app/src/themes/default_themes.rs` 的 `adeberry()`：

| 令牌 | 官方值 | 本项目变量 |
|---|---|---|
| background | `0x1D2022` | `--warp-background` |
| foreground | `0xE4EEF5` | `--warp-foreground` |
| accent | `0x6C96B4` | `--warp-accent` |
| details | `Details::Darker` | 文字/按钮不透明度见下 |

## 三、surface 层级（bg 叠加 fg @ N%）

源码：`crates/warp_core/src/ui/theme/color.rs` 的 `neutral_1..5`：

| 令牌 | 算法 | 值 |
|---|---|---|
| `neutral_1` / surface-1 | bg + fg @ 5% | `#272A2D` |
| `neutral_2` / surface-2 | bg + fg @ 10% | `#313537` |
| `neutral_3` / surface-3 | bg + fg @ 15% | `#3B3F42` |
| `neutral_4` / surface-4 | bg + fg @ 20% | `#45494C` |
| `neutral_5` / surface-5 | bg + fg @ 40% | `#6D7276` |

## 四、文字色（fg 叠 bg @ N%，DARKER_DETAILS）

源码：`crates/warp_core/src/ui/theme/color.rs` 的 `DARKER_DETAILS`（main 90 / sub 60 / hint 40 / disabled 20）：

| 令牌 | 算法 | 值 |
|---|---|---|
| main_text | fg @ 90% | `#D0D9E0` |
| sub_text | fg @ 60% | `#949CA1` |
| hint_text | fg @ 40% | `#6D7276` |
| disabled_text | fg @ 20% | `#45494C` |

## 五、ANSI 16 色

源码：`app/src/themes/default_themes.rs` 的 `ADEBERRY_NORMAL_COLORS` / `ADEBERRY_BRIGHT_COLORS`：

| normal | 值 | bright | 值 |
|---|---|---|---|
| black | `#121212` | bblack | `#292929` |
| red | `#C76156` | bred | `#D22D1E` |
| green | `#57C78A` | bgreen | `#1CA05A` |
| yellow | `#C8A35A` | byellow | `#E5A01A` |
| blue | `#5785C7` | bblue | `#1458B8` |
| magenta | `#C756A9` | bmagenta | `#A43787` |
| cyan | `#57C7C3` | bcyan | `#4D9989` |
| white | `#EEEDEB` | bwhite | `#FFFFFF` |

## 六、语义色

源码：`color.rs` 的 `ui_warning_color / ui_error_color / ui_yellow_color / ui_green_color`：

| 令牌 | 值 |
|---|---|
| warning | `#C28000` |
| error | `#BC362A` |
| yellow | `#E5A01A` |
| green | `#1CA05A` |

## 七、overlay 阶梯与派生色

源码：`color.rs` 的 `fg_overlay_1..7`（5/10/15/20/40/60/90%）、`accent_overlay_1..4`（10/25/40/60%）、
`accent_bg(40)/accent_bg_strong(60)`、`accent_fg(40)/accent_fg_strong(60)`：

| 令牌 | 值 |
|---|---|
| outline | fg @ 10% = `rgba(228,238,245,.10)` |
| fg overlay | 5 / 10 / 15 / 20 / 40 / 60 / 90% |
| accent overlay | 10 / 25 / 40 / 60% |
| accent_bg | `#3D4F5C` |
| accent_bg_strong | `#4C677A` |
| accent_fg | `#B4CBDB` |
| accent_fg_strong | `#9CB9CE` |

## 八、按钮态（DARKER_DETAILS）

| 状态 | 算法 |
|---|---|
| 标准按钮 | fg @ 30% |
| hover | fg @ 10% |
| click | bg @ 20% |

## 九、2026-10-26 比对结论与修正

复刻自发行版的 `--warp-*` 变量与官方 Adeberry 逐档计算比对：

- **完全吻合**：基色三值、surface 1–4、文字四档、语义三色、ANSI normal 7 色、bright green；
- **已修正**：`--warp-ansi-bred` `#e3493b` → `#d22d1e`（唯一偏差项）；
- **已补全**：ANSI 黑与 bright 全 8 色、`surface-5`、`--warp-yellow`、fg/accent overlay 阶梯、
  accent 派生四色、按钮三态、`--warp-outline`；
- **保留的本地值**：`--border-subtle`(fg@8%) / `--border-strong`(fg@14%) 是视觉微调，
  官方只有 outline 一档（fg@10%），未改动以免改变现有观感；
- **字体**：官方 bundled 字体为 Hack（等宽）+ Roboto（UI），与本项目 `--font-mono` / `--font-ui` 一致。

## 十、其他内置主题（换肤时查表）

`default_themes.rs` 另含：Dark（bg `#050505` / accent `#19AAD8`）、Light、Solarized Dark/Light、
Dracula、Gruvbox Dark/Light、Phenomenon（bg `#121212` / accent `#2E5D9E`）、Solar Flare、
以及渐变/背景图主题 Cyber Wave、Willow Dream、Fancy Dracula、Jellyfish、Koi、Leafy、Marble、
Pink City、Snowy、Red Rock、Dark City。每套主题的 normal/bright ANSI 与 bg/fg/accent 均在
`~/refs/warp-src/app__src__themes__default_themes.rs` 中可查。

## 十一、布局参考页（1:1 复刻 + 区域标注）

[web/warp-layout.html](../web/warp-layout.html) 是一版按上述令牌渲染的 Warp 布局参考页，
自包含（内联 CSS + 本地 Hack/Roboto 字体，无外部依赖），Hub 在线时可直接访问：

```
http://127.0.0.1:7676/warp-layout.html
```

六个区域（虚线框 + 编号徽标，图例在窗口右侧）：

| # | 区域 | 主要令牌 |
|---|---|---|
| ① | 顶栏 / 标签页 | `--s1`、`--ov-fg-10` |
| ② | 左侧边栏（会话/笔记本/工作流） | `--s1`、`--s2`、`--ov-ac-25/40` |
| ③ | 主终端区（Blocks：命令块/输出块/AI 块 + 左侧块导航轨） | `--s1`、ANSI 16 色 |
| ④ | 右侧 AI / Agent 面板 | `--s1`、`--ov-ac-25/40` |
| ⑤ | 底部状态栏 | `--s1`、26px 高 |
| ⑥ | 浮层（命令面板 / 自动补全） | `--s2`、`--ov-ac-25` |

URL 参数：`?theme=light` 切官方 Light 主题、`?anno=off` 关区域标注、`?palette=off` 关命令面板；
页面上 ▦ 切标注、◐ 切主题、⌕ 切命令面板。

图标已全部换成 Warp 真图标：`web/assets` 里的 17 个 SVG 与官方 `app/assets/bundled/svg/`（414 个）同名，
页面以 `<symbol>` + `currentColor` 内联（硬编码白已归一化，深浅主题通用）。

渲染存档（headless Chrome，2026-10-26）：[dark](warp-layout-dark.png) ·
[light](warp-layout-light.png) · [clean（无标注）](warp-layout-clean.png)

## 十二、设置页参考（[web/warp-settings.html](../web/warp-settings.html)）

第二张参考页，复刻 Warp 的设置窗口。**分区与设置项均取自官方源码**，不是编的：

- 侧栏 13 个主分区 + 3 个可折叠 umbrella（ Agents：Warp Agent / Profiles / MCP servers / Knowledge /
  Third party CLI agents；Code：Indexing and projects / Editor and Code Review；
  Cloud platform：Environments / Oz Cloud API keys）——取自 `app/src/settings_view/mod.rs` 的
  `SettingsSection` 枚举与 `nav.rs` 的 `SettingsUmbrella` 结构；
- 内容区为 **Appearance** 页，六组设置卡（Themes / Terminal font / Input / Blocks & Tabs / Window /
  Panes & text），行标签取自 `app/src/settings_view/appearance_page.rs`；
- 关键默认值有源码依据：`DEFAULT_MONOSPACE_FONT_NAME = "Hack"`、`DEFAULT_MONOSPACE_FONT_SIZE = 13.0`
  （`app/src/settings/font.rs`）；
- 主题预览网格用各主题真实 ANSI 三色（Dark / Light / Adeberry / Phenomenon / Solar Flare / Dracula /
  Gruvbox Dark·Light / Solarized Dark·Light）；
- 控件类型与官方一致：下拉、步进器、开关、复选、滑块、分段选择、单选组。

区域标注 ①–⑤：顶栏标签页 / 设置侧栏导航 / 内容区 / 吸顶页头（标题 + Reset to default）/ 底部状态栏。
URL 参数同布局页（`?theme=light`、`?anno=off`）。
渲染存档：[dark](warp-settings-dark.png) · [light](warp-settings-light.png)

## 十三、设置页已落入本项目（[web/index.html](../web/index.html) + [web/app.js](../web/app.js)）

上一节的参考页已落地为控制台的真实功能（不再是静态样图）：

**入口**：顶栏齿轮按钮 `#btnSettings`、侧栏底部“设置”条目；视图 `#settingsView`（第三种 `warp-stage-view`）。

**五个分区**：

| 分区 | 内容 | 数据来源 |
|---|---|---|
| 群主 Quorum | 启用开关、模式 auto/suggest、模型、Provider、8 个节奏/限额数值；立即巡检；保存/还原 | `GET /v1/config` 读 · `POST /v1/quorum/config` 写 |
| 外观 | 主题 chips（Adeberry / Light / Dark / Phenomenon / Solar Flare / Dracula）、终端字号 12–15px | 本地 `localStorage`，切主题即换 `--warp-*` 变量层 |
| 限额 | maxHops / budgetTokens / ratePerMin / consultTimeoutS / maxConcurrentPerAgent / maxReplyChars | 只读 |
| Agents 注册表 | 6 个 Agent 的 id/显示名/runtime/角色/唤醒/可派发/技能 | 只读（token 已脱敏） |
| 关于 | Hub 地址 / home / 端口 / 连接状态 / 事件名 / 兼容别名 | 只读 |

**后端新增**（[src/http.ts](../src/http.ts)、[src/quorum.ts](../src/quorum.ts)）：

- `GET /v1/config` — 脱敏配置（无 token），需 Bearer 鉴权；
- `POST /v1/quorum/config` — 配置补丁，`applyQuorumConfig()` 统一校验
  （mode 枚举、数值区间如 maxActions 1–10 / intervalS 15–3600），落盘 `hub.json` 的 `quorum` 键并热生效；
  非法补丁返回 400 + 中文错误信息。

**壳桥新增**（[shell/src/main/hub-client.ts](../shell/src/main/hub-client.ts)、ipc、preload）：`getConfig` / `setQuorumConfig` 两个 IPC 通道，壳模式经桥读写；浏览器模式下仅外观可用，其余分区显示“需要工作台壳”提示。

**浅色主题**：[web/style.css](../web/style.css) 新增 `:root[data-theme="light"]`，用官方 Light 真值覆盖全部 `--warp-*` 令牌（含 surface 五档按混色算法推导），窗口底色改为 `--warp-window-bg` 变量。

渲染存档（headless Chrome + mock 壳，数据为线上 hub.json 真值）：
[群主](console-settings-quorum.png) · [外观](console-settings-appearance.png) · [限额](console-settings-limits.png) ·
[Agents](console-settings-agents.png) · [关于](console-settings-about.png) · [浅色主题](console-settings-light.png)

## 十四、群主模型配置页（设置页第 6 个分区）——最基本形态

按“只要最基本”重做：**BaseURL + API Key + 模型**三个字段，对应 pi 原生 models.json 自定义 provider 格式
（`baseUrl` + `apiKey` + `models[]`，`api: openai-completions`）。provider id 固定为 `hub`。

- **当前生效**：BaseURL / API Key（掩码 `****后4位`）/ 模型 / Provider / 隔离配置目录 / 状态（已配置·未配置）；
- **配置表单**：BaseURL、API Key（password 输入，留空则保持不变）、模型 → **保存**；
- **保存动作**（`POST /v1/quorum/model`）：写隔离目录 `<agentDir>/models.json`（0600）+
  落 `hub.json` 的 `quorum.model` / `quorum.provider=hub`；巡检时以 `--provider hub --model <模型>` 传给 vendor/pi；
- 校验：BaseURL 必须 http(s)、Key 与模型非空，否则 400 + 中文错误。

**为什么不读本机 pi**：`vendor/pi` 内置的只是**程序**；pi 的**状态目录**默认是 `~/.pi`（你机器上 pi 自己的
auth/models/ sessions，里面有 StepFun 配置）。现在所有 Hub 拉起的 pi 运行时都设 `PI_CODING_AGENT_DIR=~/.agent-hub/pi`，
状态完全隔离——实测跑完 `~/.pi/agent` 零变化，隔离目录里出现 pi 自己写的 auth.json / models-store.json。

端到端实测（用本机 StepFun 真实配置）：保存 → `models.json` 落盘 → `node cli.js --print --no-tools … --provider hub --model step-5-preview`
在隔离目录真跑通，StepFun 作答“我是 Step，由阶跃星辰开发的大语言模型”。

渲染存档：[最基本模型页](console-settings-model-basic.png)（旧版 30 provider 卡片版存档见
console-settings-model.png / console-settings-model-full.png，已废弃）
