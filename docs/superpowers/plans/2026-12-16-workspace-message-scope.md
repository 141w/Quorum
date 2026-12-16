# 工作区消息视图：为什么是同一个页面 → 改用专属消息

日期：2026-12-16

## 问题

上一版把同一个 ChatView 传了同一份 `omb.messages`（会诊群全量消息），只改了标题和加了「查看 Agent」按钮。
所以点工作区看到的内容和会诊群完全一样，等于同一个页面。

## 修复

- `App` 新增 `workspaceMessages` 派生：
  - 只取与工作区 Agent 相关的线程消息（`threads` 的 title/fromAgent → 用 `window.__ombData.loadThreadMessages` 加载）
  - 加上群聊里由该 Agent 发言或点名它的消息
- ChatView 的 `messages` 在工作区态使用 `workspaceMessages`，不再用会诊群全量 `omb.messages`。
- 空态文案改成「这个工作区还没有专属消息。可以在这里发一条。」
- 布局仍与会诊群 ChatView 相同（stage / head pill / 气泡 / composer），并保留「查看 Agent」按钮。

## 验证

- `npm run build:web` 通过；`astryx doctor` 0 失败
- `node scripts/omb-react-smoke.mjs`：158/158（新增工作区消息隔离断言）
- Electron 截图：工作区窗格显示专属空态，不再是会诊群的消息列表
## 后续修复：查看 Agent 按钮点不动

- 头部 `glass-top` / `stage-head` 是 `pointer-events: none`，只有 `head-pill` / `ctl-pill` / `ctl-danger` 显式 `pointer-events: auto`。
- 「查看 Agent」错误地复用了 `thread-chip`（无 `pointer-events: auto`），因此 DOM click 有效、真实鼠标点击无效。
- 改用 `ctl-pill`，并用 Electron 真实鼠标事件（mouseDown/mouseUp 坐标）验证：点击后 ChatView 关闭、原生 Agent 视图打开。
