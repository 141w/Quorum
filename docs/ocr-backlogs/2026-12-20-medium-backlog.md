# OCR Medium Backlog（2026-12-20）

来源：最大面积 OCR session `b1690670`（`9bdde91..6dcd95d`，240 文件范围，部分失败）。

本文件记录 303 条 medium；58 条 high 正在单独修复。

## 汇总

| 文件 | 条数 |
|---|---:|
| `scripts/pi-mcp-extension-smoke.mjs` | 43 |
| `shell/src/main/plugin-meta.ts` | 19 |
| `src/orchestration.ts` | 13 |
| `cmd/quorum-status/status/plugin_host.go` | 7 |
| `src/plugin-index.ts` | 7 |
| `src/store.ts` | 7 |
| `evals/tool-use/run.mjs` | 6 |
| `web/app/App.jsx` | 6 |
| `shell/scripts/omb-accept.cjs` | 5 |
| `src/audit-sync.ts` | 5 |
| `src/installers.ts` | 5 |
| `scripts/live-interconnect-e2e.mjs` | 4 |
| `scripts/live-usability-check.mjs` | 4 |
| `shell/scripts/view-route-test.cjs` | 4 |
| `shell/src/main/desktop-pane.ts` | 4 |
| `src/connector-outbound.ts` | 4 |
| `src/doctor.ts` | 4 |
| `src/http.ts` | 4 |
| `src/projection.ts` | 4 |
| `web/app/ChatView.jsx` | 4 |
| `web/omb-data.js` | 4 |
| `packages/create-quorum-plugin/src/index.ts` | 3 |
| `packages/plugin-sdk/src/index.ts` | 3 |
| `scripts/daemon-restart-test.mjs` | 3 |
| `scripts/mcp-url-guard.mjs` | 3 |
| `scripts/output-smoke.mjs` | 3 |
| `scripts/plugin-smoke.mjs` | 3 |
| `src/approvals.ts` | 3 |
| `src/event-kernel.ts` | 3 |
| `src/session-daemon.ts` | 3 |
| `web/app/PluginMarketView.jsx` | 3 |
| `web/omb.js` | 3 |
| `.github/workflows/release-beta.yml` | 2 |
| `cmd/quorum-status/main.go` | 2 |
| `cmd/quorum-status/status/registry_codex.go` | 2 |
| `cmd/quorum-status/status/registry_opencode.go` | 2 |
| `cmd/quorum-status/upstream/client.go` | 2 |
| `designs/quorum-prototype/project/Main.dc.html` | 2 |
| `designs/quorum-prototype/project/SettingsQuorum.dc.html` | 2 |
| `fix-extensions.mjs` | 2 |
| `scripts/connector-outbound-test.mjs` | 2 |
| `scripts/connector-test.mjs` | 2 |
| `scripts/eval-live-test.mjs` | 2 |
| `scripts/installer-check.mjs` | 2 |
| `scripts/projection-test.mjs` | 2 |
| `scripts/pty-test.mjs` | 2 |
| `scripts/session-output-e2e-test.mjs` | 2 |
| `scripts/store-smoke.mjs` | 2 |
| `scripts/thread-send-smoke.mjs` | 2 |
| `shell/scripts/env-guard-smoke.cjs` | 2 |
| `shell/scripts/fake-hub.cjs` | 2 |
| `shell/src/main/ipc.ts` | 2 |
| `src/audit.ts` | 2 |
| `src/handoff.ts` | 2 |
| `src/mcp-info.ts` | 2 |
| `src/revocations.ts` | 2 |
| `src/semver.ts` | 2 |
| `src/service.ts` | 2 |
| `src/transcript-sync.ts` | 2 |
| `.gitignore` | 1 |
| `cmd/quorum-status/status/engine.go` | 1 |
| `cmd/quorum-status/status/registry.go` | 1 |
| `designs/quorum-prototype/project/AgentContainer.dc.html` | 1 |
| `designs/quorum-prototype/project/SettingsModel.dc.html` | 1 |
| `scripts/agent-catalog-test.mjs` | 1 |
| `scripts/approval-e2e-test.mjs` | 1 |
| `scripts/build-web.mjs` | 1 |
| `scripts/capabilities-test.mjs` | 1 |
| `scripts/daemon-hub-restart-test.mjs` | 1 |
| `scripts/effect-worker-test.mjs` | 1 |
| `scripts/event-archive-test.mjs` | 1 |
| `scripts/event-kernel-test.mjs` | 1 |
| `scripts/guard-exit-code.mjs` | 1 |
| `scripts/handoff-smoke.mjs` | 1 |
| `scripts/host-remote-exec-test.mjs` | 1 |
| `scripts/host-routing-smoke.mjs` | 1 |
| `scripts/mcp-http-smoke.mjs` | 1 |
| `scripts/mcp-install-smoke.mjs` | 1 |
| `scripts/omb-react-smoke.mjs` | 1 |
| `scripts/outbox-test.mjs` | 1 |
| `scripts/plugin-template-smoke.mjs` | 1 |
| `scripts/portable-check.mjs` | 1 |
| `scripts/real-ask.mjs` | 1 |
| `scripts/session-output-test.mjs` | 1 |
| `scripts/session-smoke.mjs` | 1 |
| `scripts/status-smoke.mjs` | 1 |
| `scripts/task-graph-test.mjs` | 1 |
| `scripts/waker-smoke.mjs` | 1 |
| `scripts/worktree-host-test.mjs` | 1 |
| `shell/package.json` | 1 |
| `shell/scripts/hosts-bridge-test.cjs` | 1 |
| `shell/scripts/hub-bundle.cjs` | 1 |
| `shell/scripts/omb-hosts-e2e.cjs` | 1 |
| `shell/scripts/package-app.cjs` | 1 |
| `shell/scripts/package-installer.cjs` | 1 |
| `shell/scripts/package-portable.cjs` | 1 |
| `shell/scripts/stage-app.cjs` | 1 |
| `shell/scripts/t7-visual-check.cjs` | 1 |
| `shell/src/main/index.ts` | 1 |
| `src/connectors.ts` | 1 |
| `src/effect-worker.ts` | 1 |
| `src/event-sink.ts` | 1 |
| `src/host-discovery.ts` | 1 |
| `src/index-keys.ts` | 1 |
| `src/mcp-shim.ts` | 1 |
| `src/plugins.ts` | 1 |
| `src/pty-supervisor.ts` | 1 |
| `src/session-extract.ts` | 1 |
| `src/session.ts` | 1 |
| `web/app/StatusBar.jsx` | 1 |
| `web/app/bridge.js` | 1 |
| `web/app/useOmb.js` | 1 |

## 明细

### `.github/workflows/release-beta.yml`

- **3–4 · security** — The workflow grants `contents: write` to every build job. Only the publish job needs repository write access; macOS, Linux, and Windows jobs execute dependency install/build scripts with an unnecessarily powerful token. Use `contents: read` at workflow scope and override it to `write` only in `publish`.
- **143–144 · security** — The third-party release action is referenced by the mutable `@v2` tag while running with repository write permission. Pin it to a full commit SHA so a moved or compromised tag cannot arbitrary-code-execute in the release job.

### `.gitignore`

- **15–17 · security** — The rewrite drops the defensive `.env` exclusion. This tree still contains real API-key usage (README documents OPENROUTER_API_KEY), so a developer-created `.env` in the repository root is now reported as an untracked file and can be accidentally committed. Runtime storage is already scoped under ignored home directories, but that does not protect local credential files. Retain a root `.env` rule (and optionally `.env.*` variants).

### `cmd/quorum-status/main.go`

- **166–170 · bug** — All or nothing snapshot fetch makes status fragile and can go permanently stale. FetchSnapshot requires all four endpoints to succeed, and refreshLoop then marks the hub offline and discards the entire frame. If the hub restarts with the `/v1/group/messages` route unavailable, agent/thread/quorum data is discarded too. Conversely, an old `working` thread persists as `busy` indefinitely once the hub stops emitting events, because RefreshProcesses reuses the cached snapshot and no absolute staleness bound is applied. At minimum separate optional group data from required status data, and bound/re…
- **58–60 · bug** — The documented `QUORUM_REQUIRE_NOTARIZED_PLUGINS` behavior does not imply code signing, but this flag only sets the notarization env var while `plugin_manifest.go` separately requires `sig.Signed` only when `QUORUM_REQUIRE_SIGNED_PLUGINS` is set. With notarization required alone, a signed-but-not-notarized binary is rejected, but an unsigned binary can pass if `spctl` assessment succeeds (and `Notarized` is not independently tied to `Signed`). This makes the flag semantics inconsistent and potentially fail-open. Require notarization to imply signature validation, or check both explicitly.

### `cmd/quorum-status/status/engine.go`

- **188–188 · bug** — `ready` is only set after a completely successful upstream frame. `FetchSnapshot` fails the whole frame if `/v1/group/messages` (or any other endpoint) fails, so if the hub is reachable but that endpoint is unavailable, the health endpoint never becomes ready and StatusClient gives up/restarts the sidecar even though agent/thread/quorum status could be served. Decouple group-fetch failure from the required status frame, or allow a degraded frame to become ready.

### `cmd/quorum-status/status/plugin_host.go`

- **276–278 · bug** — When a sidecar exits or restarts, runLoop always calls clearRuntime before backing off. This deletes the last good cached state immediately on the first failure, so the nullGrace/pluginFailureTTL cache logic in applyResult never preserves state across process crashes. A flaky plugin will therefore make every affected runtime flicker back to the thread-derived idle state on each crash instead of retaining the last known state for the documented grace window. Clear the cache only after the failure grace is exhausted (or explicitly mark the cached state as stale with an expiry).
- **502–503 · bug** — There is no parent-death guarantee for native sidecars: startPluginProcess sets Setpgid but does not request Linux PR_SET_PDEATHSIG or an equivalent parent-death mechanism. If quorum-status is killed with SIGKILL, the sidecar is left running and reparented, contrary to the documented orphan-prevention contract. This is especially reachable because the desktop shell escalates a 3-second shutdown timeout to SIGKILL. Add a platform-specific parent-death signal (and re-check the parent after spawning to close the race), or make graceful stdin-EOF handling a hard requirement with an external watchd…
- **152–160 · performance** — SetActiveRuntimes holds h.mu across pluginSignature and reloadLocked, which perform filesystem I/O, file hashing, symlink resolution, and potentially 5s codesign/spctl checks. Engine.Apply calls this synchronously, while Snapshot/Overrides need the same lock, so a slow disk or signature check stalls status refresh and HTTP snapshot reads despite the non-blocking contract. Perform discovery/signature work outside the lock, then use h.mu only to swap records and reconcile runners.
- **208–214 · bug** — When discovery fails during hot reload, the old h.byID, h.records, and h.overrides maps are left intact. SetActiveRuntimes then iterates that stale byID and restarts the previously trusted sidecars even though the lock is invalid and Disabled reports '*'. A malformed or partially written plugins-lock.json therefore fails open and keeps old plugins executing. Clear all record/override state and keep runners stopped on discovery errors, or otherwise prevent stale records from being restarted.
- **331–332 · bug** — Returning started=true when an initialized sidecar exits makes runLoop reset its backoff to one second. A plugin that crashes immediately after initialize is therefore respawned every second indefinitely instead of receiving exponential backoff. Treat unexpected exit as a failed start, or reset backoff only after the sidecar has remained healthy for a meaningful period.
- **606–612 · bug** — The timeout select starts only after the synchronous stdin write. If a sidecar stops reading, p.stdin.Write can block forever on a full pipe, so status polling, shutdown, and PluginHost.Close can all hang; the 500ms and 1.2s timeouts do not bound this path. Make writes deadline/cancellation aware and ensure timeout or cancellation closes or otherwise unblocks the pipe.
- **586–590 · bug** — A stdout line larger than 64 KiB makes Scanner terminate permanently, but this only records p.fatal, which no code consumes. runOnce continues polling a process whose protocol reader is gone, causing every status call to time out and never disconnecting/restarting the plugin as required. Propagate the read failure to runOnce so the runner can terminate the process, back off, and respawn it.

### `cmd/quorum-status/status/registry.go`

- **79–82 · bug** — `Refresh` documents that failed reads retain the last good state, but `next` only contains successful reads and replaces `r.last` wholesale. A transient ReadDir/JSON/sqlite error or Codex freshness miss therefore removes an existing busy/waiting state, causing `Engine.Apply` to derive idle or a lower-priority thread state and emit false `agent.state_changed` events. Preserve the previous per-runtime value when an enabled runtime cannot be read (with a bounded stale TTL), and only remove values for disabled runtimes or explicitly confirmed idle.

### `cmd/quorum-status/status/registry_codex.go`

- **70–76 · bug** — `codexLastTurnState` starts reading at `size-4MiB` in the middle of a JSONL record, so the first line is normally a truncated fragment. If that fragment is a long `response_item` or reasoning record larger than the scanner's 2 MiB token limit, `scanner.Scan()` stops at that fragment, `scanner.Err()` is never checked, and the function returns the preceding `last` state (often empty). A valid recent turn can then be reported as unknown/idle. Discard the first partial line when seeking and stop with an error/no-result on `scanner.Err()` rather than returning a partial view as authoritative.
- **69–75 · bug** — When the tail seek lands inside a JSONL record, the first line is a suffix of that record and is not necessarily a complete newline-delimited event. It should be discarded before scanning; otherwise a suffix can be interpreted as valid data and scanning can also terminate early on a very large truncated line. Also handle `scanner.Err()` explicitly instead of treating a truncated scan as a complete view.

### `cmd/quorum-status/status/registry_opencode.go`

- **35–38 · bug** — The opencode reader waits up to 2 seconds for the sqlite subprocess while `Engine.Apply` calls `ProcessRegistry.Refresh` synchronously. Since `RefreshProcesses` invokes `Apply` every 2 seconds on the main refresh goroutine, a locked or slow `opencode.db` can stall hub event processing and snapshot refresh for the full timeout (and repeated locked reads can approach continuous blocking). Run registry I/O off the refresh/Apply path or cache it asynchronously so the status engine remains responsive.
- **42–48 · bug** — `now` is never used and there is no freshness bound for an assistant row with `time.completed` absent. If OpenCode exits or crashes mid-turn, that row remains incomplete and this reader reports `busy` forever; `DeriveAgents` gives busy highest priority, so the HUD never returns to idle. Treat old incomplete assistant messages as unknown, or verify a live session/process, using a bounded busy-age window.

### `cmd/quorum-status/upstream/client.go`

- **211–216 · bug** — The cursor is advanced before the event is handed to the consumer. If `ctx` is cancelled while the 256-entry buffer is full (for example during a config-triggered reconnect while the main goroutine is refreshing), the select can return via `ctx.Done()` without delivering `ev`, but replay resumes after `ev.Seq` and permanently skips it. `consumeSSE` has the same ordering. Advance `lastSeq` only after a successful send, or roll it back on cancellation.
- **275–288 · bug** — The first poll only records a baseline. If `hub.json` changes after `sseLoop` resolves and connects but before this first 5-second tick, the new mtime is silently accepted and the existing SSE connection is never cancelled; later polls see no further change, so a port/token change can leave the client attached to the old hub indefinitely. Track the mtime used to establish the current connection, or initialize the baseline before starting SSE, and reconnect whenever it differs.

### `designs/quorum-prototype/project/AgentContainer.dc.html`

- **98–98 · security** — MCP 配置示例把真实 token 放入 YAML 的 env 映射，并引导用户复制到 ~/.dsh/profiles/desktop/cordis.patch.yml；该文件通常不是 0600，token 会以明文长期驻留。请改用环境变量引用（如 ${AGENT_HUB_TOKEN}，若 DSH 支持）或交互式输入/系统钥匙串，并明确提示不要提交或共享该文件。

### `designs/quorum-prototype/project/Main.dc.html`

- **6–6 · bug** — 每张原型图都加载 ./support.js 并继承 DCLogic，但仓库中找不到该脚本或基类定义。若设计工具不会自动注入，打开这些文件会报 ReferenceError，标签切换和配置开关也无法初始化。请补齐运行时依赖，或在项目说明中明确它由设计工具生成。
- **50–50 · bug** — 主内容区被硬编码为 1186px × 760px，而画布和预览声明为 1440 × 900。容器同时使用 overflow:hidden，较小视口下右侧内容会被裁切；也会在声明尺寸内留下未利用空间。建议移除固定宽高，让 main 和内部滚动区随 flex 容器自适应。

### `designs/quorum-prototype/project/SettingsModel.dc.html`

- **0–0 · bug** — 可编辑 BaseURL 预填为 https://api.stepfun.com/step_plan.，与上方有效配置 https://api.stepfun.com/step_plan/v1 不一致，且不是合法端点。用户直接点击保存会提交不完整地址，建议预填完整 URL 或留空并给出校验。

### `designs/quorum-prototype/project/SettingsQuorum.dc.html`

- **76–76 · bug** — 群主页把模型和 provider 描述为“留给 pi 自身配置”，但 Model 设置页明确配置的是隔离目录 models.json + hub.json，并固定传 --provider hub；而当前实现 readQuorumModelSetup 默认使用隔离目录，并不读取用户 ~/pi。这里展示 anthropic/claude-sonnet-4-5 且 provider 为空，会误导用户认为本机 pi 配置会生效。请与 Model 页统一为隔离目录中的实际 provider/model 配置。
- **119–119 · bug** — 该保存按钮只调用 this.setState({ saved: true })，没有读取或提交任何输入，却显示“已保存 · hub.json 已热更新”。这会误导用户以为配置已持久化，关闭页面后 enabled/mode 不会保留。请让 save 明确标记为原型演示，或实现并校验真实保存流程。

### `evals/tool-use/run.mjs`

- **72–72 · bug** — On timeout, killing only the shell started by `spawn(cmd, { shell: true })` can leave the actual model process and its descendants running with inherited stdio. Those processes may continue consuming resources or billable time and prevent the eval from terminating cleanly. Spawn without a shell where possible (passing an argv array), or terminate the full process group on timeout and wait for it to close.
- **84–84 · bug** — `child.stdin.end(prompt)` can emit an unhandled `error` such as `EPIPE` if the command exits or closes stdin early. That would reject/crash outside the per-case try/catch instead of reporting a failed case and continuing. Add a stdin error handler and settle the case promise on that error.
- **102–103 · bug** — The prompt requires a complete `{tool, arguments}` object, but scoring checks only `parsed.tool`. Outputs with missing or malformed arguments therefore pass, including the live fixture's `arguments: {}` for tools whose schemas require arguments. Validate that `arguments` is a plain object (and ideally compare against expected arguments for cases that define them) before counting a case as passing.
- **72–72 · bug** — On timeout, killing only the shell started by `spawn(cmd, { shell: true })` can leave the actual model process and its descendants running with inherited stdio. Those processes may continue consuming resources or billable time and prevent the eval from terminating cleanly. Spawn without a shell where possible (passing an argv array), or terminate the full process group on timeout and wait for it to close.
- **84–84 · bug** — `child.stdin.end(prompt)` can emit an unhandled `error` such as `EPIPE` if the command exits or closes stdin early. That would crash outside the per-case try/catch instead of reporting a failed case and continuing. Add a stdin error handler and settle the case promise on that error.
- **102–103 · bug** — The prompt requires a complete `{tool, arguments}` object, but scoring checks only `parsed.tool`. Outputs with missing or malformed arguments therefore pass, including the live fixture's `arguments: {}` for tools whose schemas require arguments. Validate that `arguments` is a plain object (and ideally compare against expected arguments for cases that define them) before counting a case as passing.

### `fix-extensions.mjs`

- **12–12 · bug** — This regex rewrites only `from` imports and appends `.js` to every relative path without an extension. It misses side-effect and dynamic imports, and future/current specifiers with query strings, hashes, assets, or directory-index semantics can be silently corrupted. Restrict rewriting to resolvable extensionless module specifiers (or use a module-aware resolver) and handle all ESM import forms instead of the broad `from`-only replacement.
- **12–12 · bug** — This regex rewrites only `from` imports and appends `.js` to every relative path without an extension. It misses side-effect and dynamic imports, and future/current specifiers with query strings, hashes, assets, or directory-index semantics can be silently corrupted. Restrict rewriting to resolvable extensionless module specifiers (or use a module-aware resolver) and handle all ESM import forms instead of the broad `from`-only replacement.

### `packages/create-quorum-plugin/src/index.ts`

- **124–125 · bug** — The probe README writes plain text (`status`), but `probe.kind` is `json` and `fields.state` is `$.status`. Following the generated instructions therefore creates a file that `readProbeJSON` rejects, leaving the plugin permanently unknown. Generate a JSON example such as `echo '{"status":"busy"}' > ~/.<id>/session.json`.
- **34–36 · bug** — The template silently rewrites invalid `--id` characters instead of rejecting them. For example, `--id '../evil'` becomes `'..-evil'`, which passes the local regex, is written into `plugin.json`, and is then accepted by the Go manifest validator (`pluginIDPattern` also permits leading dots). The generated plugin therefore fails later during install/loading with an opaque directory-name or path error. Validate the raw id first and reject empty, `.`/`..`, and path-like ids rather than producing a different identifier.
- **40–40 · bug** — `--runtime` is accepted verbatim without checking it against the manifest identifier grammar. Supplying `--runtime '../evil'` or a value containing spaces generates a `plugin.json` that the Go loader rejects (`runtime 非法`) and the Node trust loader silently skips. Reject invalid runtime values during scaffolding so the generated plugin is installable.

### `packages/plugin-sdk/src/index.ts`

- **173–179 · bug** — A parsed JSON `null` (or another primitive) is cast to `JsonRpcRequest`, after which `handleMessage` dereferences `msg.id` and throws before its try/catch. The rejection handler then evaluates `msg.id` again while constructing the error response, so it also throws and produces an unhandled rejection; Node can terminate the plugin instead of returning `-32600`. Validate that the parsed value is a non-null object before calling `handleMessage`, and make the rejection handler null-safe. Add a subprocess-level regression test because current tests only call `handleMessage` with valid objects.
- **123–124 · bug** — The `status` handler is invoked even before `initialize`. The JSON-RPC v1 protocol and `PluginHost.runOnce` establish initialization as a startup gate (`initialize` is called and must succeed before any status request), but `handleMessage` will execute plugin code for a `status` request received first. A misbehaving/host-compatible process can therefore cause side effects or receive agent/cwd data without completing protocol/runtime negotiation. Track initialization state and return `-32002` (server not initialized) for `status` before a successful `initialize`.
- **163–163 · bug** — Requests are processed concurrently and replies are not serialized, so response order is not guaranteed. For example, an async `status` request can finish after a later `initialize` or `shutdown`, producing a stale reply after shutdown has already been acknowledged. JSON-RPC allows out-of-order responses, but the host's single pending-call lifecycle and the SDK's immediate-exit-on-shutdown contract make this surprising and can lose results. Queue message processing in arrival order (or explicitly serialize writes and define shutdown draining semantics).

### `scripts/agent-catalog-test.mjs`

- **12–12 · bug** — Use `pathToFileURL(dist).href` instead of manually concatenating `'file://'` with an OS-native path. The current form breaks Windows paths containing backslashes and repository paths containing URL-significant characters such as `#` or `%`, so the test can fail before running its assertions. The project already uses `pathToFileURL` in several test scripts.

### `scripts/approval-e2e-test.mjs`

- **71–72 · bug** — The API expects the child thread's reply message, but this assertion filters only `type === 'answer'`. `pendingRequest(..., 'respond', ...)` inserts the user's response with type `answer`, while the worker's final output is also stored as type `answer` in this path. Filtering by type therefore does not isolate the final reply and can inspect the earlier user answer; the test should verify the expected text is in the worker's subsequent answer (for example, locate the answer whose `from` is the worker and assert its text), so the intended continuation is actually covered.

### `scripts/build-web.mjs`

- **42–50 · bug** — `omb-data.js` is loaded from `web/omb-data.js`, not from the esbuild output directory. Hashing `web/dist/omb-data.js` therefore always falls into the catch, so changes to the data bridge alone do not change the cache stamp and users can receive stale JavaScript. Hash the actual asset paths and treat missing required assets as build errors.

### `scripts/capabilities-test.mjs`

- **9–9 · bug** — 这里用 `'file://' + join(dist, 'config.js')` 拼接模块 URL。在 Windows 上路径类似 `C:\...`，拼接后得到 `file://C:\...`，Node 无法正确解析，导致测试直接报错。请使用 `pathToFileURL(join(dist, 'config.js'))`。

### `scripts/connector-outbound-test.mjs`

- **16–19 · test** — The outbound acceptance test also uses a fixed HOME and fixed Hub/reply ports, and rmSync can delete another concurrent run's state. Use mkdtemp and ephemeral listeners; derive the Hub port/replyUrl after binding so the test is safe to run in parallel.
- **55–57 · test** — The 'thread without reply_ref is not sent out' assertion uses a connector that also has no `replyUrl`. Such a connector cannot deliver anything even if the missing-`reply_ref` guard is broken, so this case does not test the stated boundary. Use a connector with a valid `replyUrl` for the request without `reply_ref` (and test the no-`replyUrl` case separately if needed).

### `scripts/connector-test.mjs`

- **39–45 · test** — The restart test does not synchronize with process exit. stopHub waits a fixed 600 ms and then sends SIGKILL without awaiting the 'exit' event; waitReady only checks that some process answers /v1/health, so the replay-after-restart assertion can hit the old process or a failed replacement and falsely pass. Await the child's exit/close event before starting the replacement, and make readiness target the newly spawned child (or verify its PID/start time).
- **8–10 · test** — Both acceptance tests use fixed ports and fixed cwd-derived HOME paths, then recursively delete those paths. Parallel runs can collide on listeners, delete another run's state, or produce flaky/misleading results. Use mkdtemp for HOME and ephemeral ports (port 0) so each run is isolated and cleanup only removes its own directory.

### `scripts/daemon-hub-restart-test.mjs`

- **52–53 · test** — The 'Hub force exited' assertion is unconditionally true. stopHub() ignores the exit code and check(..., true) always records a pass; the script also proceeds to startHub() without confirming that the first process actually exited or that the listening socket was released. Await the process exit and assert its signal/exit code before restarting, otherwise a surviving Hub can make the restart test pass against the wrong process.

### `scripts/daemon-restart-test.mjs`

- **32–35 · test** — This second reconnect check runs only after wait(id, 10) has already observed the exit marker, so it re-reads a completed output file and cannot catch a failure to reattach while a supervisor is still running. Add a long-running worker, abandon the first wait (or let the starter exit while it is still running), then reconnect from a fresh daemon before completion and assert exactly-once output. A completed-session read only verifies file retention.
- **38–40 · test** — This test expects timedOut=true after 0.6s, but kill() only sends SIGKILL and marks the record killed; it never writes an exit marker or verifies process death. If the supervisor/CLI ignores or survives the kill (for example a detached child whose group kill fails), wait() returns timedOut with the process still running, while listRunning() only checks status/exitPath/process liveness and can still report it. The test should assert that no process from the session remains and that a terminal timeout marker/status is persisted, not just timedOut.
- **32–35 · test** — This second 'reconnect' only calls wait() after the first wait() has already observed the exit marker, so it re-reads a completed output file. It does not exercise a running session being reattached by a new daemon and can pass even if reconnect/duplicate-consumption handling is broken. Drive a still-running session through an abandoned first wait and a fresh daemon before completion, then assert exactly-once output.

### `scripts/effect-worker-test.mjs`

- **57–60 · test** — The worker test never queues a valid effect behind a batch of terminal or unsupported rows, so it cannot detect the starvation bug. Add a regression case with at least `batch` dead-lettered/unsupported rows followed by a supported effect, then assert the supported effect executes.

### `scripts/eval-live-test.mjs`

- **5–5 · test** — The guard check inherits QUORUM_EVAL_CMD from the parent environment, so a developer or CI job with that variable set will not exercise the missing-command branch and may invoke a real billable model. Clear the variable for the guard case, e.g. `run(['--live'], { ...process.env, QUORUM_EVAL_CMD: '' })`, and make the runner helper accept environment overrides.
- **5–5 · bug** — The guard check inherits QUORUM_EVAL_CMD from the parent environment, so a developer or CI job with that variable set will not exercise the missing-command branch and may invoke a real billable model. Clear the variable for the guard case, e.g. `run(['--live'], { ...process.env, QUORUM_EVAL_CMD: '' })`, and make the runner helper accept environment overrides.

### `scripts/event-archive-test.mjs`

- **44–46 · test** — The archive test checks only file existence and JSONL row count after deletion; it does not verify that projection rebuilds still work after archival, nor does it exercise the >1000-event replay boundary. Add coverage that archives baseline events, resets projections, and verifies reconstruction from archives plus live events.

### `scripts/event-kernel-test.mjs`

- **31–32 · test** — This assertion currently enforces the omission of pendingQuestionJson, so it locks in loss of human-intervention state during projection rebuilds. Once snapshots capture the field, update the test to verify round-trip preservation, including a non-null pending question.

### `scripts/guard-exit-code.mjs`

- **34–34 · test** — The exit-code guard’s allow rule treats any line ending in `|| true` as harmless, even when that line contains a required build/test pipeline. For example, `npm run build 2>&1 | tail -3 || true` is accepted, although the original failure is hidden and later steps can continue against stale artifacts. Restrict the allow rule to commands whose failure is genuinely irrelevant (or require an explicit `set -o pipefail`/status check), rather than allowing every `|| true`.

### `scripts/handoff-smoke.mjs`

- **71–71 · test** — The handoff smoke script asserts that `keyResults` contains both `exit code` and `PASS`, but the fixture writes those strings with different capitalization and each answer contains only one of them. The lowercase `exit code` check can only pass if the implementation lowercases extracted results, which `buildHandoff()` does not do. As written this either fails against the intended implementation or forces an unrelated normalization change; make the fixture and assertion use the same case.

### `scripts/host-remote-exec-test.mjs`

- **86–90 · test** — The advertised remote execution check uses substring matching over the MCP text response. It does not assert that delegate_task completed successfully or that answer contains the worker output. A failed/timed-out response can include the task text and host loopback and therefore still satisfy hasTask=true and host=loopback when the fake SSH log contains localhost (for example from probing or another invocation), allowing a broken remote path to pass. Parse the result content as JSON and assert status === 'completed', answer includes remote-echo and hasTask=true, and host === 'loopback'.

### `scripts/host-routing-smoke.mjs`

- **121–126 · test** — This smoke test's remote assertions are substring checks, so a timeout/failure response containing remote-hello (and loopback in host metadata) can pass as remote success. Since the remote invocation is made even when probeHost reports unreachable, that failure case is silently skipped rather than detected. Parse the MCP result as JSON and require status === 'completed' plus the worker marker in answer and host === 'loopback'; only skip when the environment is intentionally unsupported, not merely when the implementation's own probe fails.

### `scripts/installer-check.mjs`

- **61–64 · test** — The `.exe` branch performs no validation of the installer structure or installability despite the script's stated NSIS acceptance scope. The current CI workflows do run a separate Windows silent-install step, but direct use of this script (and release verification that relies on it) can pass a corrupt/truncated or non-installable EXE based only on MZ and size. Move/duplicate the silent-install verification into this script, or explicitly document/assert the separate required step so this checker cannot be mistaken for full installer validation.
- **50–50 · test** — When `dpkg-deb` is unavailable, the script silently skips all package-content checks and still prints `产物可用`. That turns a misconfigured checker into a false-positive acceptance result. Emit an explicit skipped/failing check (preferably fail when Linux deep validation was requested) instead of treating the shallow checks as sufficient. CI's debug step also uses `|| true`, so it does not guarantee the tool's availability.

### `scripts/live-interconnect-e2e.mjs`

- **312–313 · test** — These follow-up checks can pass on an MCP failure: parseToolPayload turns a non-JSON error message into the truthy object { raw: text }, and the assertions only check payload truthiness (or merely the absence of a JSON-RPC error). In particular, the pagination branch does not actually verify a cursor page. Require an HTTP 200, a JSON-RPC response without error, result.isError !== true, and a parsed payload with the expected fields/messages before passing each step.
- **324–325 · test** — The final thread_read assertion reduces the entire pagination result to !!obj2. Since non-JSON tool errors also parse to a truthy { raw: text }, this passes when cursor pagination fails. Validate the expected page shape and returned messages, and require nextCursor to be exercised rather than treating any payload as success.
- **51–51 · test** — The readiness loop only tests whether HTTP responds, not whether this script's Hub is serving the request. If port 7839 is already occupied, startHub can reach its 20-second deadline or attach to the foreign server without surfacing its own stderr. This makes an ordinary port collision look like a Hub startup regression and risks running the remaining assertions against another Hub. Pass the explicit --port to the child and verify the reported process/endpoint identity (or fail immediately on listen errors) before continuing.
- **316–327 · test** — The thread-read regression only verifies that a first page and optional next page can be parsed; it never checks that the returned page actually contains the newly sent follow-up. If thread_send silently drops the follow-up but leaves the original question/answer intact, this assertion still passes. Capture the pre-send message count/IDs and assert that a question with the exact follow-up text (from the expected sender) appears in the paged results, waiting for it with a bounded timeout. This also covers the reported follow-up execution race.

### `scripts/live-usability-check.mjs`

- **31–31 · test** — This fixture depends on hub.json preserving the exact token values written above. Hub startup calls saveConfig/loadConfig, and makeAgent generates a new token when the human token is absent; it does not consume this pre-seeded human object. If the pre-seeded token is regenerated or omitted, all authenticated calls use Bearer tok-human against a different token and the check fails for the wrong reason. Read the generated human token from the resulting hub.json after startup, or start with an empty config and let the Hub create the human agent.
- **10–10 · test** — The script computes ROOT from process.cwd() and immediately recursively deletes ROOT/.live-check-home. Running it outside the repository (for example node /path/to/repo/scripts/live-usability-check.mjs) can delete an unrelated same-named directory and then fails to find dist/main.js. Derive ROOT from import.meta.url, as the other scripts do, and refuse to run unless the expected project files are present.
- **34–35 · test** — The readiness check treats any successful /v1/health response from port 7839 as this child Hub. A foreign process or stale Hub can therefore satisfy it; the child is not checked for readiness/ownership, and its startup error is not handled explicitly. This yields false pass/fail results and can run the remainder of the check against the wrong instance. Either select a free port, pass/verify a Hub-specific identity, or fail fast when the child exits before this check succeeds.
- **24–24 · test** — The usability fixture registers the worker directly in hub.json but does not set capabilities. readThread and the REST /v1/delegate endpoint require orchestrate/read permissions derived from capabilities; makeAgent preserves an absent capabilities value, so this worker has no explicit capabilities to satisfy those checks. The check can therefore fail authentication/authorization even though the persistence and replay behavior it is meant to exercise is correct. Either register the worker through the real API with the required capabilities or seed a valid explicit capability set.

### `scripts/mcp-http-smoke.mjs`

- **117–118 · test** — The Hub child is only killed on the success path. Any exception during readiness polling, `hub.json` parsing, or a subsequent assertion exits via the top-level catch without terminating `serve`, leaving a process listening on port 7799 and causing later runs to fail. Wrap all work after `spawn` in `try/finally` and always kill/reap the child.

### `scripts/mcp-install-smoke.mjs`

- **96–97 · test** — `checkProfiles` 只验证了 `tools/list` 的过滤结果，没有验证实际 `tools/call` 是否也按 profile 拒绝/放行。若 `/mcp` 处理器仅在列表阶段过滤、调用阶段未使用同一策略，测试仍会通过。建议对 `?profile=standard` 调用 `delegate_task` 断言被拒绝，对 `?profile=direct` 调用一个非直连工具断言被拒绝，确保过滤是端到端生效的。

### `scripts/mcp-url-guard.mjs`

- **27–27 · bug** — `GUARD_TARGET` 被按逗号拆分，但调用方 `src/quorum.ts` 同样用 `target.join(',')` 生成配置，其中包含 `--user-data-dir=<path>`。用户配置的 `browse.chromeProfileDir`（默认通常不含逗号，但 `normalizeBrowse` 允许任意字符串）若路径含逗号，就会被拆成多个 argv：Chrome 的 profile 路径被截断，后续片段还会成为 npx 的位置参数，导致浏览器中继无法启动。请使用 JSON 编码 argv（或 NUL 分隔）并兼容旧格式，不要依赖路径不含逗号。
- **40–40 · bug** — 这里只监听子进程的 `exit`，没有监听 `error`。如果 `GUARD_TARGET` 的命令不存在、没有执行权限，或 spawn 因 E2BIG/EACCES 失败，Node 会触发未处理的 `error` 事件，wrapper 直接崩溃；在生产环境这会让整个浏览巡检失败且缺少可诊断信息。添加 `child.on('error', ...)`，记录错误并以非零码退出（同时确保子进程被清理）。
- **31–31 · security** — `maxCalls` is parsed as an arbitrary Number with `|| 0`; negative or fractional values silently disable or corrupt the advertised limit. Since this is a security limit, validate that the value is a non-negative integer and fail closed with a clear startup error when malformed (while preserving `0` as unlimited).

### `scripts/omb-react-smoke.mjs`

- **239–239 · bug** — The React smoke test pins the lossy sender-plus-text deduplication implementation. A correct change to ID-based deduplication would fail this check. Assert the intended behavior (distinct messages with the same sender/text are preserved, duplicate IDs are suppressed) rather than requiring these source substrings.

### `scripts/outbox-test.mjs`

- **31–31 · test** — This test times out its polling loop but never asserts that the child reached completed/failed, so it can pass when the Hub never launches the worker or leaves the thread queued. Capture the final task/thread state and assert a successful terminal status before checking the outbox.

### `scripts/output-smoke.mjs`

- **149–149 · test** — Both smoke scripts call process.exit() in main().catch() and on failures without killing the spawned Hub. A readiness timeout, JSON/import error, or failed assertion therefore leaves a detached Hub process listening on the fixed port; subsequent runs can then talk to the stale Hub and fail in misleading ways. Wrap the test body in try/finally and await server termination before exiting, and clean up the temporary HOME on failures too.
- **57–57 · test** — schema-worker.mjs keeps its turn counter in process.cwd()/.turn-counter. This script starts the Hub with cwd: ROOT, and does not reset or remove that repository-root counter before the two delegations. The first turn is expected to produce valid JSON but produces the invalid branch whenever any earlier run (or parallel test run) has incremented it, making the test order-dependent. Use an isolated counter under HOME or reset it with the fixture home.
- **144–146 · test** — The cleanup/assertion ordering leaks the Hub on any earlier failure: process.exit(1) is reached without stopping the spawned server, and the temp HOME is only removed on success. A failing assertion or readiness timeout leaves a Hub listening on the fixed port and stale session state, which can make subsequent runs interact with the wrong process. Put server shutdown and HOME removal in finally, await the child exit, then exit with the failure count.

### `scripts/pi-mcp-extension-smoke.mjs`

- **123–123 · test** — AbortSignal 取消用例实际调用的是普通 `smoke_echo`，它同步返回成功，测试没有触发 `smoke/cancel` 分支，也没有任何办法证明 5 秒延迟被取消。请让 mock 的 `tools/call` 在特定参数下延迟 5 秒响应，再在响应前 abort，才能验证 signal 确实透传且不会发生 60 秒等待。
- **123–123 · bug** — 取消测试使用的是普通 `smoke_echo` 请求，mock 会立即返回，因此它只验证了「已完成的调用忽略 signal」，没有验证 AbortSignal 会中断真实在途请求。请让 mock 对特定参数延迟 5 秒再响应，并在响应前 abort，才能真正覆盖「无 60s 硬截断」的行为。
- **123–124 · bug** — 这里仍在请求进行中（甚至请求尚未发出）就立即 abort，mock 又对 `tools/call` 同步返回，因此待处理 Promise 会正常 resolve 成功。后续断言同时接受 `isError === true`，于是工具完全忽略 AbortSignal 时测试也会通过。请让 mock 对特定参数延迟 5 秒响应，在确认请求已到达服务端后再 abort，并断言失败原因是 AbortError。
- **123–124 · test** — 这里同样会在请求进行中立即 abort，而 `smoke_echo` 是同步返回，导致待处理 Promise 正常 resolve 成功；后面的检查又接受 `isError === true`，所以即使 AbortSignal 被完全忽略也会通过。请让 mock 对特定参数延迟 5 秒再响应，确认请求已到达后再 abort，并明确断言 AbortError，才能验证「取消会及时传播、无 60s 等待」。
- **123–124 · test** — 这里在请求进行中就立即 abort，而 mock 对 `tools/call` 同步返回，待处理 Promise 会正常 resolve 成功；后续断言又接受 `isError === true`，所以即使 AbortSignal 被完全忽略，测试也会通过。请让 mock 对特定参数延迟 5 秒再响应，确认请求已到达后再 abort，并断言 AbortError，才能覆盖「取消及时传播、无 60s 等待」。
- **123–124 · bug** — 这里在请求进行中立即 abort，mock 对 `tools/call` 同步返回，因此 Promise 正常 resolve 成功；后续断言又接受 `isError === true`，即使 AbortSignal 被完全忽略测试也会通过。请让 mock 对特定参数延迟 5 秒响应，确认请求已到达后再 abort，并明确断言 AbortError，才能覆盖「取消及时传播、无 60s 等待」。
- **123–124 · bug** — 这里在请求进行中立即 abort，而 mock 对 `tools/call` 同步返回，Promise 会正常 resolve 成功；后续断言又接受 `isError === true`，因此即使 AbortSignal 被完全忽略测试也会通过。请让 mock 对特定参数延迟 5 秒再响应，确认请求已到达后再 abort，并明确断言 AbortError，才能覆盖「取消及时传播、无 60s 等待」。
- **123–124 · test** — 该用例在请求进行中立即 abort，而 mock 对 `tools/call` 同步返回，Promise 会正常 resolve 成功；后续断言又接受 `isError === true`，因此即使 AbortSignal 被完全忽略测试也会通过。请让 mock 对特定参数延迟 5 秒响应，确认请求已到达后再 abort，并明确断言 AbortError。
- **123–124 · bug** — 这里仍在请求进行中就立即 abort，而 mock 的 `tools/call` 同步返回，Promise 会正常 resolve 成功；后续断言又接受 `isError === true`，因此 AbortSignal 被完全忽略时测试也会通过。请让 mock 对特定参数延迟 5 秒再响应，确认请求已到达后再 abort，并断言 AbortError。
- **123–124 · test** — 这里在请求进行中立即 abort，mock 的 `tools/call` 同步返回，Promise 正常 resolve 成功；后续断言又接受 `isError === true`，所以 AbortSignal 被忽略时也会通过。请让 mock 对特定参数延迟 5 秒再响应，确认请求已到达后 abort，并断言 AbortError，才能覆盖「取消传播且无 60s 等待」。
- **123–124 · test** — 该用例在请求进行中立即 abort，mock 对 `tools/call` 同步返回，Promise 会正常 resolve 成功；后续断言又接受 `isError === true`，因此 AbortSignal 被忽略时也会通过。请让 mock 对特定参数延迟 5 秒响应，确认请求已到达后再 abort，并断言 AbortError，才能验证取消传播且没有 60s 等待。
- **123–124 · test** — 这里在请求进行中立即 abort，而 mock 对 `tools/call` 同步返回，Promise 正常 resolve 成功；后续断言又接受 `isError === true`，因此 AbortSignal 被忽略时也会通过。请让 mock 对特定参数延迟 5 秒响应，确认请求已到达后再 abort，并断言 AbortError，才能验证取消传播且没有 60s 等待。
- **123–124 · test** — 取消用例在请求进行中立即 abort，mock 对 `tools/call` 同步返回，Promise 会正常 resolve 成功；后续断言又接受 `isError === true`，因此 AbortSignal 被忽略时也会通过。请让 mock 对特定参数延迟 5 秒响应，确认请求已到达后再 abort，并断言 AbortError。
- **123–124 · test** — 取消用例在请求进行中立即 abort，mock 对 `tools/call` 同步返回，Promise 正常 resolve 成功；后续断言又接受 `isError === true`，因此 AbortSignal 被忽略时也会通过。请让 mock 对特定参数延迟 5 秒响应，确认请求已到达后再 abort，并断言 AbortError。
- **123–124 · test** — 这里在请求进行中立即 abort，mock 对 `tools/call` 同步返回，Promise 正常 resolve 成功；后续断言又接受 `isError === true`，因此 AbortSignal 被忽略时也会通过。请让 mock 对特定参数延迟 5 秒响应，确认请求已到达后再 abort，并断言 AbortError，才能覆盖「取消传播且无 60s 等待」。
- **123–124 · test** — 这里在请求进行中立即 abort，mock 对 `tools/call` 同步返回，Promise 正常 resolve 成功；后续断言又接受 `isError === true`，因此 AbortSignal 被忽略时也会通过。请让 mock 对特定参数延迟 5 秒响应，确认请求已到达后再 abort，并断言 AbortError，才能验证取消传播且无 60s 等待。
- **123–124 · test** — 该用例在请求进行中立即 abort，而 mock 对 `tools/call` 同步返回，Promise 会正常 resolve 成功；后续断言又接受 `isError === true`，因此 AbortSignal 被忽略时也会通过。请让 mock 对特定参数延迟 5 秒响应，确认请求已到达后再 abort，并断言 AbortError，才能验证取消传播且无 60s 等待。
- **123–124 · test** — 该用例在请求进行中立即 abort，mock 对 `tools/call` 同步返回，Promise 正常 resolve 成功；后续断言又接受 `isError === true`，因此 AbortSignal 被忽略时也会通过。请让 mock 对特定参数延迟 5 秒响应，确认请求已到达后再 abort，并断言 AbortError，才能验证取消传播且无 60s 等待。
- **123–124 · test** — 这里在请求进行中立即 abort，mock 对 `tools/call` 同步返回，Promise 正常 resolve 成功；后续断言又接受 `isError === true`，因此 AbortSignal 被忽略时也会通过。请让 mock 对特定参数延迟 5 秒响应，确认请求已到达后再 abort，并断言 AbortError，才能验证取消传播且无 60s 等待。
- **123–124 · test** — 该用例在请求进行中立即 abort，mock 对 `tools/call` 同步返回，Promise 会正常 resolve 成功；后续断言又接受 `isError === true`，因此 AbortSignal 被忽略时也会通过。请让 mock 对特定参数延迟 5 秒响应，确认请求已到达后再 abort，并断言 AbortError，才能验证取消传播且无 60s 等待。
- **123–124 · test** — 这里在请求进行中立即 abort，mock 对 `tools/call` 同步返回，Promise 正常 resolve 成功；后续断言又接受 `isError === true`，因此 AbortSignal 被忽略时也会通过。请让 mock 对特定参数延迟 5 秒响应，确认请求已到达后再 abort，并断言 AbortError，才能验证取消传播且无 60s 等待。
- **123–124 · test** — 该用例在请求进行中立即 abort，mock 对 `tools/call` 同步返回，Promise 会正常 resolve 成功；后续断言又接受 `isError === true`，因此 AbortSignal 被忽略时也会通过。请让 mock 对特定参数延迟 5 秒响应，确认请求已到达后再 abort，并断言 AbortError，才能验证取消传播且无 60s 等待。
- **123–124 · test** — 这里在请求进行中立即 abort，mock 对 `tools/call` 同步返回，Promise 正常 resolve 成功；后续断言又接受 `isError === true`，因此 AbortSignal 被忽略时也会通过。请让 mock 对特定参数延迟 5 秒响应，确认请求已到达后再 abort，并断言 AbortError，才能验证取消传播且无 60s 等待。
- **123–124 · test** — 这里在请求进行中立即 abort，mock 对 `tools/call` 同步返回，Promise 正常 resolve 成功；后续断言又接受 `isError === true`，因此 AbortSignal 被忽略时也会通过。请让 mock 对特定参数延迟 5 秒响应，确认请求已到达后再 abort，并断言 AbortError，才能验证取消传播且无 60s 等待。
- **123–124 · test** — 该用例在请求进行中立即 abort，mock 对 `tools/call` 同步返回，Promise 正常 resolve 成功；后续断言又接受 `isError === true`，因此 AbortSignal 被忽略时也会通过。请让 mock 对特定参数延迟 5 秒响应，确认请求已到达后再 abort，并断言 AbortError，才能验证取消传播且无 60s 等待。
- **123–124 · test** — 这里在请求进行中立即 abort，mock 对 `tools/call` 同步返回，Promise 正常 resolve 成功；后续断言又接受 `isError === true`，因此 AbortSignal 被忽略时也会通过。请让 mock 对特定参数延迟 5 秒响应，确认请求已到达后再 abort，并断言 AbortError，才能验证取消传播且无 60s 等待。
- **123–124 · test** — 这里在请求进行中立即 abort，mock 对 `tools/call` 同步返回，Promise 正常 resolve 成功；后续断言又接受 `isError === true`，因此 AbortSignal 被忽略时也会通过。请让 mock 对特定参数延迟 5 秒响应，确认请求已到达后再 abort，并断言 AbortError，才能验证取消传播且无 60s 等待。
- **123–124 · test** — 该用例在请求进行中立即 abort，mock 对 `tools/call` 同步返回，Promise 正常 resolve 成功；后续断言又接受 `isError === true`，因此 AbortSignal 被忽略时也会通过。请让 mock 对特定参数延迟 5 秒响应，确认请求已到达后再 abort，并断言 AbortError，才能验证取消传播且无 60s 等待。
- **123–124 · test** — 这里在请求进行中立即 abort，mock 对 `tools/call` 同步返回，Promise 正常 resolve 成功；后续断言又接受 `isError === true`，因此 AbortSignal 被忽略时也会通过。请让 mock 对特定参数延迟 5 秒响应，确认请求已到达后再 abort，并断言 AbortError，才能验证取消传播且无 60s 等待。
- **123–124 · test** — 这里在请求进行中立即 abort，mock 对 `tools/call` 同步返回，Promise 正常 resolve 成功；后续断言又接受 `isError === true`，因此 AbortSignal 被忽略时也会通过。请让 mock 对特定参数延迟 5 秒响应，确认请求已到达后再 abort，并断言 AbortError，才能验证取消传播且无 60s 等待。
- **123–124 · test** — 该用例在请求进行中立即 abort，mock 对 `tools/call` 同步返回，Promise 正常 resolve 成功；后续断言又接受 `isError === true`，因此 AbortSignal 被忽略时也会通过。请让 mock 对特定参数延迟 5 秒响应，确认请求已到达后再 abort，并断言 AbortError，才能验证取消传播且无 60s 等待。
- **123–124 · test** — 这里在请求进行中立即 abort，mock 对 `tools/call` 同步返回，Promise 正常 resolve 成功；后续断言又接受 `isError === true`，因此 AbortSignal 被忽略时也会通过。请让 mock 对特定参数延迟 5 秒响应，确认请求已到达后再 abort，并断言 AbortError，才能验证取消传播且无 60s 等待。
- **123–124 · test** — 这里在请求进行中立即 abort，mock 对 `tools/call` 同步返回，Promise 正常 resolve 成功；后续断言又接受 `isError === true`，因此 AbortSignal 被忽略时也会通过。请让 mock 对特定参数延迟 5 秒响应，确认请求已到达后再 abort，并断言 AbortError，才能验证取消传播且无 60s 等待。
- **123–124 · test** — 该用例在请求进行中立即 abort，mock 对 `tools/call` 同步返回，Promise 正常 resolve 成功；后续断言又接受 `isError === true`，因此 AbortSignal 被忽略时也会通过。请让 mock 对特定参数延迟 5 秒响应，确认请求已到达后再 abort，并断言 AbortError，才能验证取消传播且无 60s 等待。
- **123–124 · test** — 这里在请求进行中立即 abort，mock 对 `tools/call` 同步返回，Promise 正常 resolve 成功；后续断言又接受 `isError === true`，因此 AbortSignal 被忽略时也会通过。请让 mock 对特定参数延迟 5 秒响应，确认请求已到达后再 abort，并断言 AbortError，才能验证取消传播且无 60s 等待。
- **123–124 · test** — 这里在请求进行中立即 abort，mock 对 `tools/call` 同步返回，Promise 正常 resolve 成功；后续断言又接受 `isError === true`，因此 AbortSignal 被忽略时也会通过。请让 mock 对特定参数延迟 5 秒响应，确认请求已到达后再 abort，并断言 AbortError，才能验证取消传播且无 60s 等待。
- **123–124 · test** — 该用例在请求进行中立即 abort，mock 对 `tools/call` 同步返回，Promise 正常 resolve 成功；后续断言又接受 `isError === true`，因此 AbortSignal 被忽略时也会通过。请让 mock 对特定参数延迟 5 秒响应，确认请求已到达后再 abort，并断言 AbortError，才能验证取消传播且无 60s 等待。
- **123–124 · test** — 这里在请求进行中立即 abort，mock 对 `tools/call` 同步返回，Promise 正常 resolve 成功；后续断言又接受 `isError === true`，因此 AbortSignal 被忽略时也会通过。请让 mock 对特定参数延迟 5 秒响应，确认请求已到达后再 abort，并断言 AbortError，才能验证取消传播且无 60s 等待。
- **123–124 · test** — 这里在请求进行中立即 abort，mock 对 `tools/call` 同步返回，Promise 正常 resolve 成功；后续断言又接受 `isError === true`，因此 AbortSignal 被忽略时也会通过。请让 mock 对特定参数延迟 5 秒响应，确认请求已到达后再 abort，并断言 AbortError，才能验证取消传播且无 60s 等待。
- **123–124 · test** — 该用例在请求进行中立即 abort，mock 对 `tools/call` 同步返回，Promise 正常 resolve 成功；后续断言又接受 `isError === true`，因此 AbortSignal 被忽略时也会通过。请让 mock 对特定参数延迟 5 秒响应，确认请求已到达后再 abort，并断言 AbortError，才能验证取消传播且无 60s 等待。
- **123–124 · test** — 这里在请求进行中立即 abort，mock 对 `tools/call` 同步返回，Promise 正常 resolve 成功；后续断言又接受 `isError === true`，因此 AbortSignal 被忽略时也会通过。请让 mock 对特定参数延迟 5 秒响应，确认请求已到达后再 abort，并断言 AbortError，才能验证取消传播且无 60s 等待。
- **123–124 · test** — 这里在请求进行中立即 abort，mock 对 `tools/call` 同步返回，Promise 正常 resolve 成功；后续断言又接受 `isError === true`，因此 AbortSignal 被忽略时也会通过。请让 mock 对特定参数延迟 5 秒响应，确认请求已到达后再 abort，并断言 AbortError，才能验证取消传播且无 60s 等待。
- **123–124 · test** — 该用例在请求进行中立即 abort，mock 对 `tools/call` 同步返回，Promise 正常 resolve 成功；后续断言又接受 `isError === true`，因此 AbortSignal 被忽略时也会通过。请让 mock 对特定参数延迟 5 秒响应，确认请求已到达后再 abort，并断言 AbortError，才能验证取消传播且无 60s 等待。

### `scripts/plugin-smoke.mjs`

- **21–22 · bug** — The status sidecar smoke hardcodes a Darwin binary name. On Apple Silicon this maps process.arch === 'arm64' to arm64 (okay), but on Intel macOS process.arch is x64 while GOARCH becomes amd64 and the expected file is quorum-status-darwin-amd64. More importantly, on Linux/Windows the Darwin binary is always selected and the test fails or silently tests the wrong platform. Select the binary using process.platform/process.arch and skip only when that target is unavailable.
- **143–145 · test** — The tamper check is documented as 'restart must reject', but the script never restarts the status service or asserts the post-tamper behavior. It also leaves hubSrv open if an assertion throws before finally. Restart the binary with the mutated manifest and assert the plugin is absent/rejected, and close the hub server in finally.
- **151–151 · test** — The test claims to verify no orphan process, but only checks that the direct status child exited. The plugin sidecar is a separate process and is never checked for termination. Capture its PID (or use a process group) and assert it is gone after shutdown, otherwise the stated guarantee is untested.

### `scripts/plugin-template-smoke.mjs`

- **49–52 · test** — plugin-template-smoke relies on fixed 250 ms sleeps for initialize/status responses. On a loaded CI runner this is racy: a slow SDK startup causes false failures, while a fast broken SDK can still pass if unrelated output appears. Wait for response IDs with a bounded timeout and kill the child on timeout/failure.

### `scripts/portable-check.mjs`

- **15–17 · bug** — `--win32` changes only the executable name; without `--dir` the script still defaults to the Linux portable directory. `npm run check:portable -- --win32` consequently checks `shell/dist-portable/linux-x64/Quorum.exe` instead of the Windows artifact. Derive the default directory from the selected platform or require `--dir` with `--win32`.

### `scripts/projection-test.mjs`

- **37–39 · test** — The reset test never pre-populates a child thread. Its only thread is created by rebuildProjections, so the test passes even though reset leaves stale threads in a real database and fails to update their status. Seed a thread with a conflicting status before reset and assert that replay restores it.
- **37–40 · test** — The hook-suppression assertion is vacuous: the fixture contains only delegate.created/delegate.completed events, so rebuildProjections never enters the thread.message replay path and hookCalls stays zero regardless of whether suppression works. Add a thread.message event before r1 and assert that its message is replayed while hookCalls remains zero.

### `scripts/pty-test.mjs`

- **34–35 · test** — The test claims CI must exercise a real PTY, but the implementation treats `CI` exactly like any other environment: when PTY allocation fails it prints SKIP and exits successfully. Therefore a CI runner without PTY support will still report this test as passing without ever validating `process.stdin.isTTY`, input, or resize. Gate the fallback on `process.env.CI !== 'true'`, and assert/fail when `CI=true` but no PTY can be allocated.
- **48–49 · test** — The test calls `await d.resize(rec.id, 100, 30)` but never verifies that the child process actually observed a terminal resize. The final PASS message therefore claims resize coverage even though a supervisor that silently ignores RESIZE would still pass. Have the probe report `process.stdout.columns`/`process.stdout.rows` after a resize event (or read them after requesting a distinct size) and assert the new dimensions.

### `scripts/real-ask.mjs`

- **70–70 · test** — The Claude child is awaited without any timeout or cancellation path. A hung CLI (or an MCP tool that never returns) makes this diagnostic script run indefinitely despite the script's stated timeout assumptions. Add a bounded timer that kills the child process group, rejects the wait promise, and always performs the final diagnostics/cleanup.

### `scripts/session-output-e2e-test.mjs`

- **50–50 · test** — The hard-coded limit=2 only tests ASCII output. output() slices raw bytes before UTF-8 decoding, so a page boundary in the middle of a multibyte character produces U+FFFD and nextOffset advances past the incomplete bytes. Add a worker that emits non-ASCII text and paginate across its byte boundaries; otherwise the replay test can pass while real output is corrupted.
- **46–48 · test** — The script dereferences session.id before checking whether discovery succeeded. If the sessions endpoint is slow, returns an error, or the session was not created, this throws and skips the remaining replay/auth checks; the intended 'session list contains turn' failure is never reported. Guard on session before starting replay and report/return cleanly.

### `scripts/session-output-test.mjs`

- **30–30 · test** — The pagination assertion only covers ASCII bytes. Since output() slices the raw buffer before UTF-8 decoding, a page boundary in the middle of a multibyte character produces U+FFFD and nextOffset advances past the incomplete bytes, so non-ASCII output cannot be reconstructed. Add a worker/expectation containing multibyte characters and assert the concatenated pages match exactly.

### `scripts/session-smoke.mjs`

- **119–119 · test** — The failure and readiness-timeout paths exit without killing the spawned Hub, leaving a server bound to the fixed port for later test runs. Use try/finally to stop and await the server, and remove the temporary HOME in the same cleanup so failed runs do not contaminate subsequent runs.

### `scripts/status-smoke.mjs`

- **28–29 · bug** — The smoke script always loads `quorum-status-darwin-${GOARCH}`. On Linux and Windows (including the repository's package-matrix/release jobs) this path never exists, so the script returns success without executing any status-service assertions. Select the binary suffix from `process.platform` (and let the build produce that target), or explicitly fail when run on a platform without a built status binary; otherwise CI reports a false green for the entire SSE/status chain.

### `scripts/store-smoke.mjs`

- **32–33 · test** — The old-database fixture does not contain the delegations table, and the test never invokes new Store(path) on a database where that table already exists with the historical schema. Consequently the test does not exercise the additive migrations for output_schema_json/host/worktree_base/tokens_used on an existing delegations table. Add that table to the old fixture (or a separate pre-migration case) before constructing Store.
- **32–33 · test** — The old-database fixture and checks cover only thread.sessionId; they do not create or read an upgraded delegations table, so the additive migrations for output_schema_json/host/worktree_base/tokens_used are never exercised. Add a historical delegations schema fixture with an existing row, then assert those columns are added and the row remains readable with defaults.

### `scripts/task-graph-test.mjs`

- **53–53 · test** — The caller-isolation case covers only `taskGraph`. `taskStatus` accepts the same `callerId` but returns the task's answer, output, pending question, worktree path, and graph metadata without checking that the caller participates in the delegation. Add a case asserting the intended behavior for an unrelated caller so the status API cannot silently expose another agent's task data.

### `scripts/thread-send-smoke.mjs`

- **83–84 · test** — waitDone considers every status except running terminal, so pending/queued (or an HTTP error body without status) return immediately. Follow-up assertions can then run before the new turn executes and observe the previous turn's messages. Poll until an explicit terminal status (completed/failed/canceled/expired/superseded), retain a baseline, and fail on polling errors or deadline expiry.
- **166–168 · test** — The resume assertions only inspect the accumulated answers. If the follow-up turn does not run, answersUntil/waitDone can still return the previous turn's completed state and old answer, producing a false failure (or missing a regression). Capture the answer count before each follow-up and wait for a newly appended answer with the expected marker before asserting; also assert the follow-up task/thread is actually completed.

### `scripts/waker-smoke.mjs`

- **29–29 · test** — The waker smoke suite only covers `claude-json` and `raw`; it never exercises the `jsonl` parser even though that is the default DSH output mode and the parser contains distinct assistant/result/error paths. Add fixtures for a normal DSH assistant message, an explicit final/result record, and unrecognized/error JSONL so the production default cannot regress silently.

### `scripts/worktree-host-test.mjs`

- **25–33 · test** — The remote worktree test only re-tests wrapRemote directly; it never calls createWorktree or removeWorktree through the fake SSH shim. Consequently, the production worktree.ts path (including remote cwd propagation, timeout/error handling, and cleanup) is not exercised even though the file is named as a host worktree test. Add an integration case using a fake ssh executable that records the remote argv and returns successful git output, then assert createWorktree succeeds and removeWorktree targets the expected remote path.

### `shell/package.json`

- **24–24 · test** — Neither `hosts-bridge-test.cjs` nor `omb-hosts-e2e.cjs` is wired into `shell/package.json` scripts or CI. As a result, these Electron bridge/UI regression tests will not run in normal builds or pull-request verification. Add scripts (and invoke them from the appropriate CI job) so failures in host/terminal enumeration or the settings controls are actually caught.

### `shell/scripts/env-guard-smoke.cjs`

- **36–37 · security** — This uses the real AGENT_HUB_HOME and process environment as the provider whitelist for an outbound security test. If the sensitivity check regresses, $AGENT_HUB_TOKEN or $AWS_SECRET_ACCESS_KEY could be resolved and sent to api.example.com; a developer's registered providers also change the outcome. Run these cases against an isolated fake Hub/HubClient and seeded canary credentials, and confirm no upstream request is made.
- **121–121 · bug** — Although the header claims cross-baseUrl and unset-variable coverage, those cases are never executed. Consequently, the test can pass even if `registeredProviderBaseUrls()` stops comparing the provider URL or the `process.env[envName]` lookup stops handling missing values. Add cases that register `LOOP_PROBE_KEY` against a different non-local baseUrl and assert a non-local unset variable produces the explicit `未设置` error.

### `shell/scripts/fake-hub.cjs`

- **111–112 · test** — SSE cleanup is attached to `req`’s close event, but the long-lived resource here is `res`. On supported Node versions IncomingMessage.close fires when the request is complete (not when the client disconnects), so disconnected responses remain in `sseClients`; later broadcasts continue writing to closed streams and keep accumulating stale entries. Attach cleanup to `res.on('close')` (or `res.on('error')` as well) and explicitly end tracked responses during shutdown.
- **168–169 · test** — On SIGTERM/SIGINT the server waits for `server.close()` to complete, but active SSE responses never end and clients are not explicitly destroyed. If a client is connected, the fake hub can remain alive indefinitely after the signal. End or destroy all tracked SSE responses before closing the server, with a fallback timeout.

### `shell/scripts/hosts-bridge-test.cjs`

- **22–30 · bug** — Both scripts print RESULT and unconditionally call app.exit(0), even when getHosts/listTerminals fail, the expected UI elements are absent, or page errors occur. They can be used in CI but will report success for an empty or broken host/terminal UI. Convert the collected output into explicit assertions (for example required roster/settings entries, no `error`/page errors, and expected host probe shape) and exit 1 on failure; also avoid depending on a fixed ~/.agent-hub instead of AGENT_HUB_HOME.

### `shell/scripts/hub-bundle.cjs`

- **17–25 · bug** — `collectDeps` silently ignores a missing or unreadable package and `copyPackage` silently returns false when a package cannot be copied. Since all callers treat a nonzero dependency count as success, an incomplete `node_modules` tree can still yield an apparently successful package with a broken Hub. Fail staging when a required regular dependency is absent or cannot be read/copied; only genuinely optional/platform-specific packages should be allowed to degrade.

### `shell/scripts/omb-accept.cjs`

- **84–86 · test** — The orphan check searches the command text for the parent PID, but StatusClient spawns quorum-status with an empty argv array (shell/src/main/status-client.ts:251). A real child's command therefore normally does not contain its parent's PID, so this assertion can pass with an orphan still running. Record child.pid from StatusClient or parse the PPID column instead. Also move statusClient.stop() into finally so an earlier exception cannot skip cleanup.
- **100–105 · test** — A fixed default port plus any 2xx /v1/health response does not prove that the spawned Hub started: a port collision or an early child exit can make the test talk to an unrelated service. Reserve/choose an ephemeral port, monitor hubProc exit/error, and identify the responding process before continuing.
- **231–238 · test** — The synthetic MouseEvent fallback can turn a broken real Electron mouse path into a passing Settings check. Since this script's purpose is real interaction acceptance, fail when the trusted click does not open Settings (or report the synthetic path separately) rather than using it as a second attempt that satisfies the same assertion.
- **178–179 · test** — The shortcut is hardcoded to meta even though App.jsx accepts metaKey or ctrlKey; this will not exercise the normal Windows/Linux Ctrl+B path. Use process.platform === 'darwin' ? 'meta' : 'ctrl', and prefer condition-based waits for the sidebar transition instead of fixed sleeps to reduce load-related flakes.
- **245–252 · test** — The dual-skin check only changes `document.documentElement.dataset.skin` and verifies that two files exist. The React root owns that attribute and applies its own theme mode from React state (`main.jsx`), so this bypasses the real skin-selection path; the Astryx Theme can remain in light mode while the screenshot merely flips legacy CSS variables. It also passes if both screenshots are blank or identical. Drive the actual appearance selection (or the `setSkin` callback), wait for the resolved skin/theme, and assert that the captured images differ in the expected theme tokens.

### `shell/scripts/omb-hosts-e2e.cjs`

- **19–22 · test** — This script captures roster/settings/page-error state but has no assertions and exits 0 even if #btnSettings, #terminalList, or #hostScanStatus are missing, all probes are empty, or window.__pageErrors is populated. That makes it ineffective as a regression test. Assert the expected controls and host/probe results, fail when page errors exist, and derive the hub home from AGENT_HUB_HOME (falling back to ~/.agent-hub) rather than assuming the default path.

### `shell/scripts/package-app.cjs`

- **193–194 · bug** — `pkg.version` is `0.3.1-beta.2`, and it is passed directly as `buildVersion`. On macOS this becomes `CFBundleVersion`, which Apple requires to be a numeric dotted version (typically three period-separated integers). The prerelease suffix makes the generated bundle metadata invalid and can cause signing/notarization or installation validation failures. Keep the marketing version in `CFBundleShortVersionString`, but map the build version to a numeric value such as `0.3.1` (or a monotonically increasing numeric build number).

### `shell/scripts/package-installer.cjs`

- **93–93 · bug** — The `deb` dependency list includes `libasound2`, which is the package name on Debian/Ubuntu releases before trixie; current Ubuntu and Debian releases provide `libasound2t64` instead. Since this script is intended to run on native Linux CI runners, `dpkg-deb` can build the package but installation will fail dependency resolution on those current systems. Generate the appropriate ALSA dependency for the build distribution or use a compatibility virtual package.

### `shell/scripts/package-portable.cjs`

- **45–46 · bug** — The portable directory is packaged before `appPaths` is checked for an empty result. If the packager resolves without producing an app (or a future packager change returns an empty list), this script prints `ok: true` and reports `appPath: undefined` even though no application was created. Treat an empty result as a packaging failure, as `package-app.cjs` already does.

### `shell/scripts/stage-app.cjs`

- **46–53 · bug** — Linux and Windows packaging look for `quorum-status-linux-x64` and `quorum-status-windows-x64.exe`, but the repository's build script currently emits only Darwin status binaries. As a result, `stageApp` always takes the warning branch for these targets and reports `statusStaged: false`; the installer/portable packaging commands still exit successfully. Either build and stage the corresponding platform binaries, or fail the package build when the status sidecar is required instead of publishing a silently degraded app.

### `shell/scripts/t7-visual-check.cjs`

- **26–28 · bug** — Cleanup is only reached after `executeJavaScript` succeeds. If the renderer crashes, the page script rejects, or `loadFile` rejects, control jumps directly to `.catch()` and calls `app.exit(1)` without calling `hub.stop()`. This leaves the real Hub SSE connection/retry loop (and other main-process resources) running until process exit. Put the Hub shutdown in a `finally` block so every failure path releases it.

### `shell/scripts/view-route-test.cjs`

- **6–6 · test** — The default route loads web/omb.html and only checks that it loaded, while production now loads web/app.html (shell/src/main/window.ts:48-51) and this acceptance script calls omb.html deprecated. A pass here therefore says nothing about the production renderer. Make app.html the default and assert its URL/bundle, retaining legacy only as an explicit diagnostic mode.
- **12–12 · test** — `webPreferences.sandbox` is omitted here, so it defaults to false even though the production window enables sandboxing. The script therefore does not reproduce the renderer security configuration used by `createMainWindow`, and a preload/API failure specific to sandboxed execution would not be caught. Set `sandbox: true` (alongside the existing `contextIsolation: true` and `nodeIntegration: false`).
- **5–6 · bug** — The legacy flag selects `index.html`, but the repository contains no `web/index.html` and the legacy `--view=legacy` route therefore falls through to a nonexistent `web/index.html` path. That makes the legacy branch a guaranteed main-frame load failure. Select `omb.html` for the legacy branch (and use the real production `app.html` for the default branch).
- **13–16 · test** — The script exits successfully as soon as the main document fires `did-finish-load`. It never asserts that the resolved URL matches the intended entry or that the background color matches the production window. A missing renderer bundle, a wrong route, or a transparent/incorrect background therefore still produces exit code 0. Validate `win.webContents.getURL()` against `pathToFileURL(target).href` and `win.getBackgroundColor()` against the expected platform-specific value before passing the test.

### `shell/src/main/desktop-pane.ts`

- **203–204 · bug** — resolveProcess() 只挑选最后一个有窗口的同名进程，并直接用于后续定位。若 open 启动时机器上已有同 App 的其他实例，可能锁定已有窗口，而不是刚启动/用户想使用的实例，导致贴合、还原和隐藏都作用在错误窗口上。建议记录启动前的 PID 集合，优先选择新出现的 PID，并让 waitForWindow 对同一个 PID 完成有窗口检查。
- **209–212 · bug** — openTerminalNative() 先用原生位置启动并记录原始边界，但这里把 active 直接设为 true；此时 relative 仍为 null，watchTick 会执行实际窗口位置检查，而 position() 又因 relative 为空立即返回。目标窗口不会被壳重新定位，且 close() 会把当前目标清空后才发起还原，applyBounds() 因 targetPid 为 null 又按进程名定位。这个原生打开路径无法可靠区分/控制刚启动的窗口，与随后 setBounds 的贴合流程冲突。建议保持 inactive，等调用方提供第一个 rect 后再激活并绑定具体窗口 PID。
- **358–363 · bug** — position() 在直接打开、focus 激活和周期跟随时都会使用 this.target.processName / this.targetPid，但 open()/openTerminalNative() 一旦打开另一个目标，不会等待或发起上一个目标的原始边界还原。典型路径是先打开 Agent A，再直接调用 open B：A 的原生窗口仍停在槽位矩形中，originals 里的旧值无法保证它回到原处，旧定时器/异步脚本还可能继续写新目标。建议在替换 target 前停止监听、取消定位任务并还原旧窗口，或用 generation token 拒绝过期定位结果。
- **495–500 · bug** — restoreOriginal() 使用指定的 agentId 找 spec 和 original，但 applyBounds() 仍会优先使用全局 this.targetPid。当 agentId 不是当前 target 时，AppleScript 会把旧 agent 的 original rect 写到当前目标的 PID 上，造成窗口被错误重置；若当前 target 为 null，则又退化成按进程名定位，无法保证还原到记录时的那个实例。建议将记录窗口时的 PID/spec 一起保存，并让 applyBounds 显式接收目标，而不是隐式读取当前 targetPid。

### `shell/src/main/index.ts`

- **36–36 · bug** — The shell resolves `AGENT_HUB_HOME` at startup but never calls the existing `loadHomeEnv()` helper before constructing `HubClient`, `StatusClient`, or the pane hosts. The Hub's `serve` entry point explicitly loads `<home>/env`, and this helper preserves already-set process variables. Without the equivalent shell initialization, Finder/Dock launches do not receive configured environment-backed credentials or variables, so model probing and subprocess features can fail or behave differently from a terminal launch. Load the home environment immediately after resolving the home, before any client …

### `shell/src/main/ipc.ts`

- **277–279 · bug** — The session attach descriptor is resolved for `threadId`, but the subsequent DSH focus bridge and desktop application lookup continue to trust the renderer-supplied `agentId`/`runtime` instead of `descriptor.agentId`/`descriptor.runtime` (and ignore `descriptor.desktop.desktopKey`). A stale or mismatched renderer value can therefore write a focus request for the wrong agent/session pairing or open a different installed desktop application even though the Hub selected the thread's actual target. Use the server-resolved identity and desktop key for all routing and focus operations, or reject an …
- **135–136 · performance** — The screenshot size check runs only after `arrayBuffer()` has buffered the entire response. The 5-second timeout bounds elapsed time but not bytes transferred, so a large or endless image response can consume substantial main-process memory before the 2 MiB check is reached. Enforce the limit while streaming by aborting once the accumulated byte count exceeds the cap (and preferably also reject an oversized declared `Content-Length` up front).

### `shell/src/main/plugin-meta.ts`

- **90–91 · security** — The same unverified-cache issue exists in shell plugin metadata: revokedSet() trusts any plugins-index.json contents, so a local unsigned cache can remove trusted desktop/web plugins and their allowed web host from the Electron shell. Gate this on verified === true, matching the Hub behavior.
- **168–172 · bug** — The entry hash check is skipped whenever entryRelPath returns null. A manifest can declare entry.targets without a target for the current platform, or declare status capabilities with an entry but no resolved command; the reader then emits the plugin as trusted without verifying an entry. The Go host rejects this as a missing/unsupported entry. Treat a declared entry with no platform path as untrusted, and require the appropriate hash/file whenever an entry is expected.
- **102–107 · security** — readLock does not enforce the 0600 lock-file permission invariant, unlike the Go loader and the hub's writeLock. A world- or group-readable/tamperable lock file can therefore become the shell's trust root for web hosts, desktop app mappings, and terminal commands. Reject the lock file (return an empty trust set) unless it is owned by the current user and has no group/other permissions.
- **216–218 · security** — `pluginWebHosts` derives trusted origins from the plugin manifest without validating credentials or port. For example, a locked plugin with `https://example.com:8443/path` lets `parseInitialUrl` accept an `https://example.com` URL on the default port, outside the approved origin. The origin comparison in `web-pane.ts` will then allow that navigation. Build the allowlist from the full origin (scheme, hostname, effective port) and compare origins rather than only hostnames.
- **215–219 · security** — `pluginWebHosts` compares only `url.hostname`, which drops the port and any userinfo. A locked plugin URL such as `https://example.com:8443/path` therefore allowlists the different origin `https://example.com/`, while `user:pass@example.com` is reduced to the same host. This widens the web-pane allowlist beyond the configured origin. Compare/allowlist the normalized `URL.origin` (reject non-HTTPS URLs and URLs containing credentials) and use the same origin-based comparison in the navigation guard.
- **216–218 · security** — `pluginWebHosts` reduces every trusted URL to its hostname, discarding the port and any userinfo. For example, a locked plugin URL `https://example.com:8443/path` causes `parseInitialUrl` to accept `https://example.com/` on the default port, even though that is a different origin than the one approved by the plugin. It also treats `https://user:pass@example.com/` as authorizing `https://example.com/`. Store and compare normalized HTTPS origins instead (and reject URLs with credentials), so the allowlist cannot be broadened by changing the port or dropping userinfo.
- **216–218 · security** — `pluginWebHosts` reduces trusted plugin URLs to `url.hostname`, discarding the port and any userinfo. Consequently, a locked URL such as `https://example.com:8443/path` also authorizes the different origin `https://example.com/`, and `https://user:pass@example.com/` authorizes `https://example.com/`. Since `parseInitialUrl` compares only hostnames, this broadens the web-pane allowlist beyond the approved origin. Build the allowlist from normalized HTTPS origins (rejecting URLs with credentials) and compare the initial/navigated URL's origin.
- **216–218 · security** — `pluginWebHosts` stores only `url.hostname`, which discards the port and any userinfo. A locked plugin URL such as `https://example.com:8443/path` therefore authorizes the different origin `https://example.com/`, and `https://user:pass@example.com/` authorizes `https://example.com/`. Since `parseInitialUrl` also compares hostnames, this broadens the web-pane allowlist. Store/compare normalized HTTPS origins instead, and reject plugin URLs containing credentials.
- **216–218 · security** — `pluginWebHosts` stores only `url.hostname`, discarding the port and any userinfo. A locked plugin URL such as `https://example.com:8443/path` therefore authorizes the different origin `https://example.com/`, and `https://user:pass@example.com/` authorizes `https://example.com/`. Since `parseInitialUrl` also compares hostnames, this broadens the web-pane allowlist. Store and compare normalized HTTPS origins instead, and reject plugin URLs containing credentials.
- **216–218 · security** — `pluginWebHosts` stores only `url.hostname`, discarding the port and any userinfo. A locked plugin URL such as `https://example.com:8443/path` therefore authorizes the different origin `https://example.com/`, and `https://user:pass@example.com/` authorizes `https://example.com/`. Since `parseInitialUrl` also compares hostnames, this broadens the web-pane allowlist. Store and compare normalized HTTPS origins instead, and reject plugin URLs containing credentials.
- **216–218 · security** — `pluginWebHosts` stores only `url.hostname`, discarding the port and any userinfo. A locked plugin URL such as `https://example.com:8443/path` therefore authorizes the different origin `https://example.com/`, and `https://user:pass@example.com/` authorizes `https://example.com/`. Since `parseInitialUrl` also compares hostnames, this broadens the web-pane allowlist. Store and compare normalized HTTPS origins instead, and reject plugin URLs containing credentials.
- **216–218 · security** — `pluginWebHosts` stores only `url.hostname`, discarding the port and any userinfo. A locked plugin URL such as `https://example.com:8443/path` therefore authorizes the different origin `https://example.com/`, and `https://user:pass@example.com/` authorizes `https://example.com/`. Since `parseInitialUrl` also compares hostnames, this broadens the web-pane allowlist. Store and compare normalized HTTPS origins instead, and reject plugin URLs containing credentials.
- **216–218 · security** — `pluginWebHosts` stores only `url.hostname`, discarding the port and any userinfo. A locked plugin URL such as `https://example.com:8443/path` therefore authorizes the different origin `https://example.com/`, and `https://user:pass@example.com/` authorizes `https://example.com/`. Since `parseInitialUrl` also compares hostnames, this broadens the web-pane allowlist. Store and compare normalized HTTPS origins instead, and reject plugin URLs containing credentials.
- **216–218 · security** — `pluginWebHosts` stores only `url.hostname`, discarding the port and any userinfo. A locked plugin URL such as `https://example.com:8443/path` therefore authorizes the different origin `https://example.com/`, and `https://user:pass@example.com/` authorizes `https://example.com/`. Since `parseInitialUrl` also compares hostnames, this broadens the web-pane allowlist. Store and compare normalized HTTPS origins instead, and reject plugin URLs containing credentials.
- **216–218 · security** — `pluginWebHosts` stores only `url.hostname`, discarding the port and any userinfo. A locked plugin URL such as `https://example.com:8443/path` therefore authorizes the different origin `https://example.com/`, and `https://user:pass@example.com/` authorizes `https://example.com/`. Since `parseInitialUrl` also compares hostnames, this broadens the web-pane allowlist. Store and compare normalized HTTPS origins instead, and reject plugin URLs containing credentials.
- **216–218 · security** — `pluginWebHosts` stores only `url.hostname`, discarding the port and any userinfo. A locked plugin URL such as `https://example.com:8443/path` therefore authorizes the different origin `https://example.com/`, and `https://user:pass@example.com/` authorizes `https://example.com/`. Since `parseInitialUrl` also compares hostnames, this broadens the web-pane allowlist. Store and compare normalized HTTPS origins instead, and reject plugin URLs containing credentials.
- **216–218 · security** — `pluginWebHosts` stores only `url.hostname`, discarding the port and any userinfo. A locked plugin URL such as `https://example.com:8443/path` therefore authorizes the different origin `https://example.com/`, and `https://user:pass@example.com/` authorizes `https://example.com/`. Since `parseInitialUrl` also compares hostnames, this broadens the web-pane allowlist. Store and compare normalized HTTPS origins instead, and reject plugin URLs containing credentials.
- **216–218 · security** — `pluginWebHosts` stores only `url.hostname`, discarding the port and any userinfo. A locked plugin URL such as `https://example.com:8443/path` therefore authorizes the different origin `https://example.com/`, and `https://user:pass@example.com/` authorizes `https://example.com/`. Since `parseInitialUrl` also compares hostnames, this broadens the web-pane allowlist. Store and compare normalized HTTPS origins instead, and reject plugin URLs containing credentials.
- **216–218 · security** — `pluginWebHosts` stores only `url.hostname`, discarding the port and any userinfo. A locked plugin URL such as `https://example.com:8443/path` therefore authorizes the different origin `https://example.com/`, and `https://user:pass@example.com/` authorizes `https://example.com/`. Since `parseInitialUrl` also compares hostnames, this broadens the web-pane allowlist. Store and compare normalized HTTPS origins instead, and reject plugin URLs containing credentials.

### `src/approvals.ts`

- **89–91 · bug** — `redeemApproval` treats the conditional UPDATE as the concurrency guard, but its WHERE clause checks only `status = 'pending'`, not `expires_at`. After the earlier `peekApproval` check, another request can redeem a token just after its expiration; the expired token then still transitions to `answered`. Include the expiry predicate in the atomic UPDATE (and return `approval_expired` when appropriate) so an expired token cannot be accepted.
- **89–92 · bug** — 在 approve 流程中，先持久化审批 token 状态再更新 delegation 的 pendingQuestionJson；如果两步之间崩溃，pendingRequest(respond) 仍可执行，但审批 token 已无法再次使用。更关键的是，任务被 cancel/close 后没有清理审批 token，直到 redeem 后 pendingRequest 才发现任务不可回答，导致 token 在 15 分钟内仍显示 pending 并可被 POST 接受（HTTP 返回 200，但任务没有恢复）。建议取消/完成任务时调用 revokeApprovals，或在 redeem 后再次校验任务状态并把审批状态与任务更新放在同一事务中。
- **82–93 · bug** — 撤销是在 redeem 成功之后由 pendingRequest 触发的，但在 redeemApproval 返回与 pendingRequest 调用之间存在一个窗口：如果此时另一个请求创建了新 token，pendingRequest 内的 revokeApprovals 会把新 token 也吊销。更重要的是，若 pendingRequest 失败（例如线程已关闭），当前 token 已经永久 answered，无法重试。建议把 token redeem 与 pendingRequest 的任务状态校验/恢复放在同一事务或明确的可重试状态机中，并只吊销当前 token，而不是按 taskId 全量吊销。

### `src/audit-sync.ts`

- **88–89 · bug** — The interval callback invokes `tick()` without serializing or tracking in-flight runs. Each peer performs multiple 15-second-timeout HTTP requests sequentially, so a slow peer can make a tick exceed the interval; subsequent intervals then overlap the same full import/export cycle and amplify load. Add an in-flight guard (skip while the previous tick is running) or chain the next tick after completion.
- **41–43 · bug** — `loadConfig(options.home)` is inside the timer callback but outside the per-peer try/catch. A transient read/parse failure can throw before the loop and reject the fire-and-forget `tick()` promise, producing an unhandled rejection and skipping that entire sync cycle. Load configuration inside a guarded block (or catch the whole tick) and log the failure.
- **33–33 · maintainability** — intervalS 直接作为 setInterval 的延时使用。若 QUORUM_AUDIT_SYNC_INTERVAL_S 不是数字（例如拼写错误、空字符串以外的非法值），Math.max 返回 NaN，Node 会把 NaN 当作 1ms，导致同步循环高频运行并放大负载。建议校验为有限正数后再使用，非法值回退到 60 秒。
- **90–94 · bug** — 停止函数只阻止后续 tick，但不会中止正在执行的 fetch。如果 stop() 时某个 peer 请求正在进行，它仍会继续执行后续 local import/export/push，可能访问已关闭的服务或写入已经关闭的 Hub。建议用 AbortController 保存当前请求 signal，并在 stop() 中 abort；同时让每个 await 后检查 stopped。
- **30–30 · test** — audit-sync 新增了跨 Hub 同步逻辑，但没有对应测试覆盖。至少应验证：peer 返回 500 时不中断其他 peer；peer 超时；本地 import 失败；空事件跳过；双向 push 的请求顺序和鉴权头。建议增加 audit-sync-test.mjs，用 mock fetch 或本地 stub server，避免同步缺陷只能在生产发现。

### `src/audit.ts`

- **23–27 · bug** — 审计事件的 canonical JSON 只对顶层 key 排序，嵌套对象仍依赖属性插入顺序。两个语义相同但嵌套 key 顺序不同的事件会得到不同 id，跨 Hub 去重/冲突检测会把它们视为不同事件。若需要稳定内容 ID，应实现递归 key 排序的 canonicalize，或明确限定事件 schema 只有标量/数组。
- **30–31 · bug** — auditBatchPayload 对每个事件顶层 key 排序，但 events 数组的顺序参与签名，且没有 domain separation。不同批次/不同协议如果复用同一 Ed25519 key，可能产生跨协议签名混淆；此外若事件里包含 signature 字段，签名时排除它，但接收端验签前不会剔除恶意 signature，可能导致签名覆盖范围不一致。建议为审计批次签名加入固定前缀/域分隔，并统一签名和验签的事件规范化逻辑。

### `src/connector-outbound.ts`

- **87–94 · bug** — deliver has no idempotency key, and flushOutbound does not atomically claim rows. If the receiver commits before a timeout/failed done_at update, or if two flushes overlap (the timer can launch another flush while a previous one is still delivering), the same answer is posted more than once. Add an outbound idempotency identifier/header and atomically claim/lease rows before delivery so retries and overlapping flushes are safe.
- **135–141 · bug** — The module contract says failures must not escape, but enqueueMessageReply/enqueueExistingReplies perform synchronous DDL and SQLite writes with no exception handling. The main message-insert hook catches enqueueMessageReply, but the ingress bindRef path calls bindReplyRef and enqueueExistingReplies without a catch, so SQLite/disk errors can turn an otherwise successful ask/delegate into a 500. Wrap the outbound hook/backfill in try/catch (and log) so connector delivery cannot fail the surrounding request.
- **34–43 · bug** — connector_outbox never deletes delivered rows and keeps failed rows after MAX_OUTBOUND_ATTEMPTS, including full payload_json with conversation answers. There is no retention/pruning or dead-letter handling in the module, so database size and sensitive-answer retention grow without bound. Add cleanup for delivered rows and a retention policy/dead-letter path for exhausted retries.
- **119–128 · performance** — flushOutbound awaits each delivery serially with an 8-second timeout. With the default batch of 10, a batch can occupy the timer callback for up to 80 seconds, causing later replies to queue behind slow receivers. The 3-second interval can also start overlapping flushes because there is no in-flight guard. Use bounded concurrency (or per-connector queues) and prevent overlapping drains.

### `src/connectors.ts`

- **21–30 · maintainability** — The default memory guard only removes an entry when that same key is queried again. Unique signed requests that are never replayed therefore leave expired entries in memoryReplay forever. Add periodic sweeping (or a bounded cache) so long-running/high-volume use cannot grow memory without bound.

### `src/doctor.ts`

- **175–175 · bug** — `hasEnvKey` accepts the interactive shell environment and even an empty `OPENROUTER_API_KEY=` assignment. Neither proves that launchd's service has a usable key, so doctor suppresses exactly the warning it is meant to emit. Check a non-empty value from the env file (parsed with the same rules as loadHomeEnv), and, when the service is loaded, validate the service's actual environment instead of inheriting the caller's shell.
- **155–160 · bug** — A fresh home directory does not exist yet, so `accessSync(home, W_OK)` throws and doctor returns failure before `serve` can create it. The CLI does not create home before calling runDoctor, while loadConfig explicitly supports creating it on first serve. Treat a missing directory as a warning/not-yet-initialized state (and check the nearest existing parent if validating writability) rather than a hard failure.
- **80–83 · bug** — `runDoctor()` computes freshness using only the mtime of `dist/main.js`. `tsc` normally leaves `main.js` unchanged when only another module (for example `src/doctor.ts`) has been rebuilt, so a normal incremental build after changing any other source file can still be reported as stale. Check that every compiled output is present and no older than the newest source (or track a build manifest) rather than relying on the entrypoint's timestamp.
- **188–190 · bug** — `readQuorumModelSetup()` is not read-only: when it encounters a legacy provider entry it can call `persistModelsFile()` and rewrite `models.json`. Because `runDoctor()` calls it directly, `agent-hub doctor` can mutate model configuration despite being a diagnostic command. Expose a non-migrating read path for doctor, or add an option that disables migration/persistence when inspecting setup.

### `src/effect-worker.ts`

- **72–75 · bug** — The running guard protects only interval-driven drains. drainNow() bypasses it, so concurrent drainNow() calls or a manual drain overlapping the timer can execute the same pending effect twice. stop() also only clears the timer and does not await an in-flight drain; the serve shutdown path immediately closes the store. Serialize all drains through one promise and expose shutdown that awaits current work.

### `src/event-kernel.ts`

- **86–87 · bug** — The delegate.created payload is documented as a full row snapshot but omits pendingQuestionJson and outputError. Pending-question changes are also not emitted as events, and output submit/validation changes are not captured by delegateStatusEvent callers. After replay/reset, tasks awaiting human intervention lose their pending question and validation errors, even though task_status still reports those fields. Include these fields in snapshots or emit explicit events for every mutation.
- **71–72 · bug** — assertDecisionEvents validates only the envelope. For example, delegate.created accepts an empty object, and delegate.assigned/completed/failed can be committed without taskId or updatedAt. Such events enter the append-only log and later produce invalid delegations or arbitrary timestamps during rebuild. Validate required kind-specific payload fields (and effect-intent payloads) before committing.
- **116–116 · bug** — The payload spread occurs after the authoritative action/detail/threadId fields, allowing extra to overwrite them. Since quorum.action events feed audit and action projections, a colliding extra key can record a different action or thread than the one executed. Spread extra first, then overwrite with canonical fields (or reject reserved keys).

### `src/event-sink.ts`

- **93–94 · bug** — commit() returns replayed for any existing commandId without checking that the incoming command kind, aggregate, events, or effects match the original request. A reused commandId silently discards a different operation. At minimum compare a persisted request fingerprint and reject mismatches; for idempotent replay, also ensure the original committed effects are still represented.

### `src/handoff.ts`

- **51–55 · bug** — Answer matching uses the first answer at or after each question timestamp and never consumes matched answers. If two questions arrive before one answer, both exchanges receive that same answer, duplicating content and attributing it to the wrong question. Pair questions and answers in a single ordered pass and advance the answer cursor so each answer is used at most once.
- **65–68 · bug** — The requested token budget is not enforced on the final packet. The loop always admits the most recent exchange even when its cost exceeds `exchangeBudget`, and `requirement`, `keyResults`, `files`, and JSON overhead are added outside that budget. Consequently a small budget such as 200 can still produce a packet over budget, while `tokensEstimated` is only reported after construction. Reserve space for fixed fields, allow zero exchanges when necessary, and validate the final serialized estimate (including metadata/overhead) before returning.

### `src/host-discovery.ts`

- **95–100 · performance** — probeCommandArgs runs spawnSync sequentially for every catalog entry and every trusted plugin. Each command can block for up to 3000 ms, so a cold /v1/hosts request can freeze the Node event loop for roughly 8 * 3s (24s), plus plugin probes, instead of merely returning cached data. The 30s cache only helps subsequent calls and cannot prevent the first request (or settings/CLI scan) from stalling all Hub HTTP/SSE work. Use asynchronous probes with bounded concurrency/Promise.all, or at minimum make the HTTP endpoint return cached data and refresh it in the background.

### `src/http.ts`

- **779–779 · bug** — PATCH /v1/config mutates svc.cfg.shell before validating limits. If a later limits value is invalid, the endpoint returns 400 without saving, but the live configuration has already changed; a later save can persist that rejected shell change. Validate both sections into local values and commit them only after all validation succeeds.
- **714–714 · bug** — Audit verification only checks batchRoot, chainHash and prevChain on the first row of each batch. Every row carries this metadata, so corruption or tampering in subsequent rows goes undetected. Validate the metadata on every row and also check sequence continuity and batch consistency.
- **598–599 · bug** — Audit appends assume the existing JSONL already ends with a newline. After an interrupted write, appending directly concatenates the new JSON object onto the truncated final line, making both records unreadable. The import helper has the same issue. Ensure a trailing newline (and reject or repair a corrupt tail) before appending.
- **1455–1457 · bug** — Factory reset deletes only the first listThreads(1000) batch. Homes with more than 1000 threads retain the remaining threads, messages and related events even though the endpoint reports a completed reset. Delete in batches until none remain, as the purge endpoint already does.

### `src/index-keys.ts`

- **29–30 · bug** — fingerprint() calls createPublicKey(publicKey) directly, but addIndexKey/rotateIndexKey explicitly accept base64 DER. Node's string overload expects PEM, so DER input throws and is reported as an invalid public key even when verifyIndexSignature supports it. Decode base64 DER before calling createPublicKey (matching plugin-index.ts).

### `src/installers.ts`

- **174–175 · bug** — Treating every indented `- id:` as a top-level plugin item corrupts unrelated user plugins. For example, an `insert` plugin whose `config.items` contains `- id: ...` gets split at that nested list: the preceding nested field remains at the end of the previous item, and the nested item is emitted as a top-level plugin under a synthesized `- insert:`. Preserve and parse the original YAML structure rather than reconstructing it from line indentation; the existing substring-only assertions do not detect this semantic change.
- **23–25 · bug** — The key transformation is lossy for the agent IDs accepted by the API (`a.b` and `a-b` are both valid). Both map to `quorum-a-b`, so installing the second agent overwrites the first token and uninstalling either removes the shared entry. Use a reversible/injective encoding for the ID, or detect collisions and reject installation. Add a regression test with dotted and hyphenated IDs.
- **501–501 · bug** — These path operations are not Windows-safe. `URL.pathname` yields `/C:/...` on Windows, so stdio MCP entries receive an invalid shim path. `file.split('/')` leaves a full backslash-containing path as `base`, making the backup prefix impossible to match and rollback always fail. Use `fileURLToPath(import.meta.url)` and `basename(file)`, and cover both with Windows tests.
- **516–516 · bug** — `shimPath()` also needs the Windows-safe URL conversion; otherwise the generated stdio configuration points to `/C:/...` and cannot launch. Use `dirname(fileURLToPath(import.meta.url))`.
- **0–0 · security** — `src/installers.ts` stores credentials in text formats but does not escape the interpolated values for those formats. `dshItemLines()` puts `process.execPath`, `shimPath()`, `hubUrl`, and the token into single-quoted YAML scalars using raw concatenation, so a valid path or token containing a single quote terminates the scalar and changes the generated configuration (the path can also contain `'`). Codex TOML has the same issue: `codexSections()` concatenates `agentMcpKey()` directly into `[mcp_servers.<key>]`, and the API accepts dots in agent IDs, so an ID such as `a.b` creates nested tables …

### `src/mcp-info.ts`

- **73–73 · bug** — `text.includes(key)` / `text.includes(token)` 会把「被包含的 agent key」误判为已安装。例如配置中只有 `quorum-agent-a`，查询 `agent` 也会返回 true；随后 `mcpEntryUrlConflict` 找不到精确 key 而返回 null，注册流程便复用错误接入并跳过 `installMcp`，导致新 Agent 实际没有自己的 MCP 配置。请只检查完整配置键、完整 `serverName` 值或对应 TOML 表头，并用包含关系用例补充回归测试。
- **164–168 · bug** — `buildMcpSnippet` 无条件为 Codex 生成两个入口（含 `profile=standard` 的 `quorum-<agent>`），但真正执行写入的 `installCodex` 对 agent key 生成的是 `?profile=direct` 的直接入口。按控制台返回的片段手动配置，会被路由到精简后的标准工具集，`delegate_task` / `thread_wait` 不可用。请让片段与实际安装器共用同一 URL 生成逻辑。

### `src/mcp-shim.ts`

- **48–52 · bug** — The stdio tool handler ignores the SDK request context's AbortSignal, and `hubRpc` does not pass a signal to `fetch`. If an MCP client cancels a long-running `delegate_task` or `thread_wait`, the Hub request continues in the background and the shim remains blocked until it finishes. Accept the handler's `extra.signal` and thread it through `hubRpc` into `fetch`.

### `src/orchestration.ts`

- **182–183 · bug** — The rate-limit window is updated before budget, capability, host, concurrency, and worktree validation. A request that is rejected by any of those checks still consumes quota, allowing invalid or unsupported requests to exhaust the caller's allowance and block valid work. Perform all non-mutating validation before committing the timestamp to `delegateWindow`.
- **778–779 · bug** — Delegation usage is overwritten with the latest turn's `tokensEstimated` instead of accumulating. Multi-turn tasks (follow-ups, pending-question responses, and restarts) therefore report only their final turn's usage, and the cumulative budget check understates actual consumption. Read the prior delegation usage and add the current turn's estimate, preferably with an atomic SQL increment.
- **186–188 · bug** — The budget query only inspects the latest 500 delegations globally. Once a caller has more than 500 historical tasks, older usage disappears from the sum and the configured budget can be bypassed. Query an aggregate `SUM(tokens_used)` for the caller in SQL (and account for in-flight reservations) rather than a bounded global list.
- **404–404 · bug** — `taskCancel` unconditionally overwrites the delegation status with `canceled` and force-removes the worktree even when the task is already `completed` or `failed`. This destroys the terminal result and can delete the only preserved implementation artifacts after success. Reject cancellation of terminal tasks (or make it a no-op) and only remove a worktree for an actively canceled task.
- **535–536 · bug** — The respond path never verifies that `pendingQuestionJson` contains a live question or that the task/thread is non-terminal. Any caller with access can answer a completed or canceled task, append a message, clear state, and invoke `startTurn`, which restarts work that should remain closed. Validate the pending state and terminal status before inserting the answer; use an atomic compare-and-clear to prevent concurrent responses from both resuming the task.
- **664–665 · bug** — `startTurn` does not pass the task's persisted `outputSchemaJson` into `runTurn`, so follow-up turns and pending-question responses skip both schema validation and fenced-JSON extraction even though the delegation still requires structured output. Parse the stored schema and pass it through like the initial delegation does.
- **981–981 · security** — The `additionalProperties: false` check uses `key in props`, which includes inherited Object prototype properties. A result containing `constructor`, `toString`, or `__proto__` can therefore bypass the extra-field restriction. Use an own-property check (`Object.hasOwn(props, key)`) when validating allowed keys.
- **716–720 · bug** — Restart increments the generation and starts a replacement turn, but the superseded run's `finally` still unconditionally deletes `activeThreads` and calls `drainQueue`. If the old run finishes after the replacement starts, it removes the replacement's active marker and can drain its queue concurrently. Guard cleanup by the run's generation (or track a per-thread run token) before deleting state or starting another drain.
- **608–611 · bug** — When a persisted session no longer has a working/submitted thread or its target agent is gone, `resumePersisted` only calls `finalize`. `SessionDaemon.finalize` marks metadata exited and removes the prompt file; it does not terminate the supervisor. The orphan CLI can keep running and holding its worktree while being hidden from future recovery. Kill the persisted session before finalizing it on these abandonment paths.
- **290–290 · bug** — The async delegation attaches an empty rejection handler even though `runTurn` can reject before `finishTurn` (for example, Pi extension setup or an unexpected store error). Unlike the follow-up paths, there is no `markTurnError` fallback, so the thread/delegation can remain `running` forever and subscribers receive no failure event. Use the same failure-marking handler as `threadSend`.
- **400–401 · bug** — `taskCancel()` deletes `activeThreads` and the pending queue for the canceled thread but does not advance `generations`. If cancellation arrives while a turn is still finishing, `finishTurn()` can therefore still pass its generation check and emit `task.pending_question`/`consult.finished` for the canceled task. Increment the thread generation on cancellation as well as on restart so late completion is ignored.
- **649–650 · bug** — `startTurn()` overwrites the thread's `working` status and inserts a follow-up question before `runTurn()` can reject. Validation failures such as a removed remote host are then caught by the `threadSend()` caller, but there is no compensating rollback of the status/message. Since this code also feeds queued messages and approval responses, such a failure leaves the thread claiming to be working and a question recorded as pending even though no execution started. Perform all rejecting checks (and preferably preparation that can throw) before mutating the thread, or restore the prior state in t…
- **716–719 · bug** — When a turn produces `[[QUESTION]]`, `finishTurn()` keeps the delegation in `running` state, but `runTurn()` immediately removes the thread from `activeThreads`. The next status read therefore returns `running` without `next: 'wait_for_wakeup'`, and another delegate can pass the target's concurrency check while the task is actually waiting for a human answer. Keep a separate waiting-for-answer marker (or clear `activeThreads` only after the response turn completes) so concurrency accounting and status remain correct across the pending-question lifecycle.

### `src/plugin-index.ts`

- **253–255 · bug** — satisfies() returns false for an invalid current version, but pick() treats that as incompatibility and can report 'no compatible version' instead of surfacing a malformed version. More importantly, plugin-index parseIndex validates dependency ranges but never validates entry.version; resolveInstallPlan can therefore pick an entry whose version is garbage for an unversioned dependency, and trustPlugin/addPlugin persist it. Validate entry.version with the same semver grammar before using it in selection or the lock file.
- **178–182 · bug** — resolveInstallPlan mutates constraints while iterating the same Map and can accumulate stale constraints when a dependency is re-selected. It also allows a dependency to depend back on the root without adding a constraint for that edge, so cycles involving the root are not detected by the root special-case. This can produce a plan that violates an earlier range or throws only later during visit(). Accumulate constraints per selected version, detect root cycles, and recompute until a fixed point rather than mutating the map during traversal.
- **323–324 · security** — `expiresAt` and `issuedAt` are parsed and signed but never enforced by `fetchIndex`, `loadIndexCache`, or the install path. An expired signed index can therefore remain cached and authorize installations indefinitely, including after its revocation list should no longer be trusted. Validate these timestamps when fetching and loading cached indexes, reject expired/not-yet-valid indexes, and define a cache freshness policy.
- **227–228 · security** — The signed canonical payload omits `revocationFeed`, even though that URL controls where `plugin watch` connects. An attacker who can modify an index response can redirect the feed without invalidating the index signature; if unsigned snapshots are accepted by default, the redirected feed can overwrite the verified cache. Include `revocationFeed` in the canonical signed payload and reject snapshots that cannot be authenticated under the intended policy.
- **359–361 · performance** — Both index and tarball downloads are buffered completely before validation: `res.text()` is checked against 2 MiB only after allocation, and `res.arrayBuffer()` has no size limit at all. A malicious or compromised mirror can exhaust the Hub process memory. Stream responses with a strict byte cap and abort/timeout the request when the limit is exceeded.
- **317–317 · security** — Only the initial URL is checked by `isSecureUrl`; `redirect: 'follow'` then follows redirects without revalidating their scheme or destination. An HTTPS index or tarball URL can therefore downgrade to HTTP or redirect to a disallowed URL, bypassing the stated transport policy. Follow redirects manually with a small limit and call `isSecureUrl` on every hop.
- **342–342 · bug** — `saveIndexCache` truncates and rewrites the live cache in place. Hub, status, and shell readers can observe an empty or partial file during the write; their parse-error fallbacks treat it as no revocation data, temporarily re-enabling revoked plugins. Write to a same-directory temporary file, set permissions, and atomically rename it over the cache.

### `src/plugins.ts`

- **314–314 · bug** — `PluginLockEntry.disabled` is declared but never consulted by `loadTrustedPlugins`. The Go status host and shell metadata loader explicitly skip disabled entries, so a plugin disabled in `plugins-lock.json` is still returned by Hub `/v1/plugins`, host detection, and wake-template lookup. Skip `locked.disabled` entries so all consumers honor the same lock-file contract.

### `src/projection.ts`

- **106–109 · bug** — Replay hardcodes every restored message to status `answered` and drops `externalId`/`source`, because the thread.message payload does not carry them. Original questions that were pending/delivered therefore become answered after a rebuild, and synced messages become Hub messages again; this also defeats the external-id/text deduplication on the next sync. Persist and restore the message's status, externalId, and source in the event payload.
- **92–94 · bug** — The message hook is restored only on the success path. If replaying a message throws (for example, a SQLite error or malformed stored data), rebuildProjections exits with onMessageInserted still null, so all subsequent live messages silently stop producing decision events. Put the message replay loop in try/finally and restore prevHook in the finally block.
- **92–95 · bug** — The replay loop does not wrap message projection in a transaction and suppresses onMessageInserted without try/finally. If any insertMessage/JSON/SQLite operation throws, the hook remains null and earlier message inserts are left committed while later events are not replayed. Wrap replay in a transaction and restore the hook in finally so a failed rebuild is atomic and does not disable live event capture.
- **106–109 · bug** — Replay hardcodes every restored message to status `answered` and drops externalId/source, because the thread.message payload does not carry them. Original questions that were pending/delivered therefore become answered after a rebuild, and synced messages become Hub messages again; this also defeats external-id/text deduplication on the next sync. Persist and restore status, externalId, and source in the event payload.

### `src/pty-supervisor.ts`

- **37–39 · bug** — The prompt is written to the PTY on a fixed 50 ms timer regardless of whether the child CLI is ready to accept input. Interactive CLIs often perform startup work before entering their read loop; input sent too early can be echoed into the terminal, consumed as a control response, or otherwise lost, leaving the session waiting for a prompt that will never arrive. Prefer a readiness handshake for known runtimes, or at minimum make the delay configurable and document the race. The empty-prompt guard does not address non-empty prompts.

### `src/revocations.ts`

- **15–17 · security** — canonicalRevocations 没有包含 domain separation，且直接 JSON.stringify(payload.plugins/keys)，嵌套 key 顺序和数组顺序会影响签名。若同一签名 key 未来复用于其他撤回协议，存在跨协议签名混淆风险；建议加入固定前缀并递归 canonicalize。
- **15–17 · bug** — canonicalRevocations 硬编码 schemaVersion: 1，却不在签名前校验 payload.schemaVersion。调用方若传入 schemaVersion: 2，签名/验签仍按 schemaVersion 1 计算，可能掩盖版本不匹配或导致不同版本载荷产生相同签名。建议签名/验签前明确校验 payload.schemaVersion === 1，或在 canonical 中保留实际版本并拒绝不支持的版本。

### `src/semver.ts`

- **15–15 · bug** — parseVersion uses an unanchored regex, so malformed versions such as 1.2.3garbage, 1.2.3.4 or 1.2.3-anything are accepted as 1.2.3. This silently changes engine/dependency compatibility decisions and can select an incompatible plugin. Anchor the full version grammar (including an explicitly supported prerelease policy) and reject trailing junk.
- **55–58 · security** — validateRange only checks that parseVersion succeeds; matchComparator never rejects unknown operators because the optional operator group can be omitted and the entire token is reparsed as a version. Consequently ranges such as >=<1.2.3 are accepted, and the exact-version semantics mean 1.2 (documented as >0.1) is rejected rather than parsed as a partial version. Validate the comparator structure and supported version forms explicitly so malformed engines constraints fail closed.

### `src/service.ts`

- **317–319 · bug** — Uninstall ignores the result of launchctl bootout and then deletes the plist and returns success. If bootout fails, the service remains loaded or running while the CLI reports it as uninstalled. Check the bootout result and only remove the plist after the service has been stopped successfully.
- **292–300 · bug** — Install boots out the existing service before checking whether the port is held by a manual process and without rollback if plist writing or bootstrap fails. A failed installation can therefore leave a previously working service stopped. Preflight the port and replacement files first, check bootout, and restore the previous service on failure.

### `src/session-daemon.ts`

- **268–271 · performance** — Every output page reads the entire stdout file into memory before slicing. Output is unbounded and finalize() deliberately retains it for replay, so a verbose CLI session can make each replay request allocate the whole transcript, block the event loop, and exhaust Hub memory. Stream only the requested byte range and track file size separately.
- **167–167 · bug** — The timeout loop exits when the deadline is reached, but kill() only sends SIGKILL and marks the record killed. wait() then returns after a grace period without ever verifying that the process exited, and never writes a failed exit marker. A stuck/uninterruptible process can therefore remain listed as running and can continue consuming resources after the caller has received a timeout. Verify termination and persist a terminal failure state (with a signal/reason) before returning.
- **0–0 · bug** — If the supervisor is killed before its child starts, the 'error' handler calls finish(null, null), writes exit.code = null, and wait() returns with timedOut = false. That makes an invalid cwd/command or supervisor startup failure indistinguishable from a successful non-timeout wait and prevents the configured session timeout from being applied. Record an explicit supervisor failure (or signal) and fail the session rather than masking it as a normal null exit code.

### `src/session-extract.ts`

- **52–53 · bug** — The Codex resume builder filters individual argument tokens rather than preserving option/value pairs. For the default Codex args `['exec', '--full-auto']` this produces `['exec', 'resume', '--json', '--full-auto', sessionId]`; a value that happens to equal `exec`, `--json`, or `resume` is silently dropped, and an existing resume session ID is retained as an extra positional argument. Strip the previous `exec`/`resume` subcommand and old session argument with index-aware parsing, then append the new session ID and `--json` exactly once. Add coverage for the default Codex wake spec and resume-f…

### `src/session.ts`

- **125–127 · security** — `verifySession` accepts the signature and then checks expiry before validating the claims object. A JSON value such as `null` or a number parses successfully and has no `.sub`, so accessing `claims.sub` throws a TypeError. Because the HTTP request wrapper turns uncaught errors into 500s, any caller can deliberately trigger a 500 with a correctly signed malformed token (for example a local tool using `signClaims`, or a leaked secret), rather than a clean 401. Validate that the payload is a non-null object and that `thread`, `caps`, `iat`, `exp`, and `jti` have the expected types and values befo…

### `src/store.ts`

- **249–250 · bug** — The deduplication SQL in insertMessage explicitly excludes hub-originated rows (source IS NOT NULL AND source <> 'hub'), while insertSyncedMessage only excludes rows of the incoming source. As a result, two same-role/same-type messages with identical normalized text collide depending on insertion order: Hub first drops a legitimate MCP sync, while MCP first causes the Hub message to be silently dropped. Message identity should use external/message IDs rather than global text equality.
- **196–196 · bug** — listSyncableThreads filters on handoff_at IS NULL, but no insert/update path ever clears handoff_at. Once a thread is handed off, reattaching it (setActiveAttachedThread only sets attached_at) can never make it syncable again, so subsequent ledger updates are silently ignored. Clear handoff_at when a thread is reattached/resumed, or exclude the handoff filter for explicitly reattached threads.
- **277–279 · bug** — insertSyncedMessage invokes onMessageInserted synchronously, but session_sync_turn calls it inside Store.transaction(). The production hook calls EventSink.commit(), which executes BEGIN IMMEDIATE; that throws "cannot start a transaction within a transaction", and the catch here swallows it. Consequently MCP-synced turns are committed without their thread.message decision events (and without connector outbound enqueueing), so projection replay loses them. Defer observers until the outermost transaction commits, or make the event write transaction/savepoint-aware.
- **321–325 · bug** — clearEvents() deletes only the legacy audit `events` table, leaving decision_events, command_receipts, effect_outbox, and quorum_actions intact. The maintenance purge endpoint reports `done.events`, but a subsequent rebuildProjections can recreate messages, delegations, and quorum actions that the user explicitly purged. Clear or tombstone all event-derived state when events are purged (and make the reset behavior consistent with factory-reset).
- **249–249 · bug** — insertMessage's deduplication query ignores rows whose source is NULL or 'hub', while insertSyncedMessage treats NULL as 'hub' and therefore deduplicates against it. The same normalized message is consequently kept or dropped depending on whether the Hub row was written before or after the synced row. Use the same COALESCE(source,'hub') predicate in both paths.
- **277–279 · bug** — insertSyncedMessage invokes onMessageInserted synchronously, but session_sync_turn calls it inside Store.transaction(). The production hook calls EventSink.commit(), which executes BEGIN IMMEDIATE; that throws "cannot start a transaction within a transaction", and this catch swallows it. MCP-synced turns are therefore committed without their thread.message decision events (and without connector outbox enqueueing), so projection replay loses them. Defer observers until the outermost transaction commits, or make the event write transaction/savepoint-aware.
- **231–234 · bug** — Deleting a thread removes its messages and audit events but leaves all decision_events and command_receipts rows. rebuildProjections still replays those decision events, so a deleted thread/message can be resurrected; a replayed thread.message can also reference a thread that no longer exists. Record a deletion tombstone that replay honors (or remove the corresponding decision events and dependent outbox/action rows) so the irreversible delete contract is preserved.

### `src/transcript-sync.ts`

- **310–312 · bug** — The DSH cursor is a single `maxSeq` over every record, but records without a numeric `seq` are skipped before they can affect the cursor. DSH ledgers commonly include non-message records; more importantly, a partially written or malformed final line has no effect on `maxSeq`, which is correct for retry, but a valid user/assistant message with a non-numeric or missing `seq` is permanently ignored. Validate the actual DSH ledger schema or explicitly document/enforce that every synchronizable message must carry a numeric `seq`; otherwise those messages will never be imported even though the file …
- **125–126 · bug** — `syncThreadNow` continues into ledger lookup and parsing even when `handoffAt` is set, although that field explicitly means Hub must no longer synchronize the native session. The polling query and attach endpoint exclude handed-off threads, but a manual `sync-turn` pull reaches this method and will still append transcript messages after handoff. Return an empty, non-matched result when `thread.handoffAt` is present.

### `web/app/App.jsx`

- **202–205 · bug** — For managed workspaces, cwd is treated as membership even though workspaceDetail.agentIds defines the participants. Every agent working in the same directory is therefore included, so nonparticipants appear in the agent menu and their group messages can be mixed into this workspace transcript. Intersect live members with workspaceDetail.agentIds for managed workspaces; use cwd inference only for unmanaged groups.
- **362–365 · bug** — Only agent bubble tokens are copied; bubble-user is dropped even though the comment says the composer locally echoes user messages. No such echo exists, and the Quorum workspace path sends through the group API, so the user's own message disappears from the workspace transcript after the draft is cleared. Include bubble-user tokens with a speaker, or implement the promised local echo.
- **874–874 · bug** — Opening a thread notification only changes omb.view. If Settings, the plugin market, or a native pane is open, that overlay remains; if a workspace pane is open, it continues to override the messages passed to ChatView. The notification therefore appears to do nothing in these contexts. Close the active overlay/native pane and clear workspacePane before opening the thread, preferably through a shared navigation helper.
- **711–711 · bug** — This expression simplifies to err || prev.route.error, so a successful native-pane state update with no error can never clear a previous error. The red banner remains even after the pane recovers. Use the incoming error value directly and update needsAccessibility from the new state.
- **637–639 · bug** — The async native-pane initialization has no cancellation or identity guard. If the user closes or switches native panes while an await is pending, the old completion can update the new native state and schedule bounds using the old route mode. Add an alive/identity check in the effect cleanup and ignore stale completions.
- **388–389 · bug** — Any handed-off thread overrides the currently selected workspace agent for every later send. After handing off to agent A, selecting agent B still routes the message to A with new_thread=true. Apply handoff routing only when it belongs to the active agent/session; otherwise honor workspacePane.defaultAgent.

### `web/app/ChatView.jsx`

- **171–173 · bug** — Optional chaining makes a missing `saveQuorumModel` resolve to `undefined`, which passes the `result && result.ok === false` check and closes the picker as if the model was saved. Require the API to exist and validate a successful response before closing.
- **320–325 · bug** — `messages` is replaced on every 5-second poll even when its content is unchanged, so this effect clears and recreates the 120-second timeout indefinitely. Unrelated traffic can keep the thinking indicator open forever. Run the timeout only when `awaitingReply` changes, or store a fixed deadline, and detect new replies in a separate effect.
- **237–237 · bug** — `members` is the global roster. Any busy or waiting agent in another workspace or thread makes this view render the Quorum thinking row and the global emergency-stop control. Derive activity from the current thread/workspace, or pass an explicitly scoped busy value into `ChatView`.
- **222–225 · bug** — `App` reuses the same `ChatView` instance when `view` or `workspace` props change, so these local states survive navigation. A draft composed for one thread/workspace can be sent to another, and an old in-flight send can keep the new view disabled. Reset destination-specific state when the view/workspace identity changes, or key the component by that identity.

### `web/app/PluginMarketView.jsx`

- **180–180 · bug** — Only `busy === plugin.id` is disabled. Once an install starts, every other install button remains enabled, so users can start concurrent installs. These processes mutate the same plugin directory and lock file without UI serialization; overwriting `busy` also produces inaccurate progress. Disable all install buttons while `busy` is non-empty, or serialize installs in the IPC handler.
- **180–180 · maintainability** — Please disable every install button whenever `busy` is non-empty (for example, `isDisabled={Boolean(busy)}`), not just the button matching the current plugin ID. Otherwise users can start concurrent installs that share the plugin directory and lock file.
- **62–68 · bug** — `MarketShot` retains the previously loaded screenshot when `src` changes, and a failed screenshot request never clears or resets that state. As a result, one plugin's image can appear on another plugin's card indefinitely after a failure. Clear the image at the start of the effect and on request failure so stale screenshots cannot leak between cards.

### `web/app/StatusBar.jsx`

- **46–53 · bug** — detail and config are fetched only when tick changes, while q.enabled and q.running from that one-time detail override the live snapshot hub fields through ??. The status bar can therefore remain running or disabled after the real state changes until the refresh button is pressed. Derive these live fields from snapshot, or refresh detail when snapshot changes.

### `web/app/bridge.js`

- **4–18 · bug** — These loaders convert every operational failure into a successful empty result. Callers such as useOmb cannot distinguish an offline Hub or failed request from genuinely empty data, so their error banners and retry paths are bypassed. Return an empty fallback only when the data API is unavailable for browser preview; otherwise rethrow or return an explicit error result.

### `web/app/useOmb.js`

- **25–34 · bug** — The bridge loaders convert failures into empty arrays or `null`, so this success path cannot distinguish an empty Hub from a transient failure. It then wipes the last good agents, threads, and messages and clears the error. Preserve the previous state for fallback results, or have the loaders return an explicit error/result discriminant.

### `web/omb-data.js`

- **272–277 · bug** — Deduplicating all non-human messages by `[from, text]` silently discards legitimate repeated replies. `GroupMessage` has a stable `id`, and the Hub persists each posted message independently; use that ID (or an explicit upstream idempotency key) for deduplication instead of message content.
- **430–431 · bug** — Thread history always gets a separator for the current date, regardless of when its messages were created. This mislabels historical threads as today. Group messages into day separators using each message's `createdAt` (the existing `dayLabel` helper can be reused).
- **32–32 · bug** — This ranking contradicts the authoritative status derivation (`busy > failed > waiting > done > idle`). With multiple instances in one vendor group, a waiting instance outranks a busy or failed instance, so the aggregate row and selected summary can report the wrong state. Align `STATE_RANK` with the backend ordering and cover mixed-state aggregation.
- **73–76 · bug** — A transient `shell.plugins()` failure is cached permanently as a fulfilled empty result. Subsequent polls and reconnects return the same empty promise, leaving plugin grouping, icons, and terminal routing disabled until an explicit reload. Reset `pluginReady` on failure so the next refresh retries, or cache only successful loads.

### `web/omb.js`

- **1166–1167 · bug** — `__ombData.send()` catches bridge failures and returns `false`, but this path only reacts to thrown exceptions. The composer is cleared and an optimistic bubble remains looking delivered when the Hub rejects the message. Handle a falsy result (or propagate an error), restore the draft, and mark/remove the optimistic bubble so unsent instructions are not presented as sent.
- **890–893 · bug** — `openAgentNative()` resolves the actual desktop registry key as `desktopKey`, but the renderer discards it and passes `agent.id` to `openDesktopPane()`. Registries may contain an app only under its runtime key (for example a plugin app keyed by `dsh` while the agent ID is `dsh-main`), so a valid route is reported as desktop while the IPC fails to find a configuration. Use the resolved key.
- **1166–1170 · bug** — The send/refresh flow does not recheck the active view after its awaits. If the user switches to a thread or native view while the request is pending, the delayed group response is rendered into the main chat and can overwrite the newly selected thread. Capture a navigation/request token before sending and apply the response only while that token and the group view are still current.

## 处理建议

1. 先处理安全、数据丢失、进程竞态和跨平台构建问题。
2. 测试有效性与性能/可维护性项后排。
3. 每批清理后只跑受影响测试与 verify，不重复全量 OCR。

## 第一批处理状态（2026-12-20）

已处理并提交 `e7af582`：评测/CI、插件 SDK、Go 状态服务、连接器/审批/审计、测试与脚本健壮性。

- 覆盖 `.gitignore`、eval 进程树/EPIPE/参数校验、release workflow 最小权限与 action pin。
- plugin-sdk JSON-RPC 严格校验、initialize 前 status gate、FIFO 请求串行化。
- Go sidecar last-good、parent-death、WASI 写超时、Codex/OpenCode registry、部分 snapshot、异步 registry refresh。
- outbox 幂等/lease/并发/死信/retention；approval 原子撤销；audit/revocations 域分隔；Codex resume option/value。
- 测试临时目录/端口、pathToFileURL、平台二进制、mcp-url-guard JSON argv、真实行为断言。

剩余 medium 继续按风险分批处理。

## 第二批处理状态（2026-12-20）

已处理并提交 `d7725ec`：工作区 Web、聊天 Web、核心稳定性、插件索引、transcript/PTY、设计原型。

- 工作区成员/用户回显/通知 overlay/native identity/handoff 路由/StatusBar/MarketShot。
- 聊天发送失败、desktopKey、日期分隔、状态排序、插件缓存、view race、bridge 错误、模型保存、thinking timeout、scoped busy、destination reset、last-good。
- doctor/handoff/service/semver/index-keys/MCP abort/MCP 精确 key/replay cache。
- plugin-index 版本/约束/cycle/时间窗/revocationFeed 签名/原子缓存。
- DSH 非数字 seq 与畸形尾行 cursor；PTY ready 检测。
- 设计原型 runtime 说明、自适应布局、配置与 token 安全。

## 第三批处理状态（2026-12-20）

已处理并本地提交 `492add1`（SSH 推送暂受网络超时影响）：Pi MCP smoke、Shell 运行时、Shell 验收、Live 诊断、其它 smoke、核心剩余项、打包脚本。

- Pi MCP 取消用例改为真实延迟+AbortError；Shell lock/origin/entry/env/screenshot/attach 身份。
- Shell 验收动态端口/临时 home/真实 app.html/sandbox/皮肤/孤儿检测；打包脚本平台校验与失败清理。
- Live 诊断临时端口/子进程归属/真实分页与终态/timeout/guard/worktree 生产路径。
- 其它 smoke 临时目录、UTF-8、tamper restart、installer 平台校验、waker jsonl、taskStatus caller 隔离。
- audit-sync 专项测试接入 verify；新增回归测试统一接入 `test:regressions`。

## 第四批处理状态（2026-12-20）

剩余 medium 经核对多数已在 HIGH/前三批修复；最后闭环 `desktop-pane.ts` 4 项：新 PID 优先、原生打开延迟激活、目标切换还原/过期结果隔离、restoreOriginal 显式 PID/spec。新增 10 项回归。
