# Quorum 当前进度总结（2026-11-27）

> **⚠️ 历史快照**：本文定稿于 2026-11-27（HEAD `3f02970`），此后 11-28 至 12-02 的 F1–F28 反馈修复、ChatLayout 对齐、全屏 pane 修复、OCR 评审修复、群主 logo 分层动画与 DMG 三段兜底**均未收录**。要看当前状态请读 [DELIVERY.md](DELIVERY.md)（权威交付记录，按时间倒序）。
>
> 交付事实以 [DELIVERY.md](DELIVERY.md) 为准，产品方向以仓库根的 [NEXT_PLAN.md](../NEXT_PLAN.md) 为准，找文档从 [README.md](README.md) 进入。

## 一、结论

**NEXT_PLAN v4 的五阶段目标已全部落地，OMB 默认主界面进入稳定收尾状态。** 仓库 HEAD `3f02970`，工作树干净；`npm run verify` exit=0 / 0 FAIL，`omb-accept` 24 PASS / 0 FAIL。用户已目视确认两处遗留视觉点（设置页 11px 说明文字、侧栏 59px 行）均通过。

## 二、五阶段完成情况

| 阶段 | 目标 | 落地证据 |
| :--- | :--- | :--- |
| Phase 1 | 外壳瘦身、毛玻璃、本机探测 | macOS vibrancy；剥离 node-pty/xterm；`GET /v1/hosts` 与 `shell.getHosts` 真机数据；设置页默认终端选择 |
| Phase 2 | 侧栏 1:1 复刻 + Agent HUD | Midnight/Daylight token、280/88px 双态、品牌 Logo + 活体 Canvas Bot、五态 HUD 环 |
| Phase 3 | 会话页复刻 + 原生联动 | GlassBar/气泡/PeerExchange/详情抽屉；CLI→WarpOss、桌面→DSH、网页→WebContentsView 三路由实测 |
| Phase 4 | HTTP MCP 与多轮会话 | `POST /mcp`、会话级 Bearer、`delegate_task`/`task_status`/`task_cancel`、`thread_send` 四态、`thread_read` 分页 |
| Phase 5 | 隔离、结构化输出、跨厂商接力 | worktree 隔离、`outputSchema`/`submit_output`、Pending Question 上浮、`PortableContextHandoff` |

## 三、本阶段新增的三轮工作

1. **OMB 侧栏 Agent 信息增强**（计划 [2026-11-25-omb-sidebar-agent-info.md](superpowers/plans/2026-11-25-omb-sidebar-agent-info.md)，5/5 Task）
   - 五档状态徽标、相对时间（消费 `last_event_age_s`）、「待你回复」徽标（消费 `waiting_on_you`）、聚合行展开查看成员。
   - 顺手消掉 `working` 别名，统一到后端 `StatusAgent.state` 五值枚举。
   - 修复键盘路径悬空引用 `activate()`。文案冗余按用户要求合并为单一「待你回复」徽标。
2. **设置页借鉴 T3 Code**（计划 [2026-11-25-settings-t3-inspired.md](superpowers/plans/2026-11-25-settings-t3-inspired.md)，2/2 Task，Subagent-Driven）
   - 行级说明文字 + `aria-describedby` 关联到控件本身；未安装终端显示「未安装」徽标，去掉纯 opacity 灰化。
   - 明确不做设置搜索/路由分页（仅 3 分组 7 项）与作用域切换（单机单用户）。
3. **文档与版本管理收尾**
   - 新建 [docs/README.md](README.md) 作为文档入口；6 篇 status-bar 旧文档归档到 [archive/](archive/)。
   - 入库此前未跟踪但代码依赖的 `cmd/quorum-status/`（Go sidecar）、`designs/quorum-prototype/`、[NEXT_PLAN.md](../NEXT_PLAN.md) 与两份计划文档。
   - `.dsh-progress/`、`.sb-review/` 加入 `.gitignore`。
4. **用户实测反馈的 5 项小修**（`a847f21`、`1eee1df`）
   - 会诊折叠条抽屉空白：`openDrawer` 在 peer 行只有 `threadId` 时用 `shell.getThread` 拉真实消息渲染。
   - 展开聚合行后点子成员丢 runtime/state：`selectAgent` 查找时遍历 `a.members`。
   - 活体 Bot 滚出视口不重挂：`releaseBot(n, false)` 保留 IntersectionObserver 订阅。
   - 群聊频道 SSE 新消息不上屏：`currentThreadId === null` 时带 `groupLoadToken` 主动重载群聊消息。
   - `#quorumModel` 只有当前一项：后端 `/v1/quorum/models` 返回 `PI_PROVIDERS` 候选列表，下拉框填充候选项且保留自定义当前值。
   - 同步修正 [DELIVERY.md](DELIVERY.md) 关于 `aria-disabled` 的旧描述。

## 四、代码评审与修复

按项目每轮交付后跑 OCR 评审的惯例，本轮对设置页改动（`ad3159c..863f7fb`，4 文件 / +27-6）执行评审：

- 结果：**0 critical / 0 high / 4 medium**，0 文件失败。
- 4 条 medium 均为本次引入且已修复（`3f02970`）：
  1. 皮肤说明误写「保留到下次启动」→ 改为「仅本次会话」（代码确无持久化）。
  2. 模型说明写了不可达的「留空回落」路径 → 删除该描述。
  3. `label` 上 `aria-disabled` 无语义 → 移除，保留原生 `radio.disabled`。
  4. smoke 断言仅宽泛字符串匹配 → 收紧为锚定 `radio.disabled` + 未安装分支 + `t-reason`。

历史各轮 OCR 评审记录见 [DELIVERY.md](DELIVERY.md) 顶部时间线；报告原件由工具输出在仓库外（`~/Documents/Qoder/ocr-reviews/`），不入库。

## 五、验证状态

| 检查 | 结果 |
| :--- | :--- |
| `node scripts/omb-smoke.mjs` | 全部通过（含 4.6) 设置页 6 条、侧栏数据契约/交互断言） |
| `npm run verify` | exit=0 / 0 FAIL |
| `omb-accept` | 24 PASS / 0 FAIL |
| 用户目视 | 设置页说明文字对比度/负边距、侧栏 59px 行，均通过 |
| `git status` | 干净 |

## 六、已知限制与边界（未变）

- **签名/公证**：dmg 为 ad-hoc 签名、未公证；对外分发需 Apple Developer ID。
- **平台**：macOS only，Windows/Linux 未做。
- **单人本机**：无多用户、多机互联、A2A。
- **数据库**：SQLite（Node 实验特性），无 schema 迁移/自动备份。
- **群主质量**：有巡检次数上限，无 token/金额硬预算，模型质量未做系统评测。
- **明确不做**：网页版登录逐家验证、dsh Web UI 401 接入、provider hand-off 栈、分支/PR/diff 工作台——见 [DELIVERY.md](DELIVERY.md) 与 [README.md](README.md)。

## 七、下一步建议

**当前没有必须继续的代码任务。** 可选方向：

1. **收工**（推荐）——功能、测试、文档、评审、验收全部闭环。
2. 新需求驱动后再开新计划，例如设置搜索（当前判定为过度工程）或 NEXT_PLAN 明确排除的能力。

本总结不修改任何功能代码，仅记录状态。
