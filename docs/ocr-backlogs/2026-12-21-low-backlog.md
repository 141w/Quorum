# OCR Low Backlog（2026-12-21）

来源：OCR session `085d74ee` 用 `--keep-low` 重渲染；共 60 条 low。

处理顺序：bug → maintainability → test → other/documentation；已闭环或纯说明项跳过。

## 汇总

| 文件 | 条数 |
|---|---:|
| `fix-extensions.mjs` | 6 |
| `.github/workflows/package-matrix.yml` | 4 |
| `designs/quorum-prototype/project/SettingsModel.dc.html` | 3 |
| `packages/create-quorum-plugin/src/index.ts` | 3 |
| `packages/plugin-sdk/src/index.ts` | 3 |
| `scripts/agent-catalog-test.mjs` | 3 |
| `scripts/connector-test.mjs` | 3 |
| `cmd/quorum-status/upstream/client.go` | 2 |
| `designs/quorum-prototype/project/AgentContainer.dc.html` | 2 |
| `designs/quorum-prototype/project/ThreadConsult.dc.html` | 2 |
| `designs/quorum-prototype/tests/prototype-regression.test.mjs` | 2 |
| `evals/tool-use/run.mjs` | 2 |
| `scripts/build-web.mjs` | 2 |
| `scripts/connector-outbound-test.mjs` | 2 |
| `scripts/daemon-hub-restart-test.mjs` | 2 |
| `scripts/daemon-restart-test.mjs` | 2 |
| `scripts/delegate-limits-test.mjs` | 2 |
| `.github/workflows/release-beta.yml` | 1 |
| `.gitignore` | 1 |
| `cmd/quorum-status/main.go` | 1 |
| `cmd/quorum-status/server/http.go` | 1 |
| `cmd/quorum-status/status/derive.go` | 1 |
| `cmd/quorum-status/status/plugin_host.go` | 1 |
| `cmd/quorum-status/status/registry_codex.go` | 1 |
| `designs/quorum-prototype/project/SettingsAgents.dc.html` | 1 |
| `designs/quorum-prototype/project/SettingsQuorum.dc.html` | 1 |
| `examples/plugin-demo/adapter` | 1 |
| `scripts/approval-e2e-test.mjs` | 1 |
| `scripts/approval-test.mjs` | 1 |
| `scripts/audit-sync-test.mjs` | 1 |
| `scripts/build-status.mjs` | 1 |
| `scripts/core-sync-test.mjs` | 1 |

## 明细

### `.github/workflows/package-matrix.yml`

- **81–85 · other** — `build:pi` installs and builds a large vendored monorepo independently in both the portable and installer matrices, even though the resulting staged Hub content is platform-independent at this stage. The preflight job does not build it at all. Consider building pi once, uploading its output as an artifact, and downloading it in the packaging legs; this reduces duplicated work and makes the packaging matrix faster and less likely to hit runner timeouts.
- **81–82 · other** — Correction: disregard the two preceding comments claiming that these jobs require Go/git because of Husky. `npm run build:pi` runs `npm --prefix vendor/pi install --ignore-scripts`, so lifecycle hooks such as `prepare: husky` are disabled, and this workflow has no Go prerequisite. Also disregard the related suggestion to reuse one staged Hub artifact across platforms: the Hub bundle includes platform-specific dependencies such as `node-pty`; only the vendored pi build output is platform-independent. No workflow change is needed for those points.
- **142–148 · test** — `check:installer` already performs a silent NSIS install on Windows (`scripts/installer-check.mjs`), so this step installs the same artifact a second time. This adds avoidable CI time and can leave a second per-user installation/app process; keep one installation path by extending the checker or removing this duplicate step.
- **81–82 · other** — `npm run build:pi` delegates to `npm --prefix vendor/pi install --ignore-scripts`, not `npm ci`. In CI this can rewrite the vendored lockfile and make packaged artifacts depend on resolver or npm-version changes. Run `npm --prefix vendor/pi ci --ignore-scripts` followed by `npm --prefix vendor/pi run build:offline` in both packaging jobs.

### `.github/workflows/release-beta.yml`

- **6–11 · other** — The workflow has no concurrency control. Multiple tag pushes or reruns can start duplicate macOS, Linux, and Windows builds concurrently and publish to the same release at once. Add a workflow-level concurrency group keyed by the tag/ref, and decide whether to cancel superseded runs rather than allowing duplicate release work.

### `.gitignore`

- **14–15 · maintainability** — The rewrite removes all Python cache/editor/OS rules, but Python utilities remain in the tree (for example `scripts/ui-diff.py` and a Python Go-test fixture). Local runs can therefore regenerate `__pycache__/` and bytecode, and editor swap files/Windows `Thumbs.db` are also unprotected again. Restore these standard low-cost ignores (or confirm they are intentionally tracked project content).

### `cmd/quorum-status/main.go`

- **99–101 · bug** — `http.Server.Serve` returns `http.ErrServerClosed` as soon as `Shutdown` closes the listener; it does not wait for graceful shutdown or in-flight requests to finish. Since `main` then returns immediately, the 3-second grace period is not actually coordinated with process exit, and active responses can be cut short. Wait for the shutdown goroutine to finish before returning, and make sure unexpected `Serve` errors also cancel and join that shutdown path.

### `cmd/quorum-status/server/http.go`

- **69–71 · bug** — HTTP authentication scheme names are case-insensitive, but this check accepts only the exact case-sensitive prefix `Bearer `. Standards-compliant clients or intermediaries sending `bearer <valid-token>` receive 401 even though the credential is valid. Parse the scheme case-insensitively (for example with `strings.Cut` and `strings.EqualFold`) before comparing the token.

### `cmd/quorum-status/status/derive.go`

- **172–173 · bug** — Thread timestamps are not validated or normalized by the upstream client; `UpdatedAt` is accepted directly from hub JSON. When parsing fails, `ts` is the zero time and `ageSeconds` returns roughly `292` years, so a malformed/missing timestamp sorts this item ahead of every genuinely old attention item. Skip or explicitly mark unparseable timestamps instead of assigning the zero-time age.

### `cmd/quorum-status/status/plugin_host.go`

- **563–564 · bug** — `exitErr` is written by the `cmd.Wait` goroutine but never read anywhere, and the `p.done` branch discards the actual exit cause. Every process exit is therefore converted to the generic `"plugin exited"`, hiding whether the sidecar failed to start, was terminated, or returned an error; the ring-buffered stderr is likewise never surfaced. This prevents the host/logs from distinguishing a broken executable from a plugin crash and makes diagnosis/backoff behavior impossible to reason about. Read the exit result under a mutex (or return it through a result channel) and wrap it into the runner error, including a bounded stderr tail only if sanitized for the public boundary.

### `cmd/quorum-status/status/registry_codex.go`

- **42–49 · maintainability** — `newestRollout` ignores the `WalkDir` error. If the sessions root or a directory cannot be read (permissions, transient I/O, or a directory replaced by a file), the callback returns nil and the walk stops successfully, but the function still returns `("", time.Time{})`. `readCodexRegistry` then reports `ok=false`, indistinguishable from no Codex session. Given `ProcessRegistry.Refresh` retains prior state only for 30 seconds, a persistent walk failure will eventually clear a valid busy state and make the HUD idle. At minimum, propagate the walk error so callers can distinguish a failed read from an absent registry; alternatively, explicitly document this best-effort behavior and ensure it ca …[truncated]

### `cmd/quorum-status/upstream/client.go`

- **154–164 · bug** — A configuration-triggered reconnect is processed as a failed SSE connection: cancellation makes `consumeSSE` return `context.Canceled`, so `sseLoop` sleeps and doubles the backoff instead of reconnecting immediately. Repeated configuration edits can therefore delay reconnection by up to ten seconds. The `time.Sleep` calls are also not context-aware, unnecessarily delaying shutdown. Distinguish parent-context cancellation from reconnect-triggered cancellation and use a context-aware backoff wait.
- **254–262 · bug** — `lastSeq` is advanced before the event is successfully handed to `c.events`. If the buffer is full and cancellation wins the `select`, the event is dropped, but the next connection replays only sequences greater than `lastSeq`, permanently skipping it. Advance the cursor only after a successful send, or track delivered and observed sequences separately.

### `designs/quorum-prototype/project/AgentContainer.dc.html`

- **6–6 · documentation** — The runtime-dependency concern is addressed by designs/quorum-prototype/project/README.md: the Design editor supplies DCLogic and replaces the support.js reference when loading the canvas, and all prototype pages follow the same pattern. No support.js needs to be added to this repository.
- **139–142 · test** — The shared prototype-regression suite checks this page's MCP token placeholder, but it does not execute or assert the Agent info/web/CLI transitions. Add a component-level test that verifies the initial state, each pick* transition, the resulting panel bindings, and the active aria-pressed values so broken switching or stale accessibility state is caught.

### `designs/quorum-prototype/project/SettingsAgents.dc.html`

- **73–73 · other** — The registry headers and cells are generic div/span elements with no table semantics or ARIA roles, so assistive technology cannot reliably associate a value with its column. Add role="table", role="row", and appropriate role="columnheader"/role="cell" attributes, or use native table markup.

### `designs/quorum-prototype/project/SettingsModel.dc.html`

- **0–0 · other** — The save affordance says it writes models.json/hub.json and the 清空 button has no defined behavior, while this is a non-persistent prototype and renderVals() is empty. Align the labels with SettingsQuorum's explicit “演示保存（不写入）”/“未写入 hub.json” convention (or implement clearly scoped behavior) so the prototype does not falsely promise persistence.
- **81–81 · maintainability** — Normalize the hardcoded local home directory (for example, $HOME/.agent-hub/pi or an isolated config directory placeholder). Repeating /Users/wweiqi makes the prototype machine-specific and retains a personal username in repository content.
- **79–79 · other** — The page has no aria-current marker on the active 群主模型 item and removes the native focus outline from the configuration inputs without supplying a visible focus-visible replacement. Add aria-current="page" and a high-contrast :focus-visible style so keyboard and screen-reader users retain focus and location context.

### `designs/quorum-prototype/project/SettingsQuorum.dc.html`

- **83–83 · bug** — The “还原” button has no click handler or other behavior, so it cannot restore the initial settings. Wire it to reset the local state (including any editable fields) or remove the control from the interactive prototype.

### `designs/quorum-prototype/project/ThreadConsult.dc.html`

- **71–72 · other** — All sidebar threads link to this same static page, whose title, status, ID, timeline, transcript, and adoption summary are hard-coded to the completed Agent Hub timeout consultation. Clicking the in-progress or failed thread entries therefore displays misleading completed content rather than those states. Use distinct thread-specific views/routes or make these entries non-navigational examples until the corresponding states exist.
- **77–77 · other** — The title/status row and four-step timeline are single non-wrapping flex rows. Because the root layout clips overflow, previewing or resizing below the authored 1440px canvas can hide the status, thread ID, and later timeline steps with no horizontal scrolling or narrow-width fallback. Add wrapping or a responsive stacked timeline, or make this region horizontally scrollable; the current regression tests do not cover rendered clipping.

### `designs/quorum-prototype/tests/prototype-regression.test.mjs`

- **18–20 · test** — The regression suite only checks that every page references support.js; it has no assertions for SidebarStates. Add coverage for registration, five-state semantics, contrast values, and focus-visible/reduced-motion styles so this page cannot silently regress.
- **0–0 · test** — These assertions are tightly coupled to exact HTML serialization and Chinese copy. Harmless formatting changes (attribute order, entity choices, style spacing, or equivalent Chinese wording) can fail the suite, while malformed alternatives may pass. Where feasible, parse active markup and assert the underlying property/value or use narrowly scoped semantic checks.

### `evals/tool-use/run.mjs`

- **42–42 · bug** — Live mode resolves `dist/mcp-tools.js` from `process.cwd()`, while case loading is correctly script-relative. Running the evaluator by absolute path or from an evals subdirectory makes the import resolve against the wrong project and fail before any case is evaluated. Resolve `dist` relative to the repository root derived from `import.meta.url` (with an explicit override only if needed).
- **122–122 · bug** — Only `id` and `expectedTool` are validated. A missing/non-string `prompt` is still sent to the paid live model as the literal `undefined`, and a missing/non-string `recordedOutput` is silently converted/treated as empty output. These malformed cases are reported as ordinary scoring failures rather than invalid fixtures, obscuring configuration errors and potentially wasting model spend. Validate `prompt` in all modes and `recordedOutput` in recorded mode before invoking the model or scoring.

### `examples/plugin-demo/adapter`

- **20–22 · bug** — All file and decoding failures are collapsed into a successful `null` result. The host intentionally treats `null` as "cannot determine" with a grace period, so permission errors, corrupt JSON, and other operational failures never surface as plugin errors and can silently clear the cached status after the grace period. Preserve the unknown/null case for an absent file, but return a JSON-RPC error (or at least emit a diagnostic) for unreadable or malformed state files so the failure is visible.

### `fix-extensions.mjs`

- **31–34 · bug** — This regex operates on the raw JavaScript without excluding comments or string/template contents, so a comment containing `from './...'` will be rewritten even though it is not an import. For example, PORTED.md's regeneration snippet or a quoted example in a JSDoc block would be corrupted on each run. Restrict matching to syntactic import/export statements (or parse the emitted modules) and preserve comments and string literals.
- **21–22 · bug** — rewriteSpecifier resolves the specifier against the on-disk path of the importing file. This is incorrect for files under web/vendor/bots that are served from a different public URL. For example, web/vendor/bots/clawd-sheet.js loads './assets/clawd-sprites.json' from its runtime URL; if a file with the same pathname plus '.js' exists, this script will rewrite the URL instead of adding extensions to import declarations.
- **25–26 · bug** — walk(dir) assumes the directory exists. Running the script from a fresh checkout without either vendor directory (for example, from a tarball that omits ignored/generated assets) throws an uncaught ENOENT instead of completing its job. A maintenance/build helper should either skip missing directories with existsSync or fail with a clear, actionable message.
- **20–20 · bug** — extname(pathname) treats a dotted filename as if it already had an extension, so extensionless module imports with a dot in the filename are not fixed. For example, an import of './bot.v2' backed by bot.v2.js remains extensionless and fails in native browser ESM. The existing test covers only already.js, not dotted extensionless targets.
- **12–12 · bug** — Specifiers containing an apostrophe are skipped or partially rewritten because the regex character class excludes both quote characters and the closing quote must match the opening quote. A valid double-quoted specifier such as "./it's-a-module" backed by it's-a-module.js will not be fixed, causing a browser ESM resolution failure. The test suite has no coverage for quotes inside specifiers.
- **21–22 · bug** — Directory-index module imports are left unchanged. If './dir' resolves to './dir/index.js' in Node/TypeScript resolution, the browser will still request the extensionless './dir' URL and fail, while a sibling module with a direct file target is fixed. The med-eval-ci test currently asserts that import './dir/' stays unchanged and does not cover the extensionless directory form './dir'.

### `packages/create-quorum-plugin/src/index.ts`

- **51–51 · bug** — Any template value other than exact `probe` silently becomes `status`. A missing value (`--template`) or typo such as `--template prob` therefore succeeds while generating a different scaffold than requested. Explicitly validate the value and reject unsupported or missing values.
- **69–70 · documentation** — Both scaffolds omit `engines: { protocol: 1 }`. A consumer validating this against the Go loader's `PluginEngines` contract sees the zero value (`protocol: 0`) rather than the declared v1 protocol. Include the protocol declaration in both generated manifests so the scaffold matches the manifest schema.
- **23–23 · other** — `validIdentifier` is used for both `id` and `runtime`, but the runtime is not used as a filesystem path by the generated template; keep the existing validation, but consider making the grammar explicit as a shared constant so it cannot drift from the installer's `ID_PATTERN` again.

### `packages/plugin-sdk/src/index.ts`

- **99–104 · bug** — `validateResult()` says `since` must be an RFC3339 string but accepts any string, does not validate `cwd` at all, and permits unsafe integer PIDs. Since downstream host code parses timestamps and trusts process attribution fields, malformed plugin output should be rejected at this boundary (or explicitly documented as best-effort). Consider validating RFC3339 timestamps, string `cwd`, and `Number.isSafeInteger(result.pid)` when supplied.
- **113–113 · maintainability** — `handleMessage()` is declared as returning `JsonRpcResponse | null`, but every branch returns a response. Consequently, the `if (!response) return` branch in `runPlugin()` is unreachable. Make the return type non-nullable and remove the dead check to clarify the loop's control flow.
- **193–193 · other** — Please add a brief comment explaining why status handlers are serialized and why shutdown must wait for the queue, since this ordering is central to the protocol's correctness.

### `scripts/agent-catalog-test.mjs`

- **46–50 · other** — The claim that this test verifies the catalog contains only supported runtimes is not actually tested: it only checks IDs and their uniqueness. Since a typo or newly introduced unsupported `runtime` value would still pass (the implementation types it, but tests run against compiled JavaScript), consider adding an explicit membership assertion for supported runtime IDs so this test enforces its stated invariant.
- **53–53 · other** — `process.exit(1)` can terminate Node before buffered stdout/stderr is flushed, potentially truncating CI failure output. Prefer `process.exitCode = 1` so pending writes can drain before the process exits naturally.
- **37–40 · test** — Coverage only exercises successful lookups. Add cases for unknown IDs and exact case/whitespace behavior; otherwise regressions in `findCatalogEntry` matching or alias handling could pass unnoticed. The implementation currently performs exact, case-sensitive matching with no trimming.

### `scripts/approval-e2e-test.mjs`

- **18–18 · test** — The fake worker detects the resumed turn by matching the exact Chinese phrase `对上一轮提问的答复`. That phrase is an internal prompt-format implementation detail, not the approval API contract. If the continuation prompt wording changes, this test will emit another question and fail even though approval redemption and worker resumption are working. Drive the fake worker from the task/answer content or a stable test marker instead, while still checking that the thread completes successfully.

### `scripts/approval-test.mjs`

- **104–106 · other** — Cleanup is performed only on the success path. Any failed assertion above leaves the temporary directory and SQLite handle open, which can accumulate artifacts during local or CI failures. Put store.close() and rmSync(home, { recursive: true, force: true }) in a finally block so teardown always runs.

### `scripts/audit-sync-test.mjs`

- **236–240 · test** — The environment variable is restored only after `captureSchedule` returns. If `startAuditSync` throws, `QUORUM_AUDIT_SYNC_INTERVAL_S` remains `"not-a-number"` for subsequent tests, hiding the original failure and making results order-dependent. Put the mutation and restoration in `try/finally`.

### `scripts/build-status.mjs`

- **63–69 · maintainability** — The target metadata is duplicated independently of the build loop. Adding or changing a target can leave version.txt advertising a different matrix than the binaries actually produced. Generate the version file from the same targets array (for example, map each target to `${goos}/${goarch}`) so the metadata cannot drift.

### `scripts/build-web.mjs`

- **54–55 · bug** — Neither replacement is required to match. If app.html changes its URL form or drops ?v=, the script still exits successfully and reports the stamp as current even though the browser may request stale assets. Validate that both expected references were rewritten, or fail the build when they are absent.
- **9–9 · maintainability** — The output directory is created but esbuild is not told to clean it. Packaging copies the entire web/dist directory, so obsolete generated assets can accumulate in release packages across repeated builds. Set emptyOutDir: true (or clean the directory before building) so each build contains only current output.

### `scripts/connector-outbound-test.mjs`

- **48–48 · test** — The mock receiver records and acknowledges every request without checking req.method or the request URL. A signed GET, or a POST to a path other than /reply, would still be recorded as a passing delivery even though the stated contract requires POST to the configured reply URL. Validate method and path (for example, require POST and /reply) and fail or explicitly record mismatches before treating the request as successful.
- **116–116 · test** — waitExit checks exited() before attaching the exit listener. If the child exits between those operations, the listener is registered too late and cleanup waits for the full timeout. Since JavaScript is single-threaded there is no yield between this check and listener registration, so this particular ordering does not create the suggested asynchronous race. The separate replyServer.close wait is genuinely unbounded, however; bounding or force-closing remaining connections would make cleanup more robust.

### `scripts/connector-test.mjs`

- **99–100 · test** — Every accepted request is signed by `signConnectorBody`, the same helper that shares canonicalization logic with the server verifier. A matching defect on both sides (for example, in timestamp formatting or the signed `timestamp.body` representation) would still make this end-to-end security test pass even though external clients following the protocol cannot authenticate. Include at least one fixed known-answer vector computed independently with `node:crypto` (and preferably exercise the documented protocol directly) so this test detects signer/verifier drift.
- **19–20 · test** — `freePort()` releases its listening socket before the child Hub binds, so another process can claim the port and cause an unrelated `EADDRINUSE` failure. The Hub's `serve` path does not retry and config loading rejects port `0`, so simply writing zero to `hub.json` is not a solution. Reduce this race by reserving the port until the Hub can take it over (and releasing it immediately before startup), or use a shared parent-owned listener with a dedicated child handoff; at minimum, retry the complete allocate/start/readiness sequence on an early `EADDRINUSE` exit.
- **111–115 · test** — The signed-request tests only assert the HTTP status code, not the `error` code in the response body. For example, the stale-signature case would also pass on a 401 caused by an authentication regression or a broken fixture, and the replay cases would pass on any generic 409. Assert the expected `json.error` values (or explicit error codes) so each test proves the specific security check was reached rather than merely receiving the right status.

### `scripts/core-sync-test.mjs`

- **48–49 · test** — This fixture intentionally uses `--json` as the value of `--model`, producing two `--json` tokens. It codifies an ambiguous CLI shape rather than proving normal option/value handling. Add a normal case such as `--model gpt-5 --json` and a case where `--model` is the final argument, so the tests verify that a real model value is retained and a real JSON flag is preserved exactly once.

### `scripts/daemon-hub-restart-test.mjs`

- **94–94 · other** — The adoption assertion depends on exact Chinese log wording from src/main.ts. A logging-only change will fail this test even if sessions are adopted and completed correctly. Prefer a structured adoption/event signal, or assert on observable session/task behavior rather than a human-readable message.
- **83–85 · bug** — After accepting the delegation, the test assumes that `dj.childThreadId` is usable immediately. If the delegate endpoint returns a non-200 response or a JSON error without a childThreadId, the check records a failure but execution continues and requests `/v1/threads/undefined` for up to 30 seconds, obscuring the original failure and potentially producing additional misleading failures. Fail fast (or throw) when the delegate request does not return both IDs before proceeding with the restart checks.

### `scripts/daemon-restart-test.mjs`

- **59–60 · test** — Cleanup is only reached on success. An assertion failure can leave the temporary home and detached sessions behind, and the failing `wait()` can also leave a live supervisor/process group. Wrap the test in `try/finally`, terminate every session reported by `listRunning()` (including sessions started by the fixture), and then remove the temporary directory.
- **33–36 · test** — The second waiter is only checked for its stdout marker. A waiter that times out after the marker has already been written can still satisfy this assertion, and an abnormal exit status is not detected. Assert `again.timedOut === false`, `again.exitCode === 0`, and consistency with `first` so reconnection is validated as a complete result rather than partial output.

### `scripts/delegate-limits-test.mjs`

- **49–49 · test** — This assertion depends on the exact Chinese error wording. Delegate validation already exposes the stable machine-readable code 'agent_not_found'; asserting that code verifies the same behavior without making wording or localization changes break the test.
- **38–41 · test** — The rate-limit test only demonstrates that the second request is rejected; it does not verify that requests are permitted again after the one-minute window expires. Add a post-window call (for example, by advancing a mocked `Date.now`) so the test fails if the limiter permanently blocks the caller instead of enforcing a rolling per-minute limit.

## 处理状态（2026-12-21）

已按优先级处理本 low backlog，并按模块补回归后通过完整 verify。已闭环/纯说明项核对后跳过并记录在各组报告；构建工具、Go 状态、工作流、测试、设计原型全部收口。
