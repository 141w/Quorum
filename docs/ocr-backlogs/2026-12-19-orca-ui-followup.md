# OCR 与 Orca UI 修复记录（2026-12-19）

## 来源

- OCR session：`2f513592-58cd-4e77-ae0c-b18398d2b7a5`（部分失败，15 个文件无有效结果）
- 参考图：Orca 侧边工具栏与项目视图
- 起始 HEAD：`e1af4f2`

## 已修复的真实问题

- MCP `session_sync_turn` 使用线程真实 `fromAgent/toAgent/hop`。
- MCP `session_bind/session_sync_turn` 通过 Store 事务原子写入。
- 显式终端选择不再静默回退到其他终端。
- AppleScript 转义 CR/LF；launcher 拒绝符号链接目录并原子写入。
- 桌面应用不支持按 cwd 打开时明确失败。
- Quorum smoke 等待第一个 Hub 退出后再启动第二个。
- ChatView Agent 菜单移除嵌套交互控件。
- 原生会话接力增加 in-flight 防重与 busy 状态。
- 空 cwd 工作区只归属一个项目。
- 新建工作区对话框打开后新到达 Agent 自动加入选择。

## Orca UI 改造

- 新增独立竖向工具栏：项目、通知、会话、工作区、市场、刷新、设置。
- 项目视图增加新建项目、新建工作区、新建 Agent、刷新动作。
- 项目树增加 Quorum 默认会话与新建会话入口。
- 创建项目/工作区后自动打开 Quorum 默认会话。
- Quorum 默认会话通过 `@quorum [工作区:...]` 走群聊巡检，不写入后端 `agentIds`。
- 折叠态仅保留 64px 工具栏。

## 已排除的误报

- `postWorkspaceMessage` 缺失：preload、IPC、HubClient 均已存在。
- `Badge variant=neutral/info`：安装包支持。
- 部分 desktop-pane 错窗口风险：当前 attach 调用固定传 `rect:null`，不可达。

## 验证

- `npm run verify` rc=0
- `omb-react-smoke` 184/184
- Astryx doctor：12 pass / 0 warn / 0 fail
- Impeccable detector：无 findings
- 浏览器验证：项目创建、Quorum 默认会话、默认发送路由均通过
