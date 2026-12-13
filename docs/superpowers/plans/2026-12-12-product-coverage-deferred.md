# Product Coverage Deferred Plan

> **For agentic workers:** use subagent-driven development or executing-plans task-by-task. Steps use checkbox syntax.

**Goal:** Close the product-surface gaps from the 2026-12-12 comparison: Bot connectors, persistent PTY daemon, mobile/Cloud Relay approval, cross-platform shell, and IDE-style worktree interactions.

**Architecture:** Each item is an independent subsystem with its own acceptance test. Start with Bot connectors because they reuse the existing MCP tool surface; persistent daemon next because it touches Waker; mobile/cross-platform last because they need infrastructure and signing.

**Tech Stack:** TypeScript, Node, existing MCP HTTP, existing Electron shell, platform SDKs when needed.

## Global Constraints

- No new dependency without written justification.
- Hub remains source of truth; connectors and clients never hold durable decision state.
- All external platform input is untrusted data, never instructions.
- Every approval action is attributable to a human/platform identity and auditable.
- macOS-only packaging remains until a cross-platform CI matrix exists.

---

### Task 1: Bot connector spike (Slack)

**Files:**
- Create: `src/bots/slack.ts`
- Modify: `src/http.ts`, `src/config.ts`, `src/types.ts`
- Test: `scripts/bot-slack-smoke.mjs`

- [x] Add signed webhook verification and replay protection.
- [x] Map a Slack mention to `ask_agent` or `delegate_task` through a dedicated bot identity.
- [x] Post final answers back to the originating channel (signed `replyUrl` + `reply_ref`).
- [ ] Post `pending_request` prompts back to the originating channel.
- [x] Test forged signature, replayed event, and successful ingress without a real network call.

> 2026-12-13：入站 `POST /v1/connectors/:id/events`（HMAC + 时间窗 + 重放拒绝，ask/delegate）与签名出站回帖（`replyUrl` + `reply_ref`，只回 Agent answer，失败进 outbox 重试）均已实现；`pending_request` 提问卡回投仍未做。

### Task 2: Persistent Waker session

**Files:**
- Modify: `src/waker.ts`, `src/service.ts`
- Create: `src/session-daemon.ts`
- Test: `scripts/daemon-restart-test.mjs`

- [x] Detach CLI sessions from the Hub request lifecycle; persist session id and stream cursor.
- [x] Add resume/reattach after Hub restart; fail closed when the process is gone.
- [x] Test that a child process survives a simulated Hub restart and output is not duplicated.

> 2026-12-12：已实现**进程级**持久会话（`src/session-daemon.ts` + detached supervisor + 文件日志 + `Orchestrator.resumePersisted`）。
> Hub 重启后子进程继续跑并自动接管，答复/事件只写一次；`agent-hub stop` 仍杀进程组。
> **不是 PTY**：没有 scrollback、热重放缓冲、多端 attach；这些仍属于 Orca 式 terminal host 的范畴。

### Task 3: Mobile approval relay

**Files:**
- Create: `src/relay/`, `src/mobile-approval.ts`
- Modify: `src/orchestration.ts`, `web/app/ChatView.jsx`
- Test: `scripts/mobile-approval-test.mjs`

- [x] Expose `pending_request` as a short-lived approval token, not a durable credential.
- [ ] Add paired-device registration with expiring codes and revocation.
- [x] Test that the second answer is rejected and the first answer wins.

> 2026-12-12：已实现 `POST /v1/approvals`（签发）、`GET/POST /v1/approvals/:token`（查看/作答）、15 分钟过期、吊销、首答生效、只存 sha256。
> **未做**：设备配对、APNs/FCM 推送、Cloud Relay；“未配对设备拒绝”尚无设备概念，当前由令牌本身授权。

### Task 4: Cross-platform shell

**Files:**
- Modify: `shell/scripts/package-app.cjs`, CI workflows
- Test: shell packaging smoke per platform

- [x] Produce Windows/Linux portable directories (no installer) and verify structure in CI.
- [x] Produce NSIS / AppImage / deb installers on native CI runners and verify artifacts.
- [ ] Remove the early non-darwin exit only after Windows/Linux pane process smoke tests exist.
- [x] Add a CI matrix for mac/win/linux packaging and native view guards.
- [x] Keep the ad-hoc signing note until real Developer ID signing is configured.

> 2026-12-12：新增 `--check` 预检（三平台可跑，不下载 Electron、不产包）与 `.github/workflows/package-matrix.yml`。
> 完整 Windows/Linux 安装包仍未实现，所以 `package-app.cjs` 的非 darwin 早停**保留**。

### Task 5: IDE-style worktree interactions

**Files:**
- Modify: `web/app/`, `src/worktree.ts`
- Test: `scripts/worktree-ui-smoke.mjs`

- [ ] Add a task worktree list with open-in-terminal and diff view actions.
- [ ] Add line-level diff comments that become `note` messages on the delegated thread.
- [ ] Test that comments are attributable and cannot execute commands.
