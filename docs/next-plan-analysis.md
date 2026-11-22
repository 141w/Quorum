# NEXT_PLAN.md 方案分析与拆分（2026-11-22）

> 对 NEXT_PLAN.md（Quorum 演进方案 v4）的落地前分析：现状盘点、阶段拆分、风险与本轮交付范围。

## 1. 方案要求什么

NEXT_PLAN 定义了两条主线、五个阶段：

| 阶段 | 内容 | 性质 |
| :--- | :--- | :--- |
| Phase 1 | 外壳瘦身（vibrancy、剥离 node-pty/xterm）、host-discovery.ts 本机探测、设置页默认终端 | 壳 + 后端 |
| Phase 2 | 左侧边栏 1:1 复刻 OpenMausBot（280/88px 双态）x Agent HUD 状态圆环头像 | 前端 |
| Phase 3 | 右侧会话页 1:1 复刻 OpenMausBot（GlassBar / 18px 气泡 / PeerExchange 抽屉 / 内联审批卡 / 22px 胶囊输入框）+ 原生 Agent 视图联动 | 前端 |
| Phase 4 | HTTP MCP 网关 + 会话级动态鉴权、orchestrator_capabilities、delegate_task（幂等 / 权限天花板）、task_status/task_cancel、thread_send 四态、thread_read 分页 | 后端 |
| Phase 5 | Worktree 隔离、outputSchema + submit_output、Pending Question 上浮、Pi 动态扩展桥接、Codex 双入口、PortableContextHandoff | 后端 |

## 2. 现状盘点（与方案的差距）

| 方案假设 | 现状 | 结论 |
| :--- | :--- | :--- |
| ask_agent 一次性只读、用完即焚 | src/router.ts ask()：每次拉起无头实例，线程可续接（hop+1）但无 session 复用 | 部分成立；缺 delegate_task 语义 |
| Hub 只有静态 token stdio 垫片 | src/mcp-shim.ts（stdio）+ 每 Agent 静态 token | 需新增 HTTP MCP + 会话级动态 token |
| 侧边栏/会话页是 OpenMausBot 复刻 | web/ 是 Warp 风格控制台 + 方案 C5 HUD 侧栏（sidebar-simple.js，88px Rail + 60px 状态环 + 活体 Bot） | 差距最大：视觉 Token、会话流、PeerExchange、审批卡均需从零复刻 |
| 本机自动探测 Agent/终端 | 无。Agent 靠手工 agent add | 需新建 host-discovery.ts |
| Electron 壳 | shell/ 已有 M1-M4：CLI 面板（node-pty+xterm）、桌面贴合、网页 WebContentsView、状态服务 | vibrancy 未开；pty 剥离是破坏性重构 |

## 3. 拆分决策

按 writing-plans 的 scope check：前端复刻（Phase 2/3）与编排内核（Phase 4/5）是两个独立子系统，各自应能独立交付、独立测试。本会话执行编排内核计划：

- 计划文件：docs/superpowers/plans/2026-11-22-quorum-orchestration-v2.md
- 覆盖：Phase 1 的探测后端（host-discovery.ts + /v1/hosts + CLI + 默认终端配置）、Phase 4 全部、Phase 5 全部（Pi/Codex 注入按本机运行时存在性降级并在文档中注明）。
- Phase 2/3 前端复刻另立计划（视觉工作量以周计，且需要浏览器级视觉验收，不适合与内核同批交付）；本会话先交付其数据面（hosts API 进设置页/侧栏 roster）。

## 4. 风险与对策

| 风险 | 对策 |
| :--- | :--- |
| Worktree 隔离在非 git 目录失败 | delegate_task 显式报错并提示 isolation:shared；smoke 用真实 git 仓库验证 |
| 各厂商 CLI 无统一 session 恢复 | claude 走 --resume <session_id>（从 claude-json 输出提取）；其余运行时时序接续降级为 PortableContextHandoff 摘要 + hop，与 T3「无原生 fork 时用 portable context」一致 |
| steer 插话依赖运行时支持 | 仅对 stdinPrompt 且进程存活的运行时透传 stdin；否则回落 queue 并如实返回 steered:false |
| 会话级 token 泄露 | HMAC 签名 + 短 TTL + 仅经 Authorization 头；secret 落 <home>/session-secret（0600） |
| 动态 token 与现有静态 token 双轨 | 静态 token 继续可用（兼容已安装的 MCP 配置），路由按 cap 鉴权 |

## 5. 本会话验收标准

1. npm run build 通过；新增 smoke 全绿；npm run smoke 回归全绿。
2. /mcp HTTP 端点可用：initialize -> tools/list -> tools/call(orchestrator_capabilities) 全通。
3. delegate_task 全特性可演绎：幂等重放、worktree 隔离（真实 git diff 回收）、outputSchema 校验失败重试、pending question 上浮与代答、thread_send 四态。
4. OCR（open-code-review）对本轮 diff 出报告，P0/P1 项闭环。
