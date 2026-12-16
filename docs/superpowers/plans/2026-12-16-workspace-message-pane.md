# 项目视图改为 Orca 工作区消息窗格

日期：2026-12-16

## 变化

- 项目视图下点击 worktree / Agent 行，不再吸附 Agent，而是打开该工作区的**消息窗格**（`WorkspaceMessageView`）。
- 窗格按 Orca hero 的结构组织：pane 头（工作区名 / Agent 数 / 会诊数）、工作台任务卡、消息卡流、会诊线程列表、底部 composer。
- 只有点击「查看 Agent」（pane 头部、工作区行内眼睛图标、Agent chip）才会调用 `selectAgent` 吸附到 Agent（打开原生视图）。
- 消息全部来自现有 `groupMessages` / `threads` / `agents`，没有编造内容。
- 侧栏项目视图仍保留本机 Agent 原视图；点击「项目 / 本机 Agent」可来回切换。

## 验证

- `npm run build:web` 通过
- `node scripts/omb-react-smoke.mjs`：157/157（新增项目视图消息窗格断言）
- `npx astryx doctor --built web/app`：0 warnings / 0 failures
- Electron 实测：点工作区行 → 消息窗格打开、`view-agent` 按钮存在；点「查看 Agent」→ 消息窗格关闭、原生 Agent 视图打开