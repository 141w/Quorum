# 文档索引

> 最后整理：2026-12-19（对齐 v0.3.1-beta.2 与当前 README） · 本索引是找文档的唯一入口。
> 当前功能状态以仓库根的 [README.md](../README.md) 与代码为准；[DELIVERY.md](DELIVERY.md) 保留历史交付矩阵，产品演进方向见 [NEXT_PLAN.md](../NEXT_PLAN.md)。

## 一、先看这些

| 文档 | 作用 | 状态 |
| :--- | :--- | :--- |
| [DELIVERY.md](DELIVERY.md) | 安装、验证矩阵、已知限制、回滚；按时间倒序记录每次交付 | **权威交付记录** |
| [../README.md](../README.md) | 项目总览与快速开始 | 活跃（已对齐 v0.3.1-beta.2；历史交付细节见 DELIVERY） |
| [../NEXT_PLAN.md](../NEXT_PLAN.md) | Quorum 演进方案 v4：OMB 1:1 复刻 + Agent HUD + T3 Code 互联技术 | 目标方案 |
| [STATUS-ADAPTERS.md](STATUS-ADAPTERS.md) | 新增 CLI Agent 实时状态 adapter 的接入、测试与排查 | 扩展指南 |
| [PLUGIN-ARCHITECTURE.md](PLUGIN-ARCHITECTURE.md) | Agent 插件架构、清单/协议/安全边界与 Bun 方案对比 | **P0–P10 已实现** |

## 二、实施计划与复盘（按时间倒序）

| 文档 | 对应目标 | 状态 |
| :--- | :--- | :--- |
| [superpowers/plans/2026-11-28-omb-feedback-fixes.md](superpowers/plans/2026-11-28-omb-feedback-fixes.md) | 用户实测反馈修复（F1–F28）：侧栏过滤、设置页卡片化、per-agent MCP key、删除 Agent 级联摘除 MCP | ✅ 已完成 |
| [OMB-USER-FEEDBACK-2026-11-28.md](OMB-USER-FEEDBACK-2026-11-28.md) | 用户反馈逐条处置记录（F1–F28 状态与验收） | ✅ 活文档 |
| [superpowers/plans/2026-11-27-quorum-v5-daily-driver.md](superpowers/plans/2026-11-27-quorum-v5-daily-driver.md) | 下一阶段计划：跨 Agent 互联实战、OMB 日常化与 `Quorum.app` 瘦身封装（M1–M4 / T1–T10） | ✅ M1–M3 已完成 |
| [PROGRESS-REPORT-2026-11-27.md](PROGRESS-REPORT-2026-11-27.md) | 当前进度总结（五阶段完成 + 本轮三轮工作 + OCR 修复） | ✅ 活文档 |
| [superpowers/plans/2026-11-25-settings-t3-inspired.md](superpowers/plans/2026-11-25-settings-t3-inspired.md) | 设置页借鉴 T3（行级说明 + 不可用原因可见） | ✅ 2/2 Task 完成 |
| [superpowers/plans/2026-11-25-omb-sidebar-agent-info.md](superpowers/plans/2026-11-25-omb-sidebar-agent-info.md) | 侧栏 Agent 信息增强（状态徽标/相对时间/待你回复/聚合展开） | ✅ 5/5 Task 完成 |
| [OMB-POLISH-REPORT-2026-11-25.md](OMB-POLISH-REPORT-2026-11-25.md) | OMB 收尾 T1–T6 总结报告 | ✅ 已完成 |
| [superpowers/plans/2026-11-24-omb-shell-polish.md](superpowers/plans/2026-11-24-omb-shell-polish.md) | OMB 视觉收尾与默认终端联动 T1–T7 | ✅ 7/7 Task 完成 |
| [superpowers/plans/2026-11-22-quorum-orchestration-v2.md](superpowers/plans/2026-11-22-quorum-orchestration-v2.md) | 编排内核 v2（HTTP MCP / delegate_task / 会话级鉴权） | ✅ 已完成 |
| [next-plan-analysis.md](next-plan-analysis.md) | NEXT_PLAN 落地前分析与阶段拆分 | 参考（写于 Phase 1 前） |

## 三、评审记录（OCR）

代码评审报告写在仓库之外（`~/Documents/Qoder/ocr-reviews/`），避免污染评审输入；下表只记**范围与结论**，全文按会话 id 可查。

| 日期 | 范围 | 结论 | 处置 |
| :--- | :--- | :--- | :--- |
| 2026-12-02 | 工作区（logo / 六人会诊动画） | 0 / 0 / 0 | 报告 `Quorum-20261202-153107-30e9b42e`；`quorum-mark.js` 等被 OCR 按 default_path 排除，人工补核通过 |
| 2026-12-02 | `110707c..HEAD` | 0 critical / 1 high / 0 medium | 报告 `Quorum-20261202-154337-30e9b42e`；high 为 e2e 隔离 HOME 致真实 CLI 读不到凭据，已在 `f9a0f8f` 修复 |
| 2026-12-02 | 工作区（首轮视觉） | 0 / 1 high / 4 medium | 报告 `Quorum-20261202-141932-d39b5daa`；high 为误报（相位链路正常），medium 已修 3 条 |
| 2026-12-01 | `a4be64c..HEAD` | 0 critical / 2 high / 11 medium | 报告 `Quorum-20261201-171035-d5c51f38`；全部处置于 `110707c` |

## 四、早期方案与决策记录

这些文档记录**已经落地**的设计决策，保留作为决策依据，不再更新。

| 文档 | 内容 |
| :--- | :--- |
| [../Agent Hub 方案：跨厂商 AI Agent 协作总线.md](../Agent%20Hub%20方案：跨厂商%20AI%20Agent%20协作总线.md) | v0.1 原始方案（2026-10-25） |
| [../方案C-群主直连浏览器中继.md](../方案C-群主直连浏览器中继.md) | 群主直连 chrome-devtools-mcp 的决策与验收（2026-10-26，已落地） |

## 五、归档

- [archive/](archive/) —— 已被 OMB 方案取代的 status-bar 旧工作流文档（设计稿、视觉原型、交接记录）。
  这些文档描述的是 `index.html` 工作台侧栏的改造路径；当前入口为 `web/app.html`，故不再维护。

## 六、素材与设计参考

| 文件 | 用途 |
| :--- | :--- |
| [warp-adeberry-tokens.md](warp-adeberry-tokens.md) | Warp / Adeberry 设计 token 采集 |
| `console-*.png`、`warp-*.png` | 控制台与 Warp 界面的历史截图（验收存档） |
| [shell/DESIGN.md](../shell/DESIGN.md) / [shell/README.md](../shell/README.md) | Electron 壳设计与说明 |

## 整理原则

1. **README 与代码是当前状态来源**：DELIVERY 用于查历史交付与验证记录，不覆盖最新实现。
2. **计划文档不回填**：完成后保持原样，复盘另写报告（见 OMB-POLISH-REPORT）。
3. **归档不等于删除**：旧工作流文档移入 `archive/`，可追溯但不占主线视野。
4. **截图留在 docs/**：索引只列文本入口，图片按需直接引用。
