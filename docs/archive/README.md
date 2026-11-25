# 归档：status-bar 旧工作流

> 归档日期：2026-11-25。以下文档描述 `index.html` 工作台侧栏的改造路径。
> 默认入口已切到 `omb.html`，这条工作流已被 OMB 方案取代，不再维护。

## 文件

| 文件 | 内容 | 原路径 |
| :--- | :--- | :--- |
| [HANDOFF-status-bar.md](HANDOFF-status-bar.md) | 交接记录（2026-11-16） | 仓库根 |
| [status-bar-go-design.md](status-bar-go-design.md) | Go 状态服务设计 v3 | `docs/` |
| [status-bar-hud-variant.md](status-bar-hud-variant.md) | HUD 风格变体方案 B | `docs/` |
| [status-bar-simple-mode.md](status-bar-simple-mode.md) | Simple 模式方案 C | `docs/` |
| [status-bar-step45-delivery.md](status-bar-step45-delivery.md) | 壳集成 + 状态条接线落地记录 | `docs/` |
| [status-bar-visual-review.md](status-bar-visual-review.md) | 视觉原型评审 | `docs/` |

## 注意

文档正文里的 `docs/status-bar-*.md` 是**归档前的旧路径**，现在这些文件都在本目录，
请按上表的相对链接访问。正文保持原样以保留历史记录。

## 哪些部分还活着

- Go 状态服务本身仍在使用：`cmd/quorum-status/`、`shell/src/main/status-client.ts`。
- 侧栏信息展示的后续演进见 [../superpowers/plans/2026-11-25-omb-sidebar-agent-info.md](../superpowers/plans/2026-11-25-omb-sidebar-agent-info.md)。
