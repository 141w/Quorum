# 工作区消息视图改回会诊群 ChatView 设计

日期：2026-12-16

## 反馈

上一版工作区消息窗格（WorkspaceMessageView 自绘卡片）布局不对；应按会诊群的 ChatView 设计。

## 处理

- 删除自绘的 `WorkspaceMessageView.jsx` 与 ws-* 主题样式。
- `ChatView` 增加可选 `workspace` prop：标题显示工作区名与 Agent 数，标题 pill 不再进设置，头部加「查看 Agent」按钮，其余完全复用会诊群的 stage / glass-top / 气泡 / composer 设计。
- App 的 workspacePane 分支改为 `<ChatView ... workspace={workspacePane} onViewAgent={...} />`。
- 点工作区行 → 仍是打开工作区消息视图（不吸附）；点「查看 Agent」→ 才 `selectAgent`。
- smoke 断言改为校验 ChatView 的 workspace 支持与 view-agent-btn。

## 验证

- `npm run build:web` 通过；`npx astryx doctor` 0 失败
- `node scripts/omb-react-smoke.mjs`：157/157
- Electron 实测截图与会诊群一致；点击「查看 Agent」→ 进入原生 Agent 视图