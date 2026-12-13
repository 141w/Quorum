# Overcome Remaining Gaps Plan

## Goal

把当前「macOS 本地可用、但有明确缺口」的 Quorum 推进到可正式发行、可接入外部平台、可真终端交互的状态。

## Principles

- 先做不需要外部凭据、可在当前环境端到端验证的部分。
- 需要架构决策的（PTY）先给选项，不擅自引入原生依赖。
- 需要外部账号/证书的（OAuth、APNs/FCM、公证）由用户提供后再接线，不伪造。
- 每一步都要有可复现测试或验收命令。

## Gap 1 — 真实 PTY 终端

**现状**：进程级持久会话已可用；不是 TTY，无 scrollback / 热重放 / 多端 attach。
**根因**：环境无 pty 设备（`script` → openpty denied；Python → out of pty devices）；项目零原生依赖。

**选项 A（推荐先做）**：PTY-lite，不引入原生依赖。
- 用 detached supervisor + 文件输出继续做进程级持久；增加 `sessions follow` 只读跟随输出。
- 补 scrollback 环形缓冲与会话索引；提供按 offset 续读。
- 验收：跨 Hub 重启后能跟随输出、无重复、有 offset 游标。
- 限制：子进程看到的仍是 pipe 而非 TTY。

**选项 B**：引入 `node-pty`（原生模块），提供真 TTY。需要放弃零原生依赖或设 optional + 预编译。
**选项 C**：自写 Rust/Go PTY helper。保持 JS 零原生，但引入第二个二进制与发布矩阵，成本最高。

**决策点**：用户已选择 **B（node-pty）**。已实现 PTY supervisor + 会话重连 + steer/resize；本机无 PTY 设备只能验证优雅失败，CI 中 SKIP，真 TTY 需在有 PTY 的本机验收。

## Gap 2 — 平台 OAuth / SOUL.md / 记忆

**现状**：连接器入站 + 出站回帖闭环已可用（共享密钥签名）。
**根因**：OAuth 需要平台应用与密钥；SOUL/记忆是产品设计而非协议缺失。

**我能直接做**：SOUL.md / MEMORY.md 按 connector/agent 目录读取并注入提示词；connector 身份与审计元数据。
**需要用户提供**：Slack / GitHub / Linear App ID + Secret + 回调域名 + scope；SOUL/记忆写入策略。

## Gap 3 — 移动审批 / Relay

**现状**：一次性审批令牌 + HTTP 作答已可用；无配对、推送、Relay。
**根因**：需要常驻服务、公网 TLS、设备注册、APNs/FCM 证书。

**克服路径**：
1. 本地 relay 核心（不需证书）：WebSocket 配对码 + 设备注册/撤销 + 短期 token 推送到配对客户端。
2. 审批桥接：pending_request 创建时把 token 推给配对设备；设备 POST 回答后首答生效。
3. 推送层：提供 APNs/FCM 证书后接真实推送；没有证书时用 WS 长连接。

**验收**：配对→收到待审→回答→任务恢复→未配对设备被拒→撤销后失效。

## Gap 4 — 跨平台安装包

**现状**：macOS .app 已真实产出并验证；三平台 CI 只做构建 + 打包预检。
**克服路径**：
1. 先用 @electron/packager 产出 win32/linux 便携目录（dir 模式）。
2. CI 三平台跑 package:check 之后加 package:portable，验证产物结构。
3. 再接 NSIS / AppImage / deb；每个在对应 runner 上真机启动测试。
4. 正式分发需要签名/公证：mac Developer ID + notarize；Windows EV 证书。

## Gap 5 — 真实模型 eval

**现状**：recorded 计分 + live 通路已实现；未跑真实模型。
**克服**：提供 QUORUM_EVAL_CMD 与预算后运行 npm run eval:live -- --cmd ...；CI 不跑付费调用。

## Recommended order

1. PTY-lite（不需外部条件）
2. 本地 Relay 核心 + 审批推送（不需证书）
3. 便携目录打包 + 三平台 CI 产物验收
4. SOUL/MEMORY 约定（需用户定策略）
5. OAuth（需平台凭据）
6. 签名/公证与真实推送证书（需证书）

## Immediate decision needed

PTY 走 A / B / C？默认建议 A。其余项可并行推进 2、3、4 中不依赖凭据的部分。
