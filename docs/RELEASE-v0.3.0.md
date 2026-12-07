# Quorum v0.3.0 发布说明

> 基线：v0.2.0（`7dc57d4`）。本版本共 76 + 1 个提交，聚焦「前端换血、插件生态、品牌落地、稳定性收口」。

## 一、前端迁移到 React 19 + Astryx

- OMB 前端从原生 IIFE 迁移到 React 19 + Astryx，保留旧 OMB 的侧栏、会话流、composer、设置视觉基座。
- 侧栏 Agent 头像恢复 canvas HUD 状态圆环；rail 态放大到 52/3.5/28，空闲显示原厂 Logo，活跃走活体 Bot。
- 皮肤与 Astryx theme mode 同步；模型配置改为多提供商列表，支持协议、目录、保留凭据；设置页改为左侧分类导航。
- 侧栏毛玻璃真实可用：壳内 DOM 透明、macOS vibrancy 用 `under-window`，侧栏加主题光晕底，浅色/深色主题都能看出磨砂层次；主体保持实色。

## 二、Agent 插件系统与市场（P0–P10）

- 从 Sidecar 协议、信任锁、CLI 到 SDK / `create-quorum-plugin` 模板。
- 声明式只读探针（json/jsonl/sqlite）、WASI 隔离、签名/公证校验、远程索引与 engines 兼容矩阵。
- 多公钥信任库、实时撤回、依赖解析、多版本共存、密钥生命周期与审计汇聚。
- Merkle 审计、跨 Hub 去重、签名吊销、市场 UI、一键安装、截图评分与双向同步。

## 三、原生面板、状态与调度

- Agent 原生视图改为独立页面，保留上下边框；前台点击保持 pane 前台；simple fullscreen 避免独立 Space 藏住原生 pane。
- 状态服务补 Claude / Codex / OpenCode 实时 adapter，终端直接对话也能显示进行中。
- Agent 完成提醒与原生页直达设置；DSH 多实例按 pid 定位并在布局稳定后同步面板边界。
- 台前调度探测改异步，不再同步阻塞主进程；显示器插拔后重算外窗位置。

## 四、品牌与交付物

- 换用新 Quorum logo（六人会诊手绘图）：UI、App 图标、DMG 全面统一。
- 群主专属分层动画：idle 呼吸 / working 六成员依次点亮 / asking 中心脉冲 / done 收束。
- App 图标改为纯白底，新增可复现的 `npm run make:icon`。
- DMG 生成支持 diskutil → hdiutil → makehybrid + convert 三级兜底，受限环境也能出包。
- 删除已无引用的 `quorum-logo.svg`。

## 五、稳定性与环境审计

- 并发 hub.json 写改成锁 + 基线三方合并；同 home 双实例并发建库加锁重试。
- Finder 启动从 LaunchAgent 反查 home；MCP 跨 home 冲突拒绝静默复用。
- 回合已结束时 queue 消息不再静默丢失；steer 排水、fenced 选块、恢复出厂中止等只读审计修复。
- 环境假设审计：日期本地化、端口/状态服务、终端 Space 与进程名、PATH、配置原子写、健康校验、CLI 时区、皮肤 auto、reduced-motion。

## 六、验证

- `npm run verify` EXIT=0，869 项通过。
- `omb-smoke` / `omb-react-smoke` 全绿；真实 Electron 壳内 CDP 读计算样式确认侧栏透明、主体实色；浅色/深色主题截图确认毛玻璃可见。
- 历史提交保持原样，不重写、不 force push；以本标签锚定版本。
