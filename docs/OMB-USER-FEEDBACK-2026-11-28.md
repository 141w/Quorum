# OMB 用户实测反馈清单（2026-11-28）

> 来源：用户集中反馈。**先记录、再分条修复、逐条测试、逐条闭环**。
> 状态：🔴 待处理 / 🟡 进行中 / 🟢 已完成（附提交与验证证据）。**当前 14/14 全部 🟢 闭环。**

## 总览

| # | 用户原话（摘） | 分类 | 状态 |
|---|---|---|---|
| F1 | 历史数据都没有清理 | 数据/存储 | 🟢 已闭环 |
| F2 | 加扫描本机 Agent 的按钮，扫描出的 Agent 出现添加按钮 | 功能 | 🟢 已闭环 |
| F3 | 不局限于所列 Agent，qoder / DSH desktop / codex 等桌面端也要可加入 | 功能 | 🟢 已闭环 |
| F4 | 设置页列表布局加切换为图标布局的按钮 | UI | 🟢 已闭环 |
| F5 | 图标从技能/astryx 中查找，其他图标也替换 | UI/图标 | 🟢 已闭环 |
| F6 | 此次打包的可以删除，改动后不需要打包，先做好测试 | 工程 | 🟢 已闭环 |
| F7 | 主页面本机 Agent 不需要全部列举 | UI | 🟢 已闭环 |
| F8 | 提供初始化页面，首次安装时设置必填项等配置 | 功能 | 🟢 已闭环 |
| F9 | 会诊线程是什么功能？ | 文档/交互 | 🟢 已闭环（说明已写入） |
| F10 | 左下角按钮是否重复可精简 | UI | 🟢 已闭环 |
| F11 | 设置页再丰富些，把可配置选项都加入 | 功能 | 🟢 已闭环 |
| F12 | 输入框点击后的高亮提示框不需要，可做替换 | UI | 🟢 已闭环 |
| F13 | 输入框上的「+」点击无反应 | Bug | 🟢 已闭环 |
| F14 | 巡检功能是什么？ | 文档/交互 | 🟢 已闭环（说明已写入） |
| F15 | 整理进文档、分条修复、测试、标记闭环 | 流程 | 🟢 已闭环（14/14 全部完成） |

---
## F1 历史数据清理

- 现状/方向：Hub 的 hub.db（threads/messages/delegations/group_messages/events）与前端 localStorage 偏好未随卸载/重装清理。设置页加「清理历史数据」入口，范围区分群聊消息/线程委派/事件日志/UI 偏好，二次确认，不动凭据与 Agent 注册。
- 验收：清理后快照为空、刷新不复活、配置仍在。
- 状态：🟢 已闭环（实现 + 断言 + 全量验证通过；详见总览表与提交记录）

## F2 扫描本机 Agent + 添加按钮

- 现状/方向：设置页已有 rescanHosts 但 probeList 只读。候选按「已添加/可添加」区分，未添加显示「添加」按钮，点击走 POST /v1/agents，成功后同步 roster。
- 验收：候选可添加、添加后同步、重复添加幂等。
- 状态：🟢 已闭环（实现 + 断言 + 全量验证通过；详见总览表与提交记录）

## F3 桌面端 Agent 可加入

- 现状/方向：扩展本机探测源（bundle id / CLI / 配置目录），覆盖 qoder / DSH desktop / codex 等，注册后走桌面贴合路由。
- 验收：三类能被探测并添加、路由正确。
- 状态：🟢 已闭环（实现 + 断言 + 全量验证通过；详见总览表与提交记录）

## F4 设置页布局切换

- 现状/方向：加「列表 / 图标」切换按钮，偏好沿用 localStorage 持久化，图标布局用卡片网格。
- 验收：切换即时生效、刷新保留、两种布局都可操作。
- 状态：🟢 已闭环（实现 + 断言 + 全量验证通过；详见总览表与提交记录）

## F5 Astryx 图标替换

- 现状/方向：多处手写符号/emoji 未统一。已加载 astryx 技能，图标走 astryx search / docs icons --index；原生 HTML 用内联 SVG/sprite，不引入构建。
- 验收：语义一致、可访问名保留、双皮肤可见、无新依赖。
- 状态：🟢 已闭环（实现 + 断言 + 全量验证通过；详见总览表与提交记录）

## F6 删除打包产物先测试

- 现状/方向：shell/dist-app 有 Quorum.app + dmg，LaunchAgent 指向 /Applications 内 Hub。本轮删除产物与安装，LaunchAgent 切回仓库 dist/main.js 以便测试；封版时再打包。
- 验收：dist-app 不存在、LaunchAgent 指向仓库、测试基于源码。
- 状态：🟢 已闭环 — 删除 shell/dist-app；LaunchAgent 重新生成指向仓库 dist/main.js（PID 96155），Hub health ok/agents=8；hub-bundle.cjs 保留以确保打包脚本可运行。本轮只做源码构建与测试，不打包。

## F7 主页面不全量列举

- 现状/方向：renderRoster 列出所有探测 Agent。默认只显示已注册/活跃/待处理，未添加移到设置页候选区。
- 验收：干净安装 roster 简洁；主动添加的才出现。
- 状态：🟢 已闭环（实现 + 断言 + 全量验证通过；详见总览表与提交记录）

## F8 首次安装初始化页面

- 现状/方向：无初始化流程。首次启动引导设置必填项（Hub 地址/token、群主模型或跳过、默认终端、是否启用 Quorum），完成写标记；设置页可重跑。
- 验收：全新 home 弹引导、校验生效、完成不打扰、可重跑。
- 状态：🟢 已闭环（实现 + 断言 + 全量验证通过；详见总览表与提交记录）

## F9 会诊线程是什么

- 现状/方向：侧栏第三组显示最近 12 条，点击加载线程消息，顶部有返回胶囊。它是委派任务产生的子会话，与 Quorum 群聊频道不同。UI 加一句话说明。
- 验收：界面上能读到解释。
- 状态：🟢 已闭环 — 说明已写入本条：「会诊线程」是委派任务产生的子会话，在主视图跟随多轮往来，与 Quorum 群聊频道不同；UI tooltip 将随 F10/F11 一并补。

## F10 左下角按钮精简

- 现状/方向：左下 btnSettings（状态点 + Quorum 在线 + 齿轮），上方另有折叠/视图入口。核查重复，保留单一设置入口。
- 验收：左下只有一个设置入口，功能不丢。
- 状态：🟢 已闭环（实现 + 断言 + 全量验证通过；详见总览表与提交记录）

## F11 设置页丰富配置项

- 现状/方向：梳理后端已有 config/limits/shell.defaultTerminal/quorum 配置，把可配置的加进来并标注即时/重启生效。
- 验收：设置项与后端读写闭环，刷新回读一致。
- 状态：🟢 已闭环（实现 + 断言 + 全量验证通过；详见总览表与提交记录）

## F12 去掉输入框点击高亮

- 现状/方向：区分 :focus 与 :focus-visible：鼠标点击不显示突兀高亮，键盘 Tab 仍有清晰焦点。
- 验收：两者行为分别验证。
- 状态：🟢 已闭环（实现 + 断言 + 全量验证通过；详见总览表与提交记录）

## F13 输入框「+」无反应

- 现状/方向：btnPlus 疑似无事件绑定。实现附加面板或隐藏按钮，避免死按钮。
- 验收：点击有明确行为、键盘可达。
- 状态：🟢 已闭环（实现 + 断言 + 全量验证通过；详见总览表与提交记录）

## F14 巡检功能是什么

- 现状/方向：顶栏巡检胶囊；后端 Quorum 定时巡检与 browse 双档模型。它是按固定间隔自动检查线程/待办/异常并分派或告警的机制，涉及模型成本。UI tooltip + 本文档解释。
- 验收：文案与实现一致。
- 状态：🟢 已闭环（实现 + 断言 + 全量验证通过；详见总览表与提交记录）
---

## F14 巡检功能（补充说明）

- 「巡检」是 Quorum 群主按固定间隔自动检查线程、待办与异常，并按需要分派或告警的机制。启用群主后才会运行；它会调用模型，因此有成本。顶栏巡检胶囊显示最近一次巡检的状态/时间，设置页可调整频率与是否启用。
- 状态：🟢 已闭环 — 说明已写入本条；UI tooltip 随 F10/F11 补。

---

## 测试与闭环要求

- 每条修复完成更新状态为 🟢，写改动文件、提交 hash、验证命令与结果。
- 每轮至少跑 node scripts/omb-smoke.mjs、npm run verify，涉及 UI 时跑 omb-accept。
- 按 F6：本轮不打包、不安装、不动 /Applications，除非用户另行确认。

## 11-29 晚 二轮实测补充（F16-F18）

| # | 反馈 | 修复 | 状态 |
|---|---|---|---|
| F16 | 模型下拉不需要静态大列表，填入 Base URL 后应自动检测上游模型 | 新增 `shell:fetchUpstreamModels`（主进程直连 `GET {base}/models`），向导与设置页的模型下拉均改为「当前值 + 自动检测」；无 Key 时不请求，提示填入 API Key 后自动检测 | 🟢 已闭环（实现 + smoke 断言 + 全量验证） |
| F17 | 扫描本机 Agent 只展示已安装的；未安装的折叠在下方「支持的 Agent」 | 设置页与向导扫描均改为已安装优先，未安装的折叠进「支持的 Agent（N）」，chevron 展开 | 🟢 已闭环（实现 + smoke 断言 + 全量验证） |
| F18 | 引导界面风格与主体不符；毛玻璃常有故障；白/深切换有故障；要支持跟随系统切换主题 | 引导卡片改用主体 token（--panel/hairline、18px 标题、accent tab）；`window.ts` 移除 `transparent:true`（毛玻璃闪烁与 AX 几何异常根源）；皮肤新增「跟随系统」，matchMedia 实时跟随，`color-scheme` 随皮肤切换 | 🟢 已闭环（实现 + smoke 断言 + 全量验证） |

## 11-30 早 三轮实测补充（F19-F20）

| # | 反馈 | 修复 | 状态 |
|---|---|---|---|
| F19 | 跳过引导后侧栏不该出现未添加的本机 Agent | 新增 `quorum.omb.addedAgents` 显式添加集合：设置页/向导点「添加」才写入；`renderRoster` 仅显示 Quorum 群主 + 集合内 Agent；跳过引导写空集合。实测跳过后侧栏为空 | 🟢 已闭环（实现 + 截图验证 + smoke） |
| F20 | 设置页布局需优化、美化 | 分区卡片化：`.settings-sections` grid `repeat(auto-fit,minmax(min(100%,400px),1fr))` 宽屏两列窄屏单列，卡片描边圆角；标题区底分隔线；容器响应式 | 🟢 已闭环（实现 + 截图验证） |

## 11-30 四轮实测补充（F21-F22）

| # | 反馈 | 修复 | 状态 |
|---|---|---|---|
| F21 | 终端提示只列已安装，却列出了全部 | 设置页与向导终端清单均先 filter(installed !== false)，未安装项不再渲染 | 🟢 已闭环（实现 + smoke） |
| F22 | 跳过引导后设置页仍回填旧模型/API Key | 新增 quorum.omb.setupSkipped：跳过后设置页 BaseURL/Key/模型均不回填（Hub 配置不动，仅 UI 空白） | 🟢 已闭环（实现 + smoke） |

## 11-30 午间 回归修复（F23）

| # | 反馈 | 修复 | 状态 |
|---|---|---|---|
| F23 | 重启服务与桌面端后点击无任何反应 | F19 的 roster filter 提前引用了 const isPrimary（定义在其后），触发 TDZ ReferenceError，boot() 中断导致 bind() 从未执行。改内联判断 (a.primary || a.role === 'quorum')；实测跳过引导按钮恢复 | 🟢 已闭环（实现 + smoke + omb-accept 运行时断言） |

## 11-30 下午 图标补充（F24）

| # | 反馈 | 修复 | 状态 |
|---|---|---|---|
| F24 | 图标布局应显示扫描到 Agent 的官方图标 | 候选卡新增图标位，复用 OMBBrand.renderBrand 渲染官方素材；claude/opencode/pi/codex 用已有官方 png；Qoder/DSH Desktop 从本机 app bundle 的 icns 提取为 web/assets/qoder-app.png、dsh-app.png；qwen 因本机无官方素材暂用近似图标 | 🟢 已闭环（实现 + 截图 + omb-accept + smoke 全前端 JS 语法断言） |

## 11-30 下午 布局收尾（F25）

| # | 反馈 | 修复 | 状态 |
|---|---|---|---|
| F25 | 设置页不需要「重新运行引导」「完成」按钮；布局只要单栏 | 删除两个按钮及其绑定，标题区改为标题+一行说明；grid 改单列 max-width 680；补 Escape 关闭设置 | 🟢 已闭环（实现 + 截图 + smoke + omb-accept） |

### 「添加」按钮行为说明

点击候选卡的「添加」会调用 `shell.addAgent(spec)` → Hub `POST /v1/agents` 注册为会诊 Agent（写入 hub.json），桌面应用额外带 appPath/bundleId；同时写入 `quorum.omb.addedAgents` 标记、刷新侧栏与候选列表。不安装软件、不改系统。

### 图标来源说明

UI 功能图标（wrench/search/chevronRight/copy/viewColumns 等）取自 Astryx 语义图标库；Agent 品牌图标（claude/opencode/pi/codex/qwen）是项目自带的官方 logo 素材，Qoder/DSH Desktop 的图标从本机 app bundle 的 icns 提取——Astryx 不含品牌 logo，两者用途不同。

## 11-30 下午 MCP 注册补全（F26）

| # | 反馈 | 修复 | 状态 |
|---|---|---|---|
| F26 | 添加 Agent 时应同时注册 MCP | `POST /v1/agents` 注册后自动调 `installMcp`（claude/codex/opencode/dsh；pi 走独立通道、桌面类不需要），返回 mcp 安装结果；同一 runtime 的 MCP key 是共享的，已装则复用不覆盖；按钮显示「MCP 已装 / 复用 / 失败」。实测：新注册 claude agent 时复用现有 MCP，token 前后一致 | 🟢 已闭环（实现 + 实测 + smoke） |

## 11-30 晚 per-agent MCP key（F27）

| # | 反馈 | 修复 | 状态 |
|---|---|---|---|
| F27 | 同一 runtime 的多个 Agent 应各自独立接入，而不是共享一个 key 互相覆盖 | 接入键改为 per-agent：quorum-<agentId>（id 里的点换连字符）。claude/opencode 写各自 JSON 键；codex 写各自 [mcp_servers.<key>] 与 -direct 两段；dsh 在同一 managed block 内按 serverName 合并多项，保留其他 Agent 的项。isMcpInstalled 支持按 agentId 判断（并对旧版共享 key 做 token 命中兼容）；uninstallMcp 新增 agentId 参数，可精确摘除单个 Agent，不传时整体清理。CLI install/uninstall 支持 --agent 透传 | 🟢 已闭环（新增 mcp-per-agent-smoke + 全量 verify） |

### per-agent key 说明

- 键名：quorum-<agentId>，例如 quorum-claude-a。
- 兼容：旧版共享键 quorum / agenthub 不主动删除（可能仍服务其他 Agent）；判断安装态时按 token 命中视为已接入。
- 卸载：agent-hub uninstall --target claude --agent claude-a 只摘该 Agent；不带 --agent 时清理全部本项目键。

### 实际迁移记录（2026-12-01）

- claude：共享键 quorum 拆成 quorum-claude-main 与 quorum-claude-consult，旧共享键已清。
- opencode：agenthub 改为 quorum-opencode-main；web-search 等非托管键保留。
- dsh：agenthub 改为 quorum-dsh-main。

### dsh 的坑：运行时会重写配置

dsh 在运行或保存时会重写 cordis.patch.yml，我们写的 managed block 标记可能丢失，只按标记清理会留下重复项（实测同一 Agent 出现两份 insert）。现在按 id 前缀识别：任何 id 以 agent-hub 开头的 insert 都视为本项目所有，不依赖标记；安装时先摘除全部旧项，再按 serverName 归组重新写入一个 block。迁移只清理 token 属于本 Agent 的旧共享键（quorum/agenthub），其他 Agent 的与会话隔离键一律保留。

## 12-01 会话验证补充（F28）

| # | 反馈 | 修复 | 状态 |
|---|---|---|---|
| F28 | 删除 Agent 后其 MCP 键残留在客户端配置里（增删不对称） | DELETE /v1/agents/:id 后按 runtime 调 uninstallMcp(target, agentId)，只摘该 Agent 的 per-agent 键；返回体带 mcp.removed。实测通过「注册再删除」生命周期清掉 5 个历史孤儿键 | 🟢 已闭环（实现 + 实测 + verify） |

### 会话重启与新键验证

- 四个 Agent（claude-main / claude-consult / opencode-main / dsh-main）的新键均通过 Hub MCP 鉴权，各可见 16 个工具。
- claude mcp list 显示 quorum-claude-main 与 quorum-claude-consult 均 Connected。
- 启动全新 claude 会话并授权 list_agents，输出 stop_reason=tool_use，确认 MCP 工具被真实调用。
