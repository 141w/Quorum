# Orca 风格侧边栏与底部信号栏复刻（第一版）

日期：2026-12-15
参考：`refs/orca`（Orca 1.4.214）

## 参考阅读

- `refs/orca/docs/STYLEGUIDE.md` + `docs/styleguide/color.md`：monochrome、quiet 的视觉身份；sidebar 用 `--worktree-sidebar*` / `--sidebar-*` token；13px 侧栏字号、11px 类别标签、Geist。
- `refs/orca/src/renderer/src/components/sidebar/*`：`SidebarHeader`、`SidebarNav`、`SidebarSectionHeader`、`SidebarToolbar`、worktree 列表。
- `refs/orca/src/renderer/src/components/status-bar/StatusBarSurface.tsx` 与 `StatusBarUsageArea.tsx` / `usage/StatusBarProviderSegment.tsx`：24px 高状态栏 `h-6 px-3.5 gap-4 text-xs bg-shell-frame`，百分比 + mini bar 的用量段。
- `refs/orca/docs/assets/readme-hero.jpg`：整窗参考图（左侧 440px 侧栏 + 底部 24px 信号栏）。

## 第一版复刻内容

### 左侧侧边栏

- 取消原来半透明渐变，改为 Orca 的平坦中性色：日光 `#f5f5f5`，午夜 `#2a2a2a`；右边 1px `--quorum-sidebar-border`。
- 顶部品牌行：`Quorum` 品牌字 + 右侧 `ViewColumns` 折叠按钮（与 Orca 的 Orca + panel 图标同位）。
- 顶部导航：`会话` / `插件市场` 两行（对应 Orca 的 Tasks / Automations 位置与 30px 行高）。
- 分组标题：11px/600/0.05em 的 muted 小标（Orca Projects 风格）；`本机 Agent` 右端带 count pill。
- sidebar token 增加 `--quorum-sidebar-fg/muted/border/accent/...`，全部走 `light-dark` 数组。

### 底部信号栏（新增 `web/app/StatusBar.jsx`）

- 全宽 24px，14px 水平 padding，16px gap，12px 字号；上边 1px border，底色同 sidebar。
- 左侧：绿色在线点 + `Quorum 在线` / `群主待命`；中间是迷你用量条段：`评审 17% · 0/12`、`提及 0% · 0/30`、`派发 0 · 线程 0`；右侧 `模型 group/free`、host、刷新按钮。
- 数据来自 `window.shell.statusSnapshot()`（hub.quorum_enabled / quorum_running / open_threads / dispatches_last_hour / base_url）与 `window.shell.snapshot()`（quorum.reviews_last_hour / max_reviews_per_hour / mentions_*）；未写入任何虚构倒计时。
- App 结构：`app-shell`（column）→ `app-body`（row，原 Sidebar + app-main）→ `StatusBar`。

## 未做的（下一步慢慢补）

- Orca 的 workspace / worktree 树（host 分组、project 文件夹、worktree card、subagent 行、drag）没有等价数据模型，这一版用现有会诊群 + Agent 列表映射到相同视觉层级。
- Orca 的 usage popover、账号切换、caffeinate、git blame、ports 等状态段未接。
- Orca 的 pill tabs、pane card、right sidebar 未动。

## 验证

- `npm run build:web` 通过。
- `node scripts/omb-react-smoke.mjs` 通过（增加 3 条 Orca 复刻断言）。
- `npx astryx doctor --built web/app` 0 warnings / 0 failures。
- 截图：`docs/ui-orca/after-daylight.png`、`docs/ui-orca/after-midnight.png`。