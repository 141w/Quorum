# Orca 复刻第二阶段：workspace/worktree 树与 usage popover

日期：2026-12-15

## 新增能力

- `web/app/WorkspaceTree.jsx`：按 Agent 的 `cwd` 分组为项目（Orca 的 project → worktree 结构），项目行可折叠；worktree 行显示状态点、Agent 名、线程/最近会话标题、相对时间与状态。
- 侧栏非 rail / 无搜索条件时以 workspace 树显示本机 Agent；搜索态与 rail 态仍保留原 `AgentRow`（兼容既有验收与窄栏可用性）。
- `window.shell.snapshot().agents` 的 `cwd` 用于分组；Quorum 会诊群仍单独置顶。
- `web/app/StatusBar.jsx`：用量段接入 Astryx `Popover`，点击展开“用量与信号”面板。
- Popover 内容：评审、提及、派发、线程四项配额（值 / 上限 / 百分比 / 迷你条），连接状态与 host、最近复评时间、last_error。
- 配额上限来自 `shell.snapshot().quorum` 与 `shell.getConfig().quorum`（maxOpenThreads / maxDispatchesPerHour 等），没有虚构倒计时。

## Orca 参考

- `refs/orca/src/renderer/src/components/sidebar/worktree-list/rows/*`：缩进、折叠、状态点、worktree card 层级。
- `refs/orca/src/renderer/src/components/sidebar/workspace-card/surface/StatusIndicator.tsx`：状态点语义。
- `refs/orca/src/renderer/src/components/status-bar/usage/UsageRosterPanel.tsx`：usage 面板的 provider 行、百分比、重置信息。
- `modern-web-guidance`: `viewport-aware-dropdowns` / `declarative-dialog-popover-control` —— 使用锚定 popover、点击外部/Escape 关闭。

## 验证

- `npm run build:web` 通过。
- `node scripts/omb-react-smoke.mjs`：151/151。
- `npx astryx doctor --built web/app`：0 warnings / 0 failures。
- Electron 截图确认 popover 展开、workspace 树折叠/状态点均正常。