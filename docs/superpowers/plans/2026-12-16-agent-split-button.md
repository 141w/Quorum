# 查看 Agent 拆分：图标直达，文字展开列表

日期：2026-12-16

## 反馈

- 整个按钮都会展开列表；应点左侧 Agent 图标直接进 Agent 视图；点文字才展开列表。
- 文字右侧只在有多个 Agent 时显示向下箭头。

## 处理

- 头部按钮拆成 `agent-btn-group`：
  - `agent-btn-logo`（`data-testid=view-agent-btn`）→ `onViewAgent(workspace.agents[0])`，直接吸附进 Agent 视图
  - `agent-btn-text`（`data-testid=view-agent-menu-btn`）→ 包在 Popover 里，点击展开 Agent 列表
  - 文字后 `{(workspace.agents || []).length > 1 ? ▾ : null}`，仅多 Agent 时出现箭头
- 列表行 `agent-menu-row` 点击仍能吸附（真实鼠标验证 native=true, menu=false）

## 验证

- `npm run build:web` 通过；`astryx doctor` 0 失败
- `omb-react-smoke` 160/160
- 真实鼠标：点文字 → 菜单弹出（1 行 DeepSeek）；点菜单行 → native=true；点 logo → 直接 native=true