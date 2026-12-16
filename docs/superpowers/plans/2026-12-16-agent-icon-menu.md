# 查看 Agent 按钮：Agent 图标 + 可点列表

日期：2026-12-16

## 反馈

顶部「查看 Agent」按钮左侧不该是状态点，要换成当前 Agent 的图标；点击应弹出当前项目下参与过的 Agent 列表，选择后才吸附。

## 处理

- ChatView workspace 头部的按钮左侧改为 `BrandImage kind="member"`，取 `brandSrc(workspace.agents[0].runtime)`。
- 按钮改为 Astryx `Popover`：`agent-menu` 面板列出 `workspace.agents`（同 cwd 的项目参与者），每行显示 Agent 图标、名称、runtime / 最近会话、状态。
- 点击某一行才调用 `onViewAgent(agent)` 吸附。
- Popover 内容位于 `head-controls`（其祖先为 `pointer-events: none`），为 `agent-menu` / `agent-menu-row` 等显式加 `pointerEvents: 'auto'`；真实鼠标坐标点击验证生效。

## 验证

- `npm run build:web` 通过；`npx astryx doctor` 0 失败
- `node scripts/omb-react-smoke.mjs`：160/160（新增图标 + 列表断言）
- Electron 真实鼠标：点击按钮弹出 1 行 DeepSeek 菜单；点击菜单行后 `native=true, menu=false`