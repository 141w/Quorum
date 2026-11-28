# OMB 用户反馈修复实施计划（2026-11-28）

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development. Steps use checkbox syntax.

**Goal:** 按 docs/OMB-USER-FEEDBACK-2026-11-28.md 的 F1–F14 分条修复，逐条测试并标记闭环。

**Architecture:** 纯前端 OMB（web/omb*.js/css/html）+ Hub 后端配置/存储 API。不引入构建、不新增 npm 依赖、不修改 web/app.js（已删除）。

**Tech Stack:** 原生 HTML/CSS/JS、Node ESM Hub、Electron accept 脚本。

## Global Constraints

- 按 F6：本轮**不打包、不安装、不动 /Applications**；先把 LaunchAgent 切回仓库构建产物以便测试。
- 每条修复完成必须在反馈文档把状态改为 🟢，写提交 hash 与验证证据。
- 所有 UI 文案中文；颜色走 CSS 变量；图标优先用 Astryx 语义图标（内联 SVG，无新依赖）。
- 验证基线：node scripts/omb-smoke.mjs、npm run verify；UI 相关另跑 omb-accept。

---
### T1 F6 清理打包依赖

**Scope:** shell/dist-app/（删除）、LaunchAgent plist（切回仓库 dist/main.js）。验收：Hub 由仓库产物启动、dist-app 不存在。

- [ ] 实现并补断言
- [ ] 测试并提交
- [ ] 更新反馈文档状态与证据

---

### T2 F1 历史数据清理入口

**Scope:** web/omb.html/js/css + 后端清理端点；范围区分群聊/线程/事件/UI 偏好，二次确认，不动凭据。验收：清理后快照为空、配置仍在。

- [ ] 实现并补断言
- [ ] 测试并提交
- [ ] 更新反馈文档状态与证据

---

### T3 F2+F3 扫描与添加 Agent

**Scope:** src/host-discovery.ts 扩展 qoder/DSH desktop/codex 探测；候选加「添加」按钮走 POST /v1/agents。验收：候选可添加、添加后同步、重复幂等、桌面路由正确。

- [ ] 实现并补断言
- [ ] 测试并提交
- [ ] 更新反馈文档状态与证据

---

### T4 F4+F5 布局切换与图标

**Scope:** 设置页加列表/图标切换并持久化；用 Astryx 语义图标替换 ⚙/›/• 等。验收：切换即时且刷新保留、图标可访问名正确、无新依赖。

- [ ] 实现并补断言
- [ ] 测试并提交
- [ ] 更新反馈文档状态与证据

---

### T5 F7+F10 首页与左下精简

**Scope:** renderRoster 只显示已注册/活跃/待处理；左下合并为单一设置入口。验收：干净 home 简洁、功能不丢。

- [ ] 实现并补断言
- [ ] 测试并提交
- [ ] 更新反馈文档状态与证据

---

### T6 F8 初始化页面

**Scope:** 首次启动引导必填项（Hub 地址/token、模型或跳过、默认终端、启用 Quorum），完成写标记，设置页可重跑。验收：全新 home 弹引导、校验生效、可重跑。

- [ ] 实现并补断言
- [ ] 测试并提交
- [ ] 更新反馈文档状态与证据

---

### T7 F9+F14 概念说明

**Scope:** 会诊线程 = 委派子会话；巡检 = Quorum 定时检查并分派，涉及成本。UI tooltip + 文档说明。验收：界面能读到准确解释。

- [ ] 实现并补断言
- [ ] 测试并提交
- [ ] 更新反馈文档状态与证据

---

### T8 F11 设置页丰富配置项

**Scope:** 后端已有 config/limits/defaultTerminal/quorum 配置接入设置页，标注即时/重启生效。验收：读写闭环、刷新回读一致。

- [ ] 实现并补断言
- [ ] 测试并提交
- [ ] 更新反馈文档状态与证据

---

### T9 F12+F13 输入框

**Scope:** focus-visible 替换鼠标高亮；#btnPlus 实现附加面板或隐藏。验收：鼠标无高亮、键盘有焦点、+ 有明确行为。

- [ ] 实现并补断言
- [ ] 测试并提交
- [ ] 更新反馈文档状态与证据

---

### T10 全量回归与闭环

**Scope:** F1–F14 状态 🟢 + 提交 hash + 验证证据。验收：verify 0 FAIL、omb-accept 全绿、文档无 🔴。

- [ ] 实现并补断言
- [ ] 测试并提交
- [ ] 更新反馈文档状态与证据

---

## Self-Review

- T1=F6, T2=F1, T3=F2/F3, T4=F4/F5, T5=F7/F10, T6=F8, T7=F9/F14, T8=F11, T9=F12/F13, T10=F15 —— 覆盖全部反馈。
- 本轮明确不打包、不安装。
