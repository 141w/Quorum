# OCR Medium Backlog（2026-12-18）

来源：[Quorum-20261218-180829-47719bbc](file:///Users/wweiqi/Documents/Qoder/ocr-reviews/Quorum-20261218-180829-47719bbc/report.html)

范围：`c9b98e5..e495fe2` · 41 files · 0 critical / 8 high / 43 medium。本文件只记录 high 已修后剩余的 medium，不作为当前阻塞项。

## 汇总

| 文件 | 条数 |
|---|---:|
| `src/transcript-sync.ts` | 9 |
| `src/http.ts` | 4 |
| `src/store.ts` | 4 |
| `shell/src/main/ipc.ts` | 3 |
| `src/session-extract.ts` | 3 |
| `scripts/quorum-smoke.mjs` | 2 |
| `shell/src/main/desktop-pane.ts` | 2 |
| `shell/src/main/dsh-focus-bridge.ts` | 2 |
| `src/config.ts` | 2 |
| `src/desktop-runtime.ts` | 2 |
| `src/router.ts` | 2 |
| `web/app/App.jsx` | 2 |
| `scripts/mcp-install-smoke.mjs` | 1 |
| `scripts/omb-react-smoke.mjs` | 1 |
| `shell/src/main/terminal-session-launcher.ts` | 1 |
| `src/main.ts` | 1 |
| `src/mcp-tools.ts` | 1 |
| `src/waker.ts` | 1 |

## 明细

### `scripts/mcp-install-smoke.mjs`

- [x] **93–94 · test** — `checkProfiles` asserts only `standard.length === 17` plus the absence of two tools, so adding the new session tools to the `direct` profile (or removing an unrelated standard-only tool while adding another) would not be caught. Assert the exact standard tool-name set (or `full.length - DIRECT_TOOLS.size`) so the profile contract is pinned down.

### `scripts/omb-react-smoke.mjs`

- [x] **7–13 · bug** — read() calls readFileSync with no existence check, so a missing source file throws and terminates the script before the final summary and process.exit(fail ? 1 : 0) run. With many newly added files turned into smoke guards (e.g. NewWorkspaceDialog.jsx, desktop-runtime.ts, dsh-focus-bridge.ts), a missing/renamed/unsynced file yields a stack trace on stderr but never a single FAIL line or the expected exit code 1 from the check. Make check() resilient to a single missing file (e.g. wrap read() in try/catch returning …

### `scripts/quorum-smoke.mjs`

- [x] **72–72 · test** — The default smoke run forces QUORUM_DESKTOP_CLI_PROBE to '1', so the desktop-agent assertion only exercises the CLI-present branch. A regression in the no-CLI behavior (manual + dispatchable:false) would not be caught. Because the server inherits this env at spawn, covering both outcomes requires separate runs/processes (or an explicit QUORUM_DESKTOP_CLI_PROBE=0 scenario).
- [x] **870–872 · bug** — This assertion mirrors a different branch than the server actually takes. The server computes `wakeCfg` from `pluginWakeFor(...)` and `defaultWakeSpec(...)`, and registers `consult` only when that spec has a non-empty command; it does not call `resolveBundledDesktopCli` in the registration path. With the real default `command: 'dsh'`, a machine with no bundled CLI can still register as `consult` with `dispatchable` defaulting to `true` for a non-quorum member, so this check can pass while production behavior differ…

### `shell/src/main/desktop-pane.ts`

- [x] **295–296 · bug** — The cwd guard only checks existsSync(), so a regular file (or symlink to one) is passed to `/usr/bin/open -b <bundle> <cwd>` as a directory. That can launch the app with the wrong target or fail unexpectedly instead of returning the clean validation error used by other launch paths. Check statSync(nav.cwd).isDirectory(), matching ipc.ts:safeLaunchCwd.
- [x] **291–295 · bug** — When nav.deepLink is present but fails isAllowedDesktopDeepLink(), openDesktopSession silently ignores it. In shell:attachAgentSession the deep link is already validated and stripped before being passed here, so an invalid descriptor deep link results in the generic `open -b <bundle>` fallback instead of an explicit validation failure. This loses the deep-link failure path and can attach the wrong session. Reject invalid deep links (or at least stop and return a clear error) rather than treating them as absent.

### `shell/src/main/dsh-focus-bridge.ts`

- [x] **57–59 · maintainability** — The generated host.js recomputes dshHome from process.env.DSH_HOME/homedir, while the Quorum side resolves it once with dshHome() (env trimmed, default ~/.dsh). If DSH_HOME differs between the two processes or has surrounding whitespace, the watcher/route reads a different bridge-token and focus.json and ignores all focus requests. Embed the writer-resolved focus directory and token into the generated host code instead of re-resolving the path.
- [x] **0–0 · security** — The bridge token is embedded verbatim into generated client.js and sent from the DSH web context via the `x-quorum-focus-token` header, while the host route is registered with `auth: 'anonymous'`. Any script running in that web origin can read the bundle or observe the header and forge `/quorum-focus/next` / `/ack` calls to switch the active DSH session. Prefer a host-side push or same-origin session-bound authentication instead of shipping the shared token to browser code.

### `shell/src/main/ipc.ts`

- [x] **16–17 · bug** — getThreadResumeDescriptor's argv comes from the Hub over HTTP. If the Hub is compromised or a compatible-but-untrusted server is configured, it can return `command: 'osascript'` (in SAFE_LAUNCH_COMMANDS) with args that execute AppleScript, or a command under an allowed bundled path with attacker-controlled arguments. safeLaunchArgs currently permits spaces, `:`, and `=`, which is enough for meaningful script payloads. Restrict the allowlist to the exact resume commands each runtime needs (or validate command+args a…
- [x] **310–315 · bug** — In shell:openAgentSession, if no supported terminal can run the command and the launcher-script fallback also throws (e.g. writeLauncherScript fails or shell.openPath rejects by throwing), the outer catch returns `{ok:false}` without copying the fallback command to the clipboard. The documented fallback is 'launcher + clipboard' for unsupported terminals; a failure to open the launcher should still give the user a usable command. Wrap the launcher write/open in its own try/catch, copy the command there on failure, …
- [x] **250–254 · bug** — In cli-resume, descriptor.cli.args may be missing while descriptor.cwd is still required. writeLauncherScript gets `args: cli.args || []`, so a Hub response with command 'dsh' and no args opens a bare dsh session in that directory instead of resuming the requested thread. Because the mode explicitly means resume, require a non-empty argv/session identifier (or return a detail/handoffText fallback) before writing and opening the launcher.

### `shell/src/main/terminal-session-launcher.ts`

- [x] **55–57 · bug** — iTerm2's `write text` only types the command into the new tab; without a trailing newline/carriage return the shell command is not submitted, yet openInTerminalTab returns ok:true and ipc.ts skips the launcher/clipboard fallback. Append an explicit return (e.g. `write text "<shellLine>\n"` or a following `write text ""` with newline) so terminal handoff actually executes.

### `src/config.ts`

- [x] **209–211 · bug** — `hardenConsultWake` adds `--json` to every `parse:'jsonl'` wake spec, including Codex whose default wake uses `parse:'raw'`. Router later flips Codex resumes to `parse:'jsonl'` while retaining wake args, so generated JSONL will hit this parser and be returned as the answer even though the runtime is Codex, whose final answer frames are not recognized here. This can replace a correct answer with the failure-prefix diagnostic.
- [x] **241–244 · bug** — `canonicalRuntime(partial.id) === 'dsh'` 会把 id 恰好叫 'dsh'/'dsh-main'/'dsh-desktop'、但 runtime 属于其它家族（如 'generic' 或某第三方 runtime）且 wakeMode=manual、无显式 command 的 Agent 也判成 DSH 家族，进而在 `useBundledDshWake` 命中后被改成 consult + dispatchable，并覆盖其 wake 为 dsh 无头参数。迁移判定应以 runtime 家族为主、id 仅作为已确认桌面条目的辅助线索；建议对 id 命中的分支追加 `canonicalRuntime(partial.runtime) === 'dsh'` 之类的约束，避免仅凭 id 改变派发语义。

### `src/desktop-runtime.ts`

- [x] **94–94 · bug** — Rejecting an unsafe session ID here returns `locked:false`, which fails open on the exact value that should be treated as unsafe. Router only reaches this after thread.sessionId was accepted; changing this to a fail-closed result (locked with an actionable reason, or an explicit invalid signal handled by callers) prevents any headless resume from proceeding when the ID cannot be safely resolved to a lock path.
- [x] **100–101 · bug** — `isDesktopSessionLocked` builds the DSH lock path with `join(dshHome, 'sessions', encodeDshCwdDir(cwd), dir, 'session.lock')`, but the ledger writer (`transcript-sync.findDsh`) stores its files under `session.v4.jsonl.zstd` in that same directory. If the desktop holds the session open, the presence of the ledger file itself (or a differently named lock) determines 'locked'; checking only `session.lock` can both miss real locks and block headless resume based on a stale lock file. Align the lock-file name/path with …

### `src/http.ts`

- [x] **1139–1141 · security** — 加载插件时仅通过 manifest 中 native.web.url 的前缀匹配（`/^https:\/\//i`）就用 `row.lock.webUrl` 作为 webUrl，但 `isPublicHttpsUrl` 通常校验 hostname/IP/凭据长度等。这是两套不一致的校验，且无法抵御 https://127.0.0.1 / https://[::1] / user:pass@host 等地址。由于 lock.webUrl 来自插件安装时落盘的内容（非用户每次输入），一旦被篡改或被恶意插件安装，web attach 就会返回内网/非法 URL，renderer 直接打开。建议对插件来源 webUrl 也调用 `isPublicHttpsUrl(url)` 校验，而不是只用正则前缀。
- [x] **1148–1150 · security** — GET /attach 会写 attachedAt 并触发 syncThreadNow，是有副作用的状态变更；浏览器预取、爬虫或自动重试都会修改用户可见的吸附状态并产生同步写入。应改为 POST，或在前端确保只有显式用户点击才调用（本端点面向 renderer，无法仅靠前端约束），并考虑 CSRF 防护。
- [x] **989–991 · bug** — Workspace POST/PATCH accepts arbitrary `agent_ids` without validating that ids exist or are dispatchable. `/v1/workspaces/:id/messages` later filters members via `cfg.agents.find(...)`, so a workspace can be created with a stale/nonexistent agent id and silently fall back to `members[0]` (possibly a different agent than the user intended), or return 'no_workspace_agent' with no clue about the bad id. Validate agent ids against `svc.cfg.agents` on create/update (or at least filter unknown ids and report them).
- [x] **1170–1173 · performance** — `syncThreadNow` performs synchronous `readFileSync` + zstd decompression + JSON parse of the whole ledger on the HTTP event loop. Unlike the background ticker in `main.ts` (which chunks via setImmediate to avoid blocking HTTP/SSE), a pull request here can block all SSE streams and HTTP handlers until the full ledger is parsed. Consider offloading to a worker thread / async fs, or at least guard against very large ledgers/timeout, so a user-triggered sync cannot freeze the Hub.

### `src/main.ts`

- [x] **76–83 · bug** — `insertSyncedMessage` calls `onMessageInserted` for `ledger-sync` answers. The hook in main.ts calls `enqueueMessageReply`, which only checks message type (`answer`) and the thread's `reply_ref` binding, not `m.source`; a replayed transcript answer on a connector-bound thread will therefore be sent to the external connector again. Skip connector outbox for `source === 'ledger-sync'` (or at least synced sources) in main.ts / enqueueMessageReply.

### `src/mcp-tools.ts`

- [x] **426–427 · bug** — `clamp()` appends a '…[截断, 原长 N 字符]' suffix when text exceeds maxReplyChars, which makes the auto-generated idempotency key (hash of assistant+user message) change depending on whether the message happened to be truncated. A client retry after an intermediate config change to `limits.maxReplyChars`, or a retry where the original message was already truncated, can compute a different `auto-*` baseId and insert duplicate bubbles, defeating the stated goal of network-retry idempotency. Consider generating the autoSeed…

### `src/router.ts`

- [x] **99–100 · bug** — Router.ask calls `this.checkRate(fromAgent.id, ...)` even for human workspace follow-ups. The new workspace messages endpoint funnels every human message through `router.ask` with `fromAgent = human`; the default `humanMentionRatePerMin` is 30, so the 31st follow-up in a minute is rejected with a 429. The code below explicitly exempts human follow-ups from hop limits for the same reason, so the rate limiter should likewise bypass (or use a separate generous limit for) human workspace messages; otherwise high-freque…
- [x] **122–123 · bug** — Human workspace follow-ups are exempted from the hop limit here, but `router.ask` still calls `checkRate(fromAgent.id, { humanMention: input.humanMention === true })` before this block. `/v1/workspaces/:id/messages` does not pass `humanMention`, so a human's rapid follow-ups in a workspace are still capped by `ratePerMin` (default 10/min) and start returning 429 after ~10 messages. If workspace follow-ups are meant to be human-driven (as the hop exemption assumes), set `humanMention: true` in the workspace message …

### `src/session-extract.ts`

- [x] **77–77 · bug** — Inconsistent resume flag for `dsh`: the headless path (`buildHeadlessResumeArgs`) and `defaultWakeSpec` use `--session-id <id>`, while the interactive spec emits `--resume <id>`. For the pi-derived dsh CLI `--resume` is a boolean flag that opens the session picker and `--session-id` is what selects an exact session (see `vendor/pi/packages/coding-agent/src/cli/args.ts`), so the id would be consumed as a positional prompt and the generated `/resume` command would start a new session instead of resuming. Align with t…
- [x] **75–78 · bug** — The default DSH wake spec uses args ['--profile','headless','--json','-'] with stdinPrompt:true (the '-' is the stdin marker). buildInteractiveResumeSpec builds ['--profile','tui','--resume',sessionId] but omits the '-' stdin marker. If the DSH TUI resume expects the prompt/handoff via stdin (as the headless default does), the interactive session will start without the captured context. Either include '-' and ensure handoffText is fed to stdin, or document/encode that TUI resume does not read stdin.
- [x] **39–47 · bug** — `buildHeadlessResumeArgs` removes `--session-id` but leaves the trailing `-` stdin marker in DSH resume arguments (the plan's own test fixture expects it). Router passes these args to `waker.run` with stdinPrompt still enabled, so on continuation turns DSH may see `-` twice/consume the prompt as a filename and the resumed turn fails or ignores the new question. Either drop `-` whenever injecting `--session-id` for a headless resume, or explicitly document/test that the runtime accepts both; current behavior is inte…

### `src/store.ts`

- [x] **246–246 · bug** — The cross-source fingerprint query only looks at the 6 most recently written rows, but ledger messages carry their original transcript timestamps. If a thread has more than 6 newer hub/mcp messages, a duplicate older ledger message falls outside this window and is inserted as a double bubble. Use a thread-wide (or time-bounded but explicit) lookup keyed on sender/type/text, or avoid cross-source dedup by relying on stable external IDs.
- [x] **255–255 · bug** — `insertSyncedMessage` fires `onMessageInserted` for ledger-synced answers. The hook enqueues connector replies via `enqueueMessageReply` for any bound `reply_ref` thread and without checking `m.source`, so replayed transcript answers can be resent to third-party connectors. Skip connector outbox for `source === 'ledger-sync'` (and arguably all synced sources) before enqueueing.
- [x] **105–105 · bug** — The constructor deliberately retries the schema DDL up to 20 times on `database is locked` because `busy_timeout` does not cover `PRAGMA journal_mode = WAL` / schema header writes (see the comment above). `ensureSyncSchema()` now runs `ALTER TABLE` + `CREATE UNIQUE INDEX` after that loop with no retry, so two Hubs starting concurrently against an existing old `hub.db` can still hit `database is locked` here and abort startup. Run it inside the retry loop (or wrap it in the same lock retry).
- [x] **248–248 · bug** — De-duplication is one-directional: it only runs for sync-channel inserts (`insertSyncedMessage`), while the Hub's own `insertMessage` has no symmetric check. A ledger tick can ingest the assistant record before `router.finishConsult` writes the Hub answer (the 2.5s timer may fire while the CLI is still finishing, and transcripts are flushed before process exit); the ledger row is inserted, then the Hub answer is inserted unconditionally and the thread shows a double bubble. Extract the normalized-text check into a …

### `src/transcript-sync.ts`

- [x] **29–33 · bug** — `zstdDecompress` throws whenever `zlib.zstdDecompressSync` is unavailable, and `syncThreadNow` lets that error propagate on every DSH tick. The `POST /v1/threads/:id/sync-turn` handler calls `syncThreadNow` without a local try/catch, so an unsupported runtime turns a manual pull into an HTTP 500. Prefer returning `{ inserted: 0, matched: true }` (or an explicit degraded flag) when zstd is unavailable, or guard at the call site.
- [x] **141–145 · bug** — For a DSH transcript whose bytes change without any `seq` greater than the stored cursor, `nextCursor` stays `null`, so `updateCursor` is never called. `statCache` is then set using the old cursor, which means every sync tick re-decompresses and re-parses the whole transcript forever. Return the updated signature/cursor (or compute it from `maxSeq`) whenever a file was read, even if no new rows were inserted.
- [x] **258–260 · bug** — `HUB_FRAME_RE` drops any user record containing strings such as `<system-reminder>` or `Hub 已通过 --resume`, while `maxSeq`/`pos` still advances past that record. A genuine human message that merely quotes those strings is silently lost and cannot be recovered by a later sync. Match only records that are actually Hub-frame wrappers (anchor to the start of the body, or use a structured marker) before skipping.
- [x] **134–140 · maintainability** — `syncThreadNow` probes candidate paths, then falls back to a full `readdirSync` of the sessions root plus `existsSync` per directory×id on every tick; DSH sync also decompresses the whole transcript whenever bytes change. The `statCache` short-circuit is only checked after all of this discovery work. Cache the resolved transcript path per thread (and key the stat cache by it) so unchanged threads skip the directory scans entirely.
- [x] **139–145 · bug** — `syncThreadNow` computes `sig` from `thread.syncCursor` (the value loaded before syncing) and never updates it when a sync inserts messages or advances the cursor. The stored `statCache` value is written with the new cursor, so the next tick's signature (built from the refreshed thread cursor) will never match the cached one; the file is stat'd, decompressed and reparsed again. Recompute the signature using the post-sync cursor from `store.getThread` after `updateCursor`.
- [x] **190–200 · maintainability** — The DSH fallback scans the entire sessions directory (`readdirSync`) and the Claude fallback scans every projects root on every sync tick; the `statCache` short-circuit only happens after this discovery work. With many threads and large home directories this repeated directory traversal can dominate the 2.5s sync loop. Cache the resolved path per thread and reuse it before falling back to discovery.
- [x] **218–227 · maintainability** — The Claude/Qoder fallback repeats the same full directory scan for each of the three roots on every sync tick. Reuse a cached resolved path per thread, or at least skip this fallback when a cached path still exists.
- [x] **337–340 · maintainability** — Same placeholder error as the method-entry guard, plus an extra `getThread` round-trip on every cursor advance. If this branch ever fires, every 2.5s tick logs an error and `POST /v1/threads/:id/sync-turn` (which calls `syncThreadNow` without a try/catch) becomes an HTTP 500 while `syncCursor` stays stale forever. `Store.updateThread` now persists `syncCursor` unconditionally, so the read-back + throw is dead failure handling; remove it (or downgrade to a warn log).
- [x] **304–304 · bug** — When the transcript is truncated/rotated (`rotated` or `rawFromOffset > buf.length`) the code re-reads from offset 0, but records without `uuid` get an offset-based `externalId` (`off:<lineStart>:<hash>`). After a re-read those byte offsets map to different keys, and `insertSyncedMessage` only de-dupes across *different* sources, so every previously synced uuid-less record is inserted again as a duplicate. Use a re-read-stable anchor (record timestamp + content hash) instead of the byte offset.

### `src/waker.ts`

- [x] **378–380 · bug** — The two `else if` branches for Codex-style JSONL (`response_item` / `assistant` with `payload.content`) will never execute for a line whose top-level `result` or `text` is a string, because those checks come first and consume the line. If the goal is to parse assistant text from the nested `payload` shape, these structured branches must be evaluated before the generic `result`/`text` fallback (or the generic checks must skip lines that have a structured payload).

### `web/app/App.jsx`

- [x] **324–325 · bug** — `find` returns the first thread with a handoff marker, but `listWorkspaceThreads` is ordered by `created_at DESC`, not by `handoffAt`. When multiple threads have been handed off, this picks the most-recently-created thread rather than the latest handoff, so both `handedOffAgent` (hint text) and `sendWorkspaceMessage` (which routes `to: handoff.toAgent`) can select the wrong agent. Consider selecting by newest `handoffAt`.
- [x] **241–241 · bug** — `resumeProbeSig` is built by `JSON.stringify(...).join('|')` and then recovered by splitting on `'|'`. `JSON.stringify` does not escape `'|'`, so if any value (agent id, thread id, sessionId, status) contains a pipe character the split produces malformed fragments and this unguarded `JSON.parse` throws synchronously inside the effect, which can break the component. Safer to derive the agent-id list from an array directly (or keep it alongside the signature) rather than re-parsing a delimited JSON string.

## 使用建议

1. 先按文件聚簇处理，避免同一处修完又被另一条意见打回。
2. 优先处理 `bug` / `security`；`performance` / `maintainability` 放后。
3. 每次 backlog 清理后，只跑受影响 smoke + verify，不作为全量 OCR 循环入口。

## 处理状态（2026-12-18）

已处理 43/43。

- `scripts/quorum-smoke.mjs:72` — 新增 no-CLI 独立进程用例，验证桌面 Agent 保持 manual/dispatchable=false。
- `shell/src/main/dsh-focus-bridge.ts:0` — client 不再内嵌共享 token；host 签发 HttpOnly + SameSite=Strict 会话 Cookie，client 403 后 bootstrap 重试。
- `src/http.ts:1170` — `TranscriptSyncer` 对超过 16MB 的账本返回 `{deferred:true, reason:'ledger_too_large'}`，HTTP `/sync-turn` 不再同步解压超大文件，响应带 deferred 标志。
