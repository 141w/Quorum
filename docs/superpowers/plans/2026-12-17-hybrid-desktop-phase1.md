# 混合桌面端会话接力第一阶段

日期：2026-12-17

## 已实现

- Store/Thread：`sessionId`、`cwd`、`syncCursor`、`externalUrl`、`attachedAt`；Message：`externalId`、`source`。
- Store：active attach registry、`findLatestThreadForAgent`、`insertSyncedMessage`（external_id 唯一键 + 近邻文本指纹防重）。
- `desktop-runtime.ts`：runtime 归一、安全 sessionId、随包 CLI、深链白名单、桌面写锁检测。
- `session-extract.ts`：Claude/DSH/Codex sessionId 提取；headless resume 参数；interactive resume spec。
- Router/Waker：workspace cwd 透传；已有 session 的无头续接；桌面写锁 409；DSH/Codex JSONL 回答解析。
- `TranscriptSyncer`：DSH `.jsonl.zstd` 与 Claude `.jsonl` 增量回采；Hub 启动后 2.5s 轮询已吸附/有游标线程。
- HTTP：workspace+Agent 复用活跃线程；`GET /v1/threads/:id/attach`；`POST /v1/threads/:id/sync-turn`；`PATCH /v1/threads/:id/external-url`。
- MCP：`session_bind`（write）和 `session_sync_turn`（submit），无本地账本时由桌面端回写。
- Shell：`attachAgentSession` 编排；DSH Cordis focus bridge 安装/focus 文件；桌面深链/窗口吸附；CLI launcher（0700、POSIX 转义）并新 tab 自动执行。
- UI：查看 Agent 直接接力当前 workspace 线程；NativeView 顶栏显示同步策略与刷新；关闭原生视图前拉一次账本并返回原 workspacePane。

## 阶段范围

- 本机真机优先：DeepSeek Harness Desktop、Claude、Qoder CN。
- Codex/Qoder 国际版：代码路径与 fixture 已留，真机验收待安装环境。
- DSH 精确聚焦需要 Cordis bridge；首次 attach 会写 focus 文件并幂等生成插件文件，热加载失败时需重启 DSH。

## 验证

- `npm run verify` rc=0（清理旧测试端口进程后）。
- `omb-react-smoke` 171/171。
- `transcript-sync-smoke`、`mcp-session-tools-smoke`、`terminal-launcher-test`、`hybrid-desktop-sync-test` 通过；真实 DSH/Claude 账本只读回采通过。
- 打包替换后仍需做一次真实 attach descriptor / DSH focus 端到端验收。