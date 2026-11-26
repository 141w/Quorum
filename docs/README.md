# 文档索引

> 最后整理：2026-11-27（v5 M1-M3） · 本索引是找文档的唯一入口。
> 项目状态以 [DELIVERY.md](DELIVERY.md) 为准；产品演进方向以仓库根的 [NEXT_PLAN.md](../NEXT_PLAN.md) 为准。

## 一、先看这些

| 文档 | 作用 | 状态 |
| :--- | :--- | :--- |
| [DELIVERY.md](DELIVERY.md) | 安装、验证矩阵、已知限制、回滚；按时间倒序记录每次交付 | **权威交付记录** |
| [../README.md](../README.md) | 项目总览与快速开始 | 活跃（状态标注停留在 2026-10-31，细节以 DELIVERY 为准） |
| [../NEXT_PLAN.md](../NEXT_PLAN.md) | Quorum 演进方案 v4：OMB 1:1 复刻 + Agent HUD + T3 Code 互联技术 | 目标方案 |

## 二、实施计划与复盘（按时间倒序）

| 文档 | 对应目标 | 状态 |
| :--- | :--- | :--- |
| [superpowers/plans/2026-11-27-quorum-v5-daily-driver.md](superpowers/plans/2026-11-27-quorum-v5-daily-driver.md) | 下一阶段计划：跨 Agent 互联实战、OMB 日常化与 `Quorum.app` 瘦身封装（M1–M4 / T1–T10） | 📋 待执行 |
| [PROGRESS-REPORT-2026-11-27.md](PROGRESS-REPORT-2026-11-27.md) | 当前进度总结（五阶段完成 + 本轮三轮工作 + OCR 修复） | ✅ 活文档 |
| [superpowers/plans/2026-11-25-settings-t3-inspired.md](superpowers/plans/2026-11-25-settings-t3-inspired.md) | 设置页借鉴 T3（行级说明 + 不可用原因可见） | ✅ 2/2 Task 完成 |
| [superpowers/plans/2026-11-25-omb-sidebar-agent-info.md](superpowers/plans/2026-11-25-omb-sidebar-agent-info.md) | 侧栏 Agent 信息增强（状态徽标/相对时间/待你回复/聚合展开） | ✅ 5/5 Task 完成 |
| [OMB-POLISH-REPORT-2026-11-25.md](OMB-POLISH-REPORT-2026-11-25.md) | OMB 收尾 T1–T6 总结报告 | ✅ 已完成 |
| [superpowers/plans/2026-11-24-omb-shell-polish.md](superpowers/plans/2026-11-24-omb-shell-polish.md) | OMB 视觉收尾与默认终端联动 T1–T7 | ✅ 7/7 Task 完成 |
| [superpowers/plans/2026-11-22-quorum-orchestration-v2.md](superpowers/plans/2026-11-22-quorum-orchestration-v2.md) | 编排内核 v2（HTTP MCP / delegate_task / 会话级鉴权） | ✅ 已完成 |
| [next-plan-analysis.md](next-plan-analysis.md) | NEXT_PLAN 落地前分析与阶段拆分 | 参考（写于 Phase 1 前） |

## 三、早期方案与决策记录

这些文档记录**已经落地**的设计决策，保留作为决策依据，不再更新。

| 文档 | 内容 |
| :--- | :--- |
| [../Agent Hub 方案：跨厂商 AI Agent 协作总线.md](../Agent%20Hub%20方案：跨厂商%20AI%20Agent%20协作总线.md) | v0.1 原始方案（2026-10-25） |
| [../方案C-群主直连浏览器中继.md](../方案C-群主直连浏览器中继.md) | 群主直连 chrome-devtools-mcp 的决策与验收（2026-10-26，已落地） |

## 四、归档

- [archive/](archive/) —— 已被 OMB 方案取代的 status-bar 旧工作流文档（设计稿、视觉原型、交接记录）。
  这些文档描述的是 `index.html` 工作台侧栏的改造路径；默认入口已切到 `omb.html`，故不再维护。

## 五、素材与设计参考

| 文件 | 用途 |
| :--- | :--- |
| [warp-adeberry-tokens.md](warp-adeberry-tokens.md) | Warp / Adeberry 设计 token 采集 |
| `console-*.png`、`warp-*.png` | 控制台与 Warp 界面的历史截图（验收存档） |
| [shell/DESIGN.md](../shell/DESIGN.md) / [shell/README.md](../shell/README.md) | Electron 壳设计与说明 |

## 整理原则

1. **DELIVERY 是事实源**：任何“当前状态”冲突，以 DELIVERY 最新条目为准。
2. **计划文档不回填**：完成后保持原样，复盘另写报告（见 OMB-POLISH-REPORT）。
3. **归档不等于删除**：旧工作流文档移入 `archive/`，可追溯但不占主线视野。
4. **截图留在 docs/**：索引只列文本入口，图片按需直接引用。
