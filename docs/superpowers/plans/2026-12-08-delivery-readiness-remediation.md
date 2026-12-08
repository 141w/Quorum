# Quorum 交付就绪度整改实施计划（2026-12-08）

> **For agentic workers:** 推荐按任务逐项实施与验证（可配合 `subagent-driven-development` 或 `executing-plans`），每完成一项勾选复选框并记录提交 hash 与真实运行态验证结果。
> **基线提交：** `7ed1ebf`（`docs: 2026-12-08 项目现状报告`）

**Goal:** 消除实机审计发现的全部 Blocker / High 缺陷（进程泄漏、版本分裂、安全边界绕过、React 前端核心交互与设置回退、独立 `Quorum.app` 自包含打包失效、静态 grep 假测试），将项目收敛到**可真实运行、可独立交付、可自动化验收**的状态。

**Architecture:** 覆盖四个协同子系统——Go 状态守护进程（`cmd/quorum-status/`）、Electron 桌面壳与打包链（`shell/`）、Node ESM Hub 后端与编排网关（`src/`）、React 19 + Astryx 前端（`web/app/` + `web/omb-data.js`），以**真实运行态 Electron 验收门禁**替代静态文本 grep。

**Tech Stack:** Node.js >= 22.19 (ESM, TypeScript 5.6)、Go (`quorum-status`)、Electron 44.7、React 19 + `@astryxdesign/core` 0.7.16 + esbuild。

## Global Constraints

- **验收纪律**：不再以 `readFileSync().includes()` 静态 grep 作为功能或安全修复的验收证据；每项修复必须附**真实运行态测试**或实机复测输出。
- **打包纪律**：Phase 3 验收阶段仅生成 `.app`（`SKIP_DMG=1`）并实机脱离仓库验证，**不生成 DMG、不动 `/Applications`**，待最终验收通过后再封版出盘。
- **Astryx 与 UI 纪律**：遵循仓库根目录 `AGENTS.md`；中文 UI 文案；颜色与圆角走 token，不再引入未定义 CSS 变量或明暗皮肤失效样式。
- **进程卫生**：任何测试脚本或 Electron 启动路径退出后，本机不得残留孤儿 `quorum-status` 进程。

## 明确不做（本轮边界）

- Apple Developer ID 正式签名与 Notarization（本轮维持 ad-hoc 签名）；
- Windows / Linux 跨平台支持（保持 macOS only）；
- 将全部 `web/app/` 487 条 Astryx purity 告警一次性重写为纯无自定义 CSS 架构（本轮优先修复功能/视觉/可访问性/Token 实质缺陷与 `<LayerProvider>` / `ErrorBoundary`）。

---

## 总览表（4 阶段 · 14 任务）

| 阶段 | 任务 | 严重级 | 核心目标 | 主要涉及文件 |
| :--- | :--- | :--- | :--- | :--- |
| **Phase 1 止血** | **T1** | Blocker | 根治 `quorum-status` 孤儿泄漏、双 `stop()` 竞态、离线卡死与 Go 插件宿主缺陷 | `cmd/quorum-status/*`, `shell/src/main/status-client.ts`, `shell/src/main/index.ts` |
| **Phase 1 止血** | **T2** | Blocker | 统一版本基线到 `0.3.0`，Hub `/` 切到 `app.html`，修 `doctor` 缺陷 | `src/config.ts`, `src/mcp-tools.ts`, `src/http.ts`, `src/doctor.ts`, `shell/src/preload/index.ts`, `shell/src/main/window.ts` |
| **Phase 1 止血** | **T3** | Blocker | 封死 `$ENV`、`/mcp`、`WebPaneHost`、`ipc.ts`、`mcp-url-guard` 与原子写安全漏洞 | `shell/src/main/{hub-client,index,web-pane,window,ipc}.ts`, `src/{http,mcp-tools,quorum,config}.ts`, `scripts/mcp-url-guard.mjs` |
| **Phase 1 止血** | **T4** | High | 修 `router.ask` 429 孤儿线程、群聊路由边界、桌面 Agent `wakeMode`、Merkle 奇数批次 | `src/{router,quorum,http,audit-merkle,waker,plugins}.ts` |
| **Phase 2 体验** | **T5** | Blocker | 修 5 秒滚底/DOM 销毁、`getHosts` 轮询风暴、`@Quorum`/取消/超 12 线程/未读数 | `web/app/{useOmb,ChatView,App}.jsx`, `web/omb-data.js` |
| **Phase 2 体验** | **T6** | Blocker | 修 Provider ID 锁死、凭据串用/状态错显、DSH 元数据 UI、`statusTone`、引导页 | `web/app/{SettingsView,App,Onboarding,PluginMarketView}.jsx`, `src/http.ts` |
| **Phase 2 体验** | **T7** | Blocker | 补齐 React 迁移丢失的 F1/F11/F25/F28 设置项与侧栏 rail 体验 | `web/app/{SettingsView,App,Sidebar}.jsx` |
| **Phase 2 体验** | **T8** | Blocker | 修重启恢复视图、`NativeView` 错误 Banner、窗口/侧栏缩放同步与 `DesktopPaneHost` 竞态 | `web/app/{App,NativeView}.jsx`, `web/omb-data.js`, `shell/src/main/{desktop-pane,web-pane}.ts` |
| **Phase 2 体验** | **T9** | High | 接入 `<LayerProvider>` / `ErrorBoundary`、修浅深主题/图标、自动化构建缓存戳 | `web/app/{main,App,AgentHud,Sidebar,bridge,styles.css,PluginMarketView}.*`, `web/app.html`, `scripts/build-web.mjs` |
| **Phase 3 打包** | **T10** | Blocker | 修 `Quorum.app` 漏打 `quorum-status`、Node 插件弹窗死循环、插件 CLI 入口、Hub 全量传递依赖与瘦身 | `shell/scripts/{package-app,hub-bundle}.cjs`, `shell/src/main/{ipc,plugin-meta}.ts`, `cmd/quorum-status/status/plugin_host.go`, `src/{config,quorum}.ts` |
| **Phase 3 打包** | **T11** | Blocker | 修复 GitHub Actions CI（补 Go 环境与根 `npm run build`） | `.github/workflows/verify.yml` |
| **Phase 4 门禁** | **T12** | Blocker | 将 `omb-accept.cjs` 升级为真实 React `web/app.html` Electron 验收门禁并清理死 `runSelfTest` | `shell/scripts/omb-accept.cjs`, `shell/package.json`, `shell/src/main/index.ts`, `shell/scripts/*` |
| **Phase 4 门禁** | **T13** | High | 用真实运行态测试替换静态 grep 假测试，补齐路由/安全/Merkle 覆盖 | `shell/scripts/env-guard-smoke.cjs`, `scripts/{quorum-smoke,service-smoke,e2e,real-ask}.mjs`, `package.json` |
| **Phase 4 门禁** | **T14** | Medium | 消解文档自相矛盾、清理工作区脏目录、实机全量验收并重写诚实状态报告 | `README.md`, `docs/{README,GROUP-MESSAGE-ROUTING,DSH-PROVIDER-ALIGNMENT,NOTIFICATION-DESIGN,STATUS-*}.md` |

---

## Phase 1 — 止血：进程稳定性、安全边界与后端基线

### T1：根治 `quorum-status` 孤儿泄漏、双 `stop()` 竞态与 Go 插件宿主缺陷

**现状问题：**
1. 实机同时运行 5 个 `quorum-status-darwin-arm64`（4 个 `PPID=1` 孤儿占住 `7677..7680`，11 个端口已消耗 5 个）。
2. `cmd/quorum-status/main.go:59` 无父进程存活检测；`shell/src/main/status-client.ts:225` 使用 `stdio: ['ignore', 'ignore', 'pipe']`。
3. `shell/src/main/index.ts:128-146` 在 `window-all-closed` 未 `await` `status.stop()` 即调 `app.quit()` 触发二次 `stop()`；`status-client.ts:146-158` 第一次清空 `this.child = null`，第二次跳过 `terminate`，且 `spawnOnce()` (`status-client.ts:262`) 在 `this.closed` 时不等待 `exitPromise`。
4. `cmd/quorum-status/server/http.go:88-103` SSE `handleEvents` 不监听服务 `ctx.Done()`，导致 `srv.Shutdown(3s)` 每次卡满 3 秒，随后 `defer host.Close()` 超出 Electron 3 秒强杀窗口。
5. `status-client.ts:248-263` 在 `waitReady` 超时或 `streamEvents` 抛错后直接 `await exitPromise` 却未先杀子进程，永久卡死离线。
6. Go 插件宿主三处 bug：`plugin_engines.go:102-105` `case "":` 未 fallthrough 导致精确版本匹配恒 `false`；`plugin_manifest.go:498,511-524` `permissions.fs` 为空时跳过路径校验且未 `EvalSymlinks`；`probe.go:124` 与 `registry_opencode.go:68` 的 `sqlite3` 无超时；`plugin_manifest.go:395-445` 未检查 `locked.Disabled`；`plugin_host.go:106-112` 冲突记录记错 ID；`main.go:148-153` `AfterFunc` 与 `ticker` 并发 `refresh()` 可能乱序写快照。

**实施方案：**
1. **Go 守护进程父进程感知与秒级退出**：
   - `cmd/quorum-status/main.go`：增加 `--watch-stdin`（或默认监听 stdin EOF：在检测到 stdin 为 pipe 时读到 EOF 即 `cancel()`），同时辅以 2 秒 `os.Getppid() == 1` 兜底检查（排除 `--standalone` / 显式独立运行场景）。
   - `cmd/quorum-status/server/http.go`：向 `server.New` 传入服务 `ctx`；`handleEvents` 的 `select` 增加 `case <-s.ctx.Done(): return`，并在 `Engine` 提供关闭通知，确保 `srv.Shutdown` 在 <200ms 返回。
   - `cmd/quorum-status/main.go`：把 `refreshLoop` 的防抖改为在同一个 goroutine 内用 `time.Timer` 通道触发，消除 `AfterFunc` 并发乱序。
2. **Go 插件宿主修复**：
   - `cmd/quorum-status/status/plugin_engines.go:102`：`case "", "=":` 合并。
   - `cmd/quorum-status/status/plugin_manifest.go`：禁止 `permissions.fs` 为空时放行任何 probe 路径；`resolveProbePath` 对父目录/目标做 `filepath.EvalSymlinks` 再做前缀 containment 校验；加载锁文件时跳过 `locked.Disabled == true`。
   - `cmd/quorum-status/status/probe.go` & `registry_opencode.go`：使用 `exec.CommandContext` + `2 * time.Second` 超时。
   - `cmd/quorum-status/status/plugin_host.go:106-112`：冲突时在 `h.disabled` 记录被淘汰的插件 ID 及原因。
3. **Electron `StatusClient` 与生命周期修复**：
   - `shell/src/main/status-client.ts`：
     - `spawn(..., { env, stdio: ['pipe', 'ignore', 'pipe'] })` 保持 stdin pipe 打开，主进程崩溃或被 `SIGKILL` 时内核自动关闭写端触发 Go 自杀。
     - 将 `stop()` 改为单飞幂等（缓存 `private stopPromise: Promise<void> | null`），所有重入调用共用同一个 Promise；在 `terminate(child)` 完成后再清空 `this.child`。
     - `spawnOnce()` 在 `waitReady` 返回 `false` 或 `streamEvents` 抛错且子进程仍在跑时，在 `finally` 中显式 `await terminate(child)` 后再返回，防止 `supervise()` 永久挂起。
   - `shell/src/main/index.ts`：`window-all-closed` 不再提前发不等待的 `void status?.stop()`，统一由 `before-quit` 串行 `await status?.stop()`；`app.exit` 前确保清理完成。
4. **清理本机历史孤儿进程**（见文末附录命令）。

**验收标准：**
- `cd cmd/quorum-status && go test ./...` 全过（新增精确 semver、空 `permissions.fs` 拒绝、stdin EOF 退出、SSE 收到 SIGTERM <1s 退出单测）。
- `npm run build:status && npm --prefix shell run status-smoke` 全过，且新增「`SIGKILL` 父进程后 Go 子进程 2 秒内自退」「重复 `stop()` 不泄漏」「`waitReady` 失败自动杀进程重试」断言。
- 实机 `ps aux | grep quorum-status | grep -v grep` 仅剩 1 个存活子进程（关掉 Electron 后为 0）。

- [ ] 实现 Go 侧 parent-death watchdog、SSE ctx 关闭与插件宿主修复 + Go 单测
- [ ] 实现 Electron `StatusClient` 幂等 `stop()`、`pipe` stdin 与 `spawnOnce` 清理 + `status-smoke` 断言
- [ ] 清理本机 4 个僵尸 `quorum-status` 进程并实机验证启停 0 残留
- [ ] 提交本任务改动

---

### T2：统一版本基线到 `0.3.0`、Hub `/` 切换 `app.html` 与 `doctor` 修复

**现状问题：**
1. `src/config.ts:13` `HUB_VERSION = '0.2.0'`、`src/mcp-tools.ts:195` 硬编码 `'0.2.0'`、`shell/src/preload/index.ts:12` 硬编码 `'0.1.0'`，与 `package.json` / `shell/package.json` / `quorum-status`（`0.3.0`）分裂，直接破坏插件 `engines.quorum` 校验。
2. `shell/src/main/window.ts:18` 窗口标题仍为 `'Agent Hub Shell'`。
3. `src/http.ts:1279-1284` Hub HTTP `/` 与 SPA fallback 仍返回废弃的 `web/omb.html`。
4. `src/doctor.ts:84-87` 调用 `loadConfig(home)` 在空 home 下自动创建 `0644` 权限的 `hub.json` 后又报「尚未创建」；`src/doctor.ts:162` 在缺少 `--provider` 时 `args[-1 + 1]` 误读 `args[0]`。

**实施方案：**
1. `src/config.ts`：更新 `HUB_VERSION = '0.3.0'`（或从同级 `package.json` 读取并回落 `'0.3.0'`）；`src/mcp-tools.ts:195` 改为引用 `HUB_VERSION`；`shell/src/preload/index.ts:12` 更新为 `'0.3.0'`；`shell/src/main/window.ts:18` 改为 `'Quorum'`。
2. `src/http.ts:1279-1284`：根路径 `/` 与回退改为返回 `app.html`。
3. `src/doctor.ts`：先 `existsSync(configPath(home))` 判断再读配置，不触发写入副作用；修复 `--provider` 索引判断（`const idx = args.indexOf('--provider'); const prov = idx >= 0 ? args[idx + 1] : undefined;`）。

**验收标准：**
- `grep -rn "0\.2\.0" src/ shell/src/` 不再出现运行态版本号。
- `node dist/main.js doctor` 输出 `v0.3.0`，在全新临时空 home 执行 `doctor` 后不创建 `hub.json`。
- `curl -s http://127.0.0.1:7676/v1/health` 返回 `"version":"0.3.0"`，`GET /` 返回 `app.html`。

- [ ] 统一版本号与窗口标题，更新 Hub `/` 入口
- [ ] 修复 `src/doctor.ts` 空目录写副作用与 `--provider` 索引越界并补测试
- [ ] 验证构建与 `doctor` 输出后提交

---

### T3：封死 `$ENV`、`/mcp`、`WebPaneHost`、`ipc.ts`、`mcp-url-guard` 与原子写安全边界

**现状问题：**
1. **`$ENV` 外发绕过**（`shell/src/main/hub-client.ts:318-355`）：未把 `$VAR` 绑定到对应 provider 的 `baseUrl`，且允许 `http://127.0.0.1` / `169.254.169.254` / 302 重定向；渲染进程还可调 `saveQuorumModel` 写入 `apiKeyEnv: 'AGENT_HUB_TOKEN'` 后立即调 `fetchUpstreamModels` 窃取主进程任意环境变量。同时 Electron 未加载 `<home>/env`，Finder 启动下合法环境变量也读不到。
2. **`POST /mcp` 越权**（`src/mcp-tools.ts:156-165`、`src/http.ts:140-158`）：`pending_request` 静态只校验 `cap: 'read'`，允许只读 Token 调 `action: 'respond'`；`delegate_task` / `thread_send` 未校验 `auth.sessionClaims?.thread`。
3. **`WebPaneHost` & 主窗口边界**（`shell/src/main/web-pane.ts:135-156,313-315`、`shell/src/main/window.ts:36-43`）：`will-navigate` / `setWindowOpenHandler` 未复用 `isBlockedHost()` 且允许降级 `http://`；`isBlockedHost()` 未剥离 IPv6 方括号 `[...]`（漏掉 `[fe80::1]`、`[fc00::1]`、`[::ffff:127.0.0.1]`、`[::]`）；主窗口无导航与弹窗限制。
4. **`ipc.ts` 边界**（`shell/src/main/ipc.ts:82-151`）：`shell:plugin-install` 正则允许 `-` 开头参数注入 CLI flag 且无超时/并发/输出上限；`shell:plugin-screenshot` 无 SSRF 校验且缓存命中返回非法 `data:image/*`。
5. **`mcp-url-guard.mjs:140,154`**：无 `id` 的通知帧 `tools/call` 绕过 `judge()` 直接转发，非 JSON 原样转发。
6. **原子写与权限窗**（`src/quorum.ts:1098,1221,1300`、`src/config.ts:234,338`、`src/quorum.ts:352,1307,1451`）：`writeQuorumModelSetup` 与 `deleteQuorumProvider` 仍是裸 `writeFileSync`；临时文件以默认 `0644` 落盘后再 `chmod`；`agentDir` 默认值在 `pi` 与 `pi-quorum` 之间漂移。
7. **HTTP 健壮性**（`src/http.ts:321-327,1074-1093,1257-1267`）：`readJson` 无请求体大小上限；`/v1/tasks/:id/{cancel,output,pending}` 未校验 `req.method === 'POST'`；`/v1/plugins/revocations/stream` 定时器写 SSE 未检查连接存活。

**实施方案：**
1. **重构 `fetchUpstreamModels` 信任边界**：
   - `shell/src/main/index.ts` 启动时调用与 Hub 一致的 `<home>/env`（`0600`）加载逻辑（仅注入尚未设置的键或白名单 env map，不覆盖系统关键变量）。
   - `hub-client.ts`：`fetchUpstreamModels` 增加可选 `providerId`（或强制把 `$VAR` 仅绑定到**同时满足该 provider 已登记 `apiKeyEnv === VAR` 且 `baseUrl` origin+path 前缀一致**的目标）；禁止向 `isBlockedHost`（环回/私网/link-local，除非显式允许 `localhost` 网关且拒绝元数据网段 `169.254.169.254`）以外的非预期重定向发送 `Authorization` 头（`redirect: 'manual'` 校验跳转同源）；对 `apiKeyEnv` 增加敏感变量名黑名单（如 `AGENT_HUB_TOKEN`、`QUORUM_*`、`AWS_*`、`GH_TOKEN`、`GITHUB_TOKEN` 等系统/宿主机密钥，或仅允许 `<home>/env` 与明确声明的 provider 变量）。
2. **收紧 `/mcp` 鉴权**：
   - `src/http.ts:140-158`：当工具为 `pending_request` 且 `args.action === 'respond'` 时强制校验 `requireCap(auth, 'submit')`；当工具为 `delegate_task` 或 `thread_send` 且存在 `auth.sessionClaims?.thread` 时强制校验线程归属与 REST 路由一致。
3. **加固 `WebPaneHost`、主窗口、`ipc.ts` 与 `mcp-url-guard`**：
   - `web-pane.ts`：抽取归一化 `stripIpv6Brackets(host)`，封锁 `[::]`, `[::1]`, `[fe80:...]`, `[fc..]`/`[fd..]`, `[::ffff:127.0.0.1]` 等全部回环/私网/链路本地地址；`will-navigate` 与 `setWindowOpenHandler` 一律要求 `https:` 且 `!isBlockedHost(host)`。
   - `window.ts`：为主 `BrowserWindow` 加上 `will-navigate`（仅放行本应用 `file://` / 同源）与 `setWindowOpenHandler`（一律 `deny`，外链交由经过协议校验的 `shell.openExternal`）。
   - `ipc.ts`：`shell:plugin-install` 校验 `/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/` 并禁止 `..`，`spawn` 传 `--` 分隔符，限制并发（单飞）、超时（60s）与输出缓冲区上限（256KB），退出时清理子进程；`shell:plugin-screenshot` 复用 `isBlockedHost` + `redirect: 'error'`，缓存落盘同时保存真实 MIME（或按文件头魔数还原 `image/png`/`image/webp`/`image/jpeg`）。
   - `scripts/mcp-url-guard.mjs`：对任意 `msg.method === 'tools/call'`（无论是否有 `id`）都走 `judge()`；非合法 JSON 拒绝转发并记日志。
4. **统一 `0600` 原子写与 HTTP 边界**：
   - `src/quorum.ts`：`writeQuorumModelSetup` 与 `deleteQuorumProvider` 全部改走 `persistModelsFile`；`persistModelsFile` 与 `src/config.ts:writeConfigFile`、`loadConfig` 首次写入全部使用 `writeFileSync(tmp, data, { mode: 0o600 })` + `renameSync`；所有 `agentDir` 默认值统一抽取常量/函数返回 `join(cfg.home, 'pi')`。
   - `src/http.ts`：`readJson` 限制最大 2MB（超限返回 413）；`/v1/tasks/:id/{cancel,output,pending}` 校验 `req.method === 'POST'`；SSE 定时器检查 `res.writableEnded || res.destroyed` 并 `try/catch` 自动清理。

**验收标准：**
- 运行态安全测试（不靠 grep）验证：跨 host `$ENV` 窃取被拒、自注册 `$AGENT_HUB_TOKEN` 外发被拒、`<home>/env` 下合法 provider 探测成功、只读 `/mcp` token 调 `pending_request(respond)` 返回 403、线程绑定 token 跨线程调 `thread_send` 返回 403、`WebPaneHost` 拒绝 `[fe80::1]` 与 `http://127.0.0.1`、`ipc` 拒绝 `--home` 注入、`readJson` 超 2MB 返回 413。

- [ ] 修复 `$ENV` 信任边界并接入 Electron `<home>/env` 加载
- [ ] 修复 `/mcp` 权限越权、`WebPaneHost`/主窗口/`ipc.ts`/`mcp-url-guard` 边界
- [ ] 统一 `0600` 原子写、`agentDir` 默认值与 `src/http.ts` 请求体/方法/SSE 守卫
- [ ] 补齐运行态安全测试并提交

---

### T4：修复后端状态机、群聊路由、桌面 Agent 注册与 Merkle 奇数批次缺陷

**现状问题：**
1. `src/router.ts:110-152`：在 `checkRate` / 预算校验之前先落库 `submitted` 线程并发「会诊中…」占位，触发 429 后线程永久僵死、无法删除，并反复触发巡检。
2. `src/router.ts:188-204`：`finishConsult` 先判 `res.timedOut` 再判 `latest.status === 'canceled'`，超时竞态会覆盖取消态；取消 `@mention` 会诊后 `src/quorum.ts:227-234` 往群聊贴 `[<id> 没有返回内容：canceled]`。
3. `src/router.ts:321`：`postGroupMessage` 发出的 `group.message` 事件缺少 `threadId`，SSE 客户端无法即时渲染「会诊详情」。
4. `src/quorum.ts` 群聊路由缺陷：
   - `:247` `quorum.enabled === false` 时连 `@成员` 也被静默丢弃；`:211` 无 quorum agent 时直接静默返回。
   - `:1539-1563` `@claude(?![\w-])` 对 `"@Claude Code"` 同时命中 `claude` 与 `claude-code`，且误命中 `user@claude.com`；`stripMentionPrefix` (`:1567-1575`) 缺 `aliases`、缺词边界且多 `@` 留残余前缀。
   - `:263-266` 同时 `@成员 @Quorum` 时丢弃 `@Quorum`；`@manual-member` 静默无反馈。
   - `:485-500` 防抖新事件会覆盖待跑的 `reason='mention'`，丢失独立配额与必回兜底。
   - `:389-408,453-460` `@Quorum` 调用 LLM 失败时群聊完全静默。
5. **桌面 Agent 误注册为 `consult`**：`~/.agent-hub/hub.json` 中 `dsh-desktop` 被注册为 `wakeMode: 'consult', dispatchable: true, wake.command: ''`，在群聊 `@DSH Desktop` 必报错。
6. **Provider / 配置细节 bug**：
   - `src/http.ts:644,674` 新建 provider 传空 `providerId: ""` 时覆盖 `'hub'` 并在 `hub.json` 写 `provider: ""`。
   - `src/quorum.ts:521` `prepareAgent` 未在 `provider` 为空时默认回落 `PI_HUB_PROVIDER`；`quorum.model: ''` 且 `models.json` 已有有效模型时导致 UI/doctor 持续报未配置。
   - `src/quorum.ts:1165-1168` `apiKeyEnv` 优先级与文档/读路径相反；`:1185-1190` 传 `input: []` 无法清空模态。
   - `src/http.ts:961-1010` `factory-reset` 丢掉 `humanMentionRatePerMin`；`purge`/`factory-reset` 硬截断 1000 条线程且 `purge` 未先中止运行中任务。
7. `src/audit-merkle.ts:29-45`：奇数条审计批次末尾节点 `merkleProof` 漏推自哈希兄弟，`verifyMerkleProof` 返回 `false`。
8. `src/waker.ts:142`：`running` Map key 在 `maxConcurrentPerAgent > 1` 时可能冲突泄漏子进程；`src/plugins.ts:190-200` `removePlugin` 不兼容多版本 `installId`。

**实施方案：**
1. `src/router.ts`：将 `checkRate` 与预算检查移到建线程与 `onThreadCreated` 之前；`finishConsult` 在写任何终态前先检查 `latest.status === 'canceled'`；`postGroupMessage` 在事件 `detail` 中透传 `threadId`。
2. `src/quorum.ts`：
   - 拆离人类 `@成员` 派发与 `quorum.enabled` 开关（即使关闭群主自动巡检，人类显式 `@成员` 仍可直达执行）；对 `@manual` 成员给出可读提示（如「该 Agent 为手动模式/桌面应用，不支持自动会诊派发」）。
   - 修复 `mentionedMembers`：匹配前要求 `@` 前是行首或空白（排除 `user@claude.com`），按名字长度降序匹配并用已命中区间掩码防止 `@Claude Code` 重复触发 `@claude`；`stripMentionPrefix` 纳入 `aliases`、加词边界并循环剥离句首全部命中提及。
   - 同时 `@成员 @Quorum` 时两者均触发；防抖队列若已有 `reason='mention'` 不被普通 `group-message`/`timeout` 降级覆盖；`reason='mention'` 调用模型失败时往群聊发一条可读错误提示；被用户取消的 `@mention` 回帖明确写「已取消本次会诊」而非 `[id 没有返回内容：canceled]`。
   - 修复 `src/http.ts:644,674`：拒绝空 `providerId` 或在写 `hub.json` 时使用 `setup.providerId`（实际生效 ID）；对齐 `apiKey` 优先于 `apiKeyEnv` 语义、支持显式 `input: []` 清空模态；若 `cfg.quorum.model` 为空但 `models.json` 默认 provider 仅有/有首选模型时，明确自动同步或在 `saveQuorumModel` 时确保落盘一致。
3. 桌面应用注册校验（`src/http.ts` `POST /v1/agents`）：若 `wake.command` 为空（如 `dsh-desktop`），自动归正 `wakeMode: 'manual'`、`dispatchable: false`；同时修正本机 `~/.agent-hub/hub.json` 中 `dsh-desktop` 记录。
4. 修复 `factory-reset` 保留 `humanMentionRatePerMin`、`purge` 先 `abortAll()` / 循环删清全部线程；修复 `audit-merkle.ts` 奇数末尾节点自哈希兄弟；修复 `waker.ts` 运行中句柄防覆盖与 `plugins.ts` `installId` 删除。

**验收标准：**
- 新增运行态单测覆盖全部上述边界并全绿；实机在 `hub.json` 校验 `dsh-desktop` 为 `manual`/`dispatchable:false`，`quorum.model` 不再显示未配置。

- [ ] 修复 `router.ts` 429 前置校验、取消竞态与 `group.message` `threadId` 透传
- [ ] 修复 `quorum.ts` 群聊路由 6 项边界与 Provider/模型写路径缺陷
- [ ] 修复桌面 Agent 注册校验、`purge`/`factory-reset`、`audit-merkle.ts`、`waker.ts`、`plugins.ts`
- [ ] 补齐测试并提交

---

## Phase 2 — 体验闭环：React 前端核心缺陷、原生面板与设置补齐

### T5：修复聊天流滚动/DOM 重绘、轮询风暴与群聊交互缺陷

**现状问题：**
1. `web/app/useOmb.js:15-33` 每 5 秒调 `refresh()` -> `loadAgents()` 触发 `web/omb-data.js:159` 高频调 `shell.getHosts()`（引发主进程 `AbortError` 日志风暴），且 `setMessages` 每次换新对象引用。
2. `web/app/ChatView.jsx:6-21, 61-64` 每次 `messages` 变化强制 `el.scrollTop = el.scrollHeight` 并通过 `replaceChildren` 重建所有气泡 DOM（每 5 秒强拉回底 + 清空选中文本）。
3. `web/app/useOmb.js:35-47` 缺请求序号，`loadThread` 慢响应会覆盖 `openGroup`；`refresh()` 未捕获异常也未订阅 `shell.onStatus`；`ChatView.jsx:246`「重连」按钮不清理 `error` 也不触发 `onRefresh()`。
4. `web/app/ChatView.jsx:67-125, 260-321`：`@` 菜单不含 `@Quorum`；`+` 菜单无外点/Esc 关闭；中段点「@ 提及 Agent」不加前置空格导致不弹菜单；代码块模板光标不在围栏内；`ArrowLeft`/`ArrowRight` 不刷新提及；textarea 不会自动增高；`Approval` 无防重提交且走 `send()` 而非 `replyThread(token.threadId)`。
5. `web/app/ChatView.jsx:56, 203-238` & `web/omb-data.js:162, 250, 281, 344`：群聊无快捷取消入口；点开 12 条以前的「会诊详情」后 `thread === null` 导致顶部 `×` 返回和取消按钮一起消失；`■ 急停` 漏判 `quorum.busy` 且无失败提示；`claude-main`/`dsh-main` 被误判为 `isUser` 靠右显示；Electron 断连时 `loadAgents()` 竟回落 6 个假 `MOCK_AGENTS`。
6. `web/app/App.jsx:180-194`：停留在群聊（`inGroup=true`）时收到新消息仍递增 `groupUnread` 且不刷新 `lastSeen`，切换视图瞬间误弹未读条。

**实施方案：**
1. `web/app/useOmb.js` & `web/omb-data.js`：
   - 拆分 `loadAgents()` 与 `getHosts()`：5 秒轮询只读 `statusSnapshot()`（不调 `getHosts`），仅首次或显式扫描才读 `getHosts`。
   - 为 `loadGroup` / `loadThread` 加单调递增值 `loadSeqRef` 丢弃过期响应；捕获 `refresh()` 错误并订阅 `shell.onStatus` 驱动 `error` Banner 与真实在线态。
   - 修复 `omb-data.js:250,281`：`isUser` 仅匹配 `m.from === 'human'`；有 `window.shell` 时绝不回落 `MOCK_AGENTS`（返回空列表并保留断连状态）。
   - `omb-data.js` 支持加载超过 12 条的历史线程元数据（或 `ChatView` 在 `view.kind === 'thread'` 时无论 `threads` 列表是否包含都始终渲染返回群聊按钮，并单独按 `view.id` 查询线程状态决定是否显示取消按钮）。
2. `web/app/ChatView.jsx`：
   - 改为仅当原本距底 ≤ 96px 时自动跟随，离开底部时显示 `#scrollBottom`「回到最新」胶囊按钮。
   - `Bubble` 用 `React.memo` 并以 `[token.type, token.text]` 为依赖，避免每 5 秒清空重建 DOM。
   - `@` 提及候选置顶加入 `Quorum`（`{ id: 'quorum', display_name: 'Quorum', runtime: 'quorum' }`）；修复 `+` 菜单外点与 `Escape` 关闭、中段插 `@` 自动补空格、代码块光标落中间、`onKeyUp` 同步光标提及、textarea 自动增高（上限 160px）、`Approval` 提交锁 + 调 `replyThread(token.threadId)`。
   - 群聊「会诊中…」占位气泡旁（或顶栏）提供进行中会诊的快捷取消入口；`■ 急停` 覆盖 `quorum?.state === 'busy'` 与进行中线程，补 `try/catch` + Toast + `onRefresh()`；「重连」按钮调用 `refreshConnection()` 后清理错误并 `onRefresh()`。
3. `web/app/App.jsx`：`inGroup` 额外要求 `omb.view.kind === 'group'`；`inGroup === true` 收到 `group.message` 时只更新 `writeLastSeen(Date.now())`，不递增 `groupUnread`。

**验收标准：**
- 停留在群聊上滚看历史消息 15 秒不被拉回底部，选中文本 15 秒不丢失。
- 壳日志运行 1 分钟无 `shell:getHosts` `AbortError` 刷屏。
- 输入 `@` 可选 `@Quorum`；点开第 13 条以前线程仍可点顶部 `×` 返回；群聊可直接取消进行中会诊。

- [ ] 优化 `useOmb.js` / `omb-data.js`（去 5s `getHosts` 轮询、防乱序、去壳内 Mock、修 `isUser`）
- [ ] 修复 `ChatView.jsx` 智能滚动、气泡稳定渲染、Composer、`@Quorum`、取消入口与 >12 线程返回
- [ ] 修复 `App.jsx` 未读数逻辑与「重连」联动并提交

---

### T6：修复设置页 Provider CRUD、DSH 元数据 UI、`statusTone` 与引导页缺陷

**现状问题：**
1. `web/app/SettingsView.jsx:518` `readOnly={providers.some((p) => p.id === providerId)}` 在新建 `hub-2` / `magpie-anthropic` 输入前缀瞬间锁死输入框。
2. `SettingsView.jsx:180, 226, 252-281, 490, 566`：跨提供商泄漏 `apiKeyMask`；`env` 提供商顶部误显示「凭据：未保存」与「未配置」；无「设为当前」按钮；已保存明文密钥时点「获取可用模型」传空 Key 报 401；`<datalist>` 选项重复；切 tab 不清旧 `status`。
3. `DSH-PROVIDER-ALIGNMENT.md` Step 1 的模型元数据 UI（`name` / `contextWindow` / `maxTokens` / `input` 模态）在 `SettingsView.jsx` 中完全未实现，且 `src/http.ts:623-635` 未在 `current` 返回 `modelDetails`。
4. `SettingsView.jsx:16-22` `statusTone()` 把「必须是非负数字」「环境变量名必须是…」「未检测到模型」误标为绿色成功；`Onboarding.jsx:212` 与 `PluginMarketView.jsx:115` 仍为无分色灰字。
5. `App.jsx:67-69, 265, 358` & `ChatView.jsx:48, 197, 232`：保存模型后顶栏模型胶囊不刷新；`onSettings` / `onOpenSettings` prop 名错配；`.head-pill` 是死按钮。
6. `Onboarding.jsx:81, 89, 107, 115, 162-166`：模型 `<select>` 不可手填（与提示文案矛盾）；不传 `candidate.runtime`；`setupSkipped` 写入后无消费者；完成后不刷新 `omb` 与 `model`。

**实施方案：**
1. `SettingsView.jsx`：
   - 新增显式 `editingProviderId` 状态：新建时为 `null`（ID 输入框始终可编辑），编辑已有 provider 时为 `provider.id`（ID 只读）；明文留空沿用校验仅看当前被编辑项的 `editingKeyMask`。
   - 顶部状态行同时识别 `apiKeyMask` 与 `currentApiKeyEnv`（显示 `已保存环境变量 $NAME`）；列表行对非 `active` 且已配置提供商增加「设为当前」按钮；保存后通过 `onModelSaved` 回调通知 `App.jsx` 立即刷新顶栏 `model`；`detectModels` 传入 `providerId` 使后端/主进程安全复用已存凭据；`<datalist>` 去重；切换 tab 清空 `status`。
   - **补齐 DSH Step 1 模型元数据 UI**：`src/http.ts:623-635` 在 `current` 中补上 `modelDetails`；`SettingsView.jsx` 在模型目录卡片/下拉展示每个模型的 `name`、`contextWindow`（如 `128K`）、`maxTokens` 与模态徽标（`text`/`image`），表单支持编辑/新增单模型元数据并随 `modelDetails` 提交保存。
   - 统一 `statusTone()`（覆盖 `必须|未检测|无效|非负|不合法|超时|拒绝` 等错误词），抽成共享工具供 `SettingsView`、`Onboarding`、`PluginMarketView` 共用，全部配 `role`/`aria-live`。
2. `App.jsx` & `ChatView.jsx`：统一 prop 名 `onOpenSettings`，将顶栏模型胶囊改为可点击按钮直达设置「模型」页，修正 `.head-pill` 行为（无动作则改非按钮或点击回群聊顶部）。
3. `Onboarding.jsx`：模型输入改为 `<input list="obModelOptions">` 支持手填 + 检测下拉；新增代理传 `runtime: candidate.runtime || candidate.id`；支持 `apiKeyEnv` 切换；`finishOnboarding()` 调用 `omb.refresh()` 并重新读取 `quorum.model`。

**验收标准：**
- 新建 ID 为 `hub-2` 的提供商全程输入顺畅不锁死；`env` 提供商顶部显示已配置环境变量；新增带 `name` / `contextWindow: 200000` / `input: ['text','image']` 的模型保存后重进设置页完整展示；非法限额输入显示红色 `role="alert"`；保存模型后聊天顶栏立即更新。

- [ ] 修复 `SettingsView.jsx` Provider CRUD 锁死/凭据串用/状态错显/设为当前与模型刷新联动
- [ ] 补齐 `src/http.ts` + `SettingsView.jsx` DSH Step 1 模型元数据展示与编辑
- [ ] 统一 `statusTone()` 到设置/引导/市场页，并修复 `Onboarding.jsx` 与 `ChatView.jsx` 顶栏交互并提交

---

### T7：补齐 React 迁移丢失的关键设置功能（F1 / F11 / F25 / F28）

**现状问题：**
1. **F11**：`SettingsView.jsx` 缺少 Quorum 开关（`quorum.enabled`）、运行模式（`auto` / `suggest`）、巡检/提及配额与别名配置入口。
2. **F28**：`SettingsView.jsx:462` 对已添加 Agent 仅显示静态「已添加」，无法从 UI 删除 Agent（调 `DELETE /v1/agents/:id`）。
3. **F1**：`SettingsView.jsx` 丢失选择性「清理历史数据」（`purgeHistory`），仅剩硬编码 `{keepAgents: false}` 的恢复出厂设置。
4. **F25 & 侧栏 Rail**：设置页缺少 `Escape` 关闭快捷键；缺少 `⌘B` 折叠快捷键；`Sidebar.jsx:60` 行内 `width: size` 压过 `.sidebar[data-state="rail"]` 的 `88px` 规则，`App.jsx:60` 重启丢弃 `<260px` 宽度，rail 态图标无 `title` 悬停说明。

**实施方案：**
1. `SettingsView.jsx`：
   - 在「模型」或「通用设置」中补齐 Quorum 群主开关（`enabled`）、模式（`auto`/`suggest`）与关键巡检参数读写（走 `shell.setQuorumConfig`）。
   - 「本机已探测的 Agent」卡片对已添加 Agent 增加「移除」按钮（二次确认后调 `shell.removeAgent(id)`，同步刷新列表与侧栏）。
   - 「通用设置」补回「清理历史数据」（勾选群聊消息/会诊线程/事件日志/界面偏好，走 `shell.purgeHistory`）以及恢复出厂的「保留已添加 Agent」开关。
   - 监听 `Escape` 关闭设置页（编辑表单展开时先取消表单，再关设置页）。
2. `App.jsx` & `Sidebar.jsx`：增加 `⌘B` 切换展开（280px）/ 窄栏（88px）；保存并恢复 rail 宽度；rail 态为每个 `.roster-row` 设置 `title`（显示名称 + 状态）并移除压制 `88px` 的行内宽度冲突。

**验收标准：**
- 设置页可开关 Quorum、可添加并删除 Agent（含 MCP 键卸载回执）、可选择性清理历史不影响配置、按 `Esc` 关闭设置、按 `⌘B` 切换 88px rail 并重启保留。

- [ ] 补齐 Quorum 配置、Agent 移除（F28）、历史数据清理（F1）与 `Escape` 关闭（F25）
- [ ] 修复 `⌘B`、rail 宽度持久化与悬停提示并提交

---

### T8：修复重启视图恢复、`NativeView` 错误 Banner、窗口缩放同步与 `DesktopPaneHost` 竞态

**现状问题：**
1. `web/app/App.jsx:145-158`：首帧 `omb.members` 为 `[]` 时即把 `restoredRef.current = true` 锁死，重启恢复上次 Agent 视图必败。
2. `web/app/NativeView.jsx:27-32` & `App.jsx:210,222` & `omb-data.js:474-475`：`route?.error` 永远为空，`openDesktopPane` 返回值与异常均被丢弃，`App.jsx` 未订阅 `onDesktopPaneState`/`onWebPaneState`，缺辅助功能权限时只显示「原生面板已贴合」空白槽位。
3. `web/app/App.jsx:196-263`：无 `ResizeObserver`/窗口 resize/侧栏拖拽 bounds 同步；`web-pane.ts:223-238` 放大窗口不跟随、`close()` 不清 `lastRect`、`open()` 在设 bounds 前就 `setVisible(true)`；`desktop-pane.ts:533-541` 窗口缩放只移位置不改宽高；`App.jsx:231` 未排除 `.group-unread-bar`；`closeNativeView` 未重置 `selected = 'quorum'`。
4. `shell/src/main/desktop-pane.ts:167-531`：无 generation 取消令牌导致快速切换/关闭后异步 `open` 回写脏状态；`position(activate)` 排队丢失 `activate=true`；`watchTick` 每 600ms 无并发守卫导致 `osascript` 堆积；`index.ts:101` 调 `close()` 未调 `dispose()` 泄漏 `screen` 监听；无 `did-start-loading` 关闭钩子导致 `Cmd+R` 后外窗失同步；提示文案仍写 `Agent Hub Shell / Electron`。

**实施方案：**
1. `web/app/App.jsx` & `NativeView.jsx` & `web/omb-data.js`：
   - 重启恢复仅在 `!omb.loading`（数据首次加载完成）后再判断并置 `restoredRef.current = true`。
   - 统一在 `openAgentNative` / `App.jsx` 捕获 `openDesktopPane` / `openTerminalPane` / `openWebPane` 返回的 `{ ok, error, needsAccessibility }` 与异常，并订阅 `onDesktopPaneState` / `onWebPaneState` 更新 `native.error`（缺权限时给出「请在 系统设置 → 隐私与安全性 → 辅助功能 中勾选 Quorum」明确文案与重试按钮）。
   - 在 `App.jsx` 为 `#nativeSlot` 挂 `ResizeObserver`（rAF 节流）并在 unmount/切换时取消未执行定时器；`keepPaneFront` 排除 `.group-unread-bar`；`closeNativeView` 同步 `setSelected('quorum')`。
2. `shell/src/main/desktop-pane.ts` & `web-pane.ts` & `index.ts`：
   - `DesktopPaneHost` 引入递增 `opGen`：每次 `open`/`close` 递增，所有 `await` 返回后若 `gen !== this.opGen` 立即放弃；`position(activate)` 排队时用 `pendingActivate = pendingActivate || activate` 保留激活意图；`watchTick` 加 `watchBusy` 守卫并在外窗消失时自动 `emitState` 与停表；窗口关闭调 `dispose()`，注册 `did-start-loading` 钩子自动关闭贴合外窗；更新提示文案为 `Quorum`；窗口 resize 时结合最新槽位 bounds 同步宽高。
   - `WebPaneHost`：`open()` 先设 bounds 再 `setVisible(true)`；`close()` 清空 `lastRect`；监听 `ResizeObserver` 上报的实时槽位矩形而非死守旧 `lastRect`。

**验收标准：**
- 停留在某 Agent 重启应用可正确恢复原生视图；缩放窗口与拖拽侧栏时 Web/Desktop 面板紧贴槽位不偏移；无辅助功能权限或关闭外窗时 `NativeView` 顶部红色 `role="alert"` Banner 立即可见；连续快速切 5 次 Agent 无错乱或 `osascript` 堆积。

- [ ] 修复 `App.jsx` 重启恢复、错误态订阅、`ResizeObserver` 同步与导航焦点细节
- [ ] 修复 `DesktopPaneHost` 与 `WebPaneHost` 竞态、缩放、监听泄漏与提示文案并提交

---

### T9：前端基础架构加固、深浅主题视觉修复与自动缓存戳

**现状问题：**
1. `web/app/main.jsx` 缺少 Astryx `<LayerProvider>`（触发 runtime 警告并脱离 `#root` 挂载 Toast，未生效 `bottomEnd` / `maxVisible: 3`）；`App.jsx:43` 在 render 期写全局 `window.__quorumToast`；`ChatView.jsx:224` Toast 缺 `uniqueID`；全应用无 React `ErrorBoundary`。
2. `web/app/styles.css:347-377` 使用 3 个未定义变量（`--color-fill-secondary`、`--line`、`--radius-sm`）致浅色模式插件市场白底白字；`:334-340` `.settings-section span` 压坏状态色；`PluginMarketView.jsx:122` 传非法 `<Card padding="sm">`；`Sidebar.jsx:97,103` 硬编码绿点 `online`、`Sidebar.jsx:37` 硬编码 `0 个进行中`、`Sidebar.jsx:90` 空列表误报「没有匹配的 Agent」；`ChatView.jsx:167` 头像 `aria-hidden` 导致读屏无法分辨发言者。
3. `web/app/bridge.js:46,54-65` 未剥离 `-desktop` 后缀导致 `dsh-desktop` 显示 Quorum 图标；深色模式下 `pi.png`/`chatgpt.png` 纯黑不可见且未用 `opencode-dark.png`；`AgentHud.jsx:59-61` 切换皮肤不重绘 canvas 圆环且未接入活体 Bot / Quorum 六层动画（同时打包进了 900KB 未使用素材）。
4. `web/app.html:8,12-15` 手动版本戳 `?v=20261208f` 已漏更 4 次提交；`scripts/build-web.mjs` 输出 2.8MB 未压缩 bundle 且不自动更新引用。

**实施方案：**
1. `web/app/main.jsx` & `App.jsx` & `ChatView.jsx`：用 `<LayerProvider>` 包裹应用并配置 Toast 容器；新增 `ErrorBoundary` 组件（出错展示可读回退与「重新加载」按钮）；将 `showToast` 通过 props/context 传给 `ChatView`（保留兼容清理 `useEffect`），给取消失败 Toast 补 `uniqueID`。
2. `web/app/styles.css` & 视图组件：
   - 替换 `--color-fill-secondary`/`--line`/`--radius-sm` 为有效 token；收紧 `.settings-section span` 作用域不覆盖 `.inline-status`/`.settings-status`/Astryx 控件；修复 `<Card padding={2}>`；将 `Sidebar` 状态点接入真实 Hub 在线态、修正群聊副标题显示真实进行中线程数、区分 `filter` 为空与无匹配文案；为 Agent 气泡添加读屏可见 `sr-only` 发言者标签；用非阻塞内联确认或 Astryx 弹窗替代 `window.confirm`。
   - `bridge.js` 与 `AgentHud.jsx`：剥离 `-desktop` 后缀并显式映射 `dsh-desktop`；深色模式使用 `opencode-dark.png` 并对单色模板图标（`pi`/`chatgpt`）套用浅色反色/染色；监听 `skin` 变更重绘 HUD 环；在 `AgentHud` 活跃态挂载 `OMBBrand` / `quorum-mark` 活体动画（或若决定保持静态则移除无用 900KB 素材，避免死资源）。
3. `scripts/build-web.mjs` & `web/app.html`：支持生产压缩（`NODE_ENV=production` 或默认开启 minify），基于产物内容生成短 hash 自动写入 `web/app.html`（覆盖 `app.css`、`app.js`、`omb-data.js`、`omb-brand.js`、`omb-markdown.js`），杜绝手动改 `?v=`。

**验收标准：**
- 浅色 / 深色双皮肤下聊天、设置、插件市场、引导页均无白底白字、纯黑图标或控制台 Astryx `<LayerProvider>` 警告；`npm run build:web` 自动更新版本戳且产物体积明显下降。

- [ ] 接入 `<LayerProvider>`、`ErrorBoundary` 并清理 `window.__quorumToast`
- [ ] 修复未定义 CSS token、浅深主题、图标、`Sidebar` 真实在线态/计数与 `AgentHud`
- [ ] 改造 `scripts/build-web.mjs` 自动版本戳与压缩并提交

---

## Phase 3 — 独立交付打包与 CI 修复

### T10：修复 `Quorum.app` 自包含打包、插件运行链路与瘦身

**现状问题：**
1. `shell/scripts/package-app.cjs` 未构建/未拷贝 `quorum-status-darwin-<arch>` 与 `version.txt` 到 `app.asar.unpacked/bin/`，打包版状态服务 100% 静默失效。
2. `cmd/quorum-status/status/plugin_host.go:492-495` 仅在路径含 `"electron"` 时注入 `ELECTRON_RUN_AS_NODE=1`，打包后二进制名 `Quorum` 会触发 GUI 弹窗死循环。
3. `shell/src/main/ipc.ts:111-117,134-140` 找不到 `Contents/Resources/hub/main.js`，打包版插件市场安装/加载索引 100% 失败。
4. `shell/scripts/hub-bundle.cjs:29-34` 仅拷贝 `@modelcontextprotocol/sdk` 一层依赖（漏掉约 73 个传递依赖），且漏打 `vendor/pi` 与 `scripts/mcp-url-guard.mjs`；`package-app.cjs:68,104` 把 `hub/` 在 `app.asar` 与 `Resources/hub` 双份打包，并带入 ~2.2MB 废弃 `web/` 源码与旧版文件；`Info.plist` 缺 `NSAppleEventsUsageDescription` 与正式 `CFBundleIdentifier`。
5. `shell/src/main/plugin-meta.ts:104,154` 不支持多版本 `<id>@<version>` 目录与 `active`/`disabled` 字段。

**实施方案：**
1. `shell/scripts/package-app.cjs`：
   - 打包前依次校验并执行根 `npm run build`、`npm run build:status`、`npm run build:web`。
   - 将当前架构 `dist/status/quorum-status-darwin-<arch>` 与 `dist/status/version.txt` 放入 `stage/bin/quorum-status` + `stage/bin/version.txt`，配置 `asar: { unpack: 'bin/**' }`，并在打包后结构自检列表新增 `Contents/Resources/app.asar.unpacked/bin/quorum-status` 与 `chmod 0755` 校验。
   - 将 `hub-bundle.cjs` 输出到独立目录 `out/hub-resource`（不再放在 `stage/hub` 内），仅通过 `extraResource` 打包进 `Contents/Resources/hub`，消除 `app.asar` 20.8MB 重复。
   - `web/` 改白名单拷贝：`app.html`、`dist/`、`omb-data.js`、`omb-brand.js`、`omb-markdown.js`、`assets/`（排除未引用原图/重复字体）及仍在用的 `vendor/`；不再打包 `web/app/`、`omb.html`、`omb.js`、`omb.css`。
   - `packager` 配置 `appBundleId: 'com.quorum.app'` 并通过 `extendInfo` 写入 `NSAppleEventsUsageDescription`（说明需要控制终端与桌面窗口以实现面板贴合）。
2. `shell/scripts/hub-bundle.cjs` & `src/config.ts` & `src/quorum.ts`：
   - 递归遍历 `@modelcontextprotocol/sdk` 的全部传递 `dependencies`（含 scoped 包）完整拷贝进 `hub/node_modules`。
   - 拷贝 `vendor/pi/packages/coding-agent/dist/bundle/` 与 `scripts/mcp-url-guard.mjs` 及最小 `web/` 资产进 `Resources/hub/`；`src/config.ts:piCliPath()` 与 `src/quorum.ts:browseGuardPath()` 兼容仓库结构与 `Resources/hub/` 结构。
3. `cmd/quorum-status/status/plugin_host.go` & `shell/src/main/status-client.ts`：
   - `status-client.ts` 显式传 `QUORUM_PLUGIN_NODE_IS_ELECTRON=1`；`plugin_host.go` 在该环境变量为 `1` 或二进制名含 `electron`/`quorum` 时必加 `ELECTRON_RUN_AS_NODE=1`。
4. `shell/src/main/ipc.ts` & `plugin-meta.ts`：
   - `ipc.ts` 优先查找 `join(process.resourcesPath, 'hub', 'main.js')`。
   - `plugin-meta.ts` 改为读取 `installId` / `active` / `disabled`，与 `src/plugins.ts` 及 Go 侧一致。

**验收标准：**
- 执行 `npm --prefix shell run package:app:no-dmg` 成功产出 `Quorum.app`；
- 校验 `app.asar` 不含 `hub/`、`web/app/`、`omb.js`；`app.asar.unpacked/bin/quorum-status` 存在可执行；
- 脱离仓库目录运行 `node Quorum.app/Contents/Resources/hub/main.js --help` 与独立启动验证无 `MODULE_NOT_FOUND`、可加载 `@modelcontextprotocol/sdk`、定位到 `pi` 与 `mcp-url-guard.mjs`；
- 启动打包版 `Quorum.app` 后 `statusSnapshot()` 在线且运行 Node 状态插件不弹出新窗口。

- [ ] 修复 `package-app.cjs` 与 `hub-bundle.cjs`（`quorum-status`、全量传递依赖、`vendor/pi`、去重瘦身、`Info.plist`）
- [ ] 修复 `plugin_host.go` `ELECTRON_RUN_AS_NODE=1`、`ipc.ts` 打包 CLI 路径与 `plugin-meta.ts` 多版本对齐
- [ ] 实机运行 `package:app:no-dmg` 并验证脱离仓库运行态后提交

---

### T11：修复 GitHub Actions CI 工作流

**现状问题：**
- `.github/workflows/verify.yml:10-25` `smoke` job 缺少 `actions/setup-go`，`npm run verify` 调 `go test` 与 `build:status` 必败。
- `.github/workflows/verify.yml:27-41` `package` job 未跑根 `npm run build` 即调 `package:app`。

**实施方案：**
- 为 `smoke` 与 `package` job 补充 `actions/setup-go`（版本与 `cmd/quorum-status/go.mod` 对齐）；`package` job 走 `npm run build && npm run build:status && npm --prefix shell run package:app:no-dmg` 并校验 `.app` 必需文件存在与 Hub 依赖可 `import`。

**验收标准：**
- 本地完整重演 `.github/workflows/verify.yml` 两个 job 的命令序列均 `exit=0`。

- [ ] 修复 `.github/workflows/verify.yml` 并本地重演验证后提交

---

## Phase 4 — 真实运行态验收门禁与文档收口

### T12：升级 `omb-accept.cjs` 为真实 React `web/app.html` Electron 验收门禁

**现状问题：**
- `shell/package.json:14,15,22,23` 用 `node` 调 Electron 脚本直接崩溃；`omb-accept.cjs` / `hosts-bridge-test.cjs` / `omb-hosts-e2e.cjs` 全在加载已废弃的 `web/omb.html` 且污染用户真实 `~/.agent-hub`；`shell/src/main/index.ts:152-694` 含 545 行测旧 `.warp-*` 的死 `runSelfTest`。

**实施方案：**
1. 修正 `shell/package.json`：相关 Electron 脚本改为 `env -u ELECTRON_RUN_AS_NODE electron scripts/...`。
2. 重写 `shell/scripts/omb-accept.cjs` 面向真实 **`web/app.html`**：
   - 使用隔离临时 `AGENT_HUB_HOME` + 临时端口启动独立 Hub 与 `StatusClient`（`finally` 中强制 `await status?.stop()` 与关闭 Hub，严禁污染 `~/.agent-hub`）。
   - 真实 DOM & 交互断言：
     - 零 `console.error` / 零 `pageerror` / 零 `unhandledrejection`；
     - Sidebar + AgentHud 渲染、切换 `⌘B` 88px rail 与恢复；
     - 群聊发送、`@` 弹出含 `@Quorum`、`@member` 占位与取消、超过 12 线程打开详情仍可返回、智能滚动不抢占历史阅读；
     - Settings：新建 `hub-2` Provider 不锁死、写入 `apiKeyEnv` + DSH 模型元数据回读完整、非法输入 `inline-status` 呈红色 `role="alert"`、保存后顶栏模型实时更新、添加/移除 Agent、清理历史、Esc 关闭；
     - NativeView 异常态渲染红色 `app-banner[role="alert"]`；
     - 浅色 / 深色双皮肤切换截图保存至 `$SHELL_ACCEPT_OUT`；
     - 退出后断言无残留 `quorum-status` 进程。
3. 删除 `shell/src/main/index.ts` 中 545 行已失效的 `runSelfTest`，清理不再维护的 `t7-visual-check.cjs` / `view-route-test.cjs` 或同步到 `app.html`；将 `omb-accept` 接入发布前必跑验收命令。

**验收标准：**
- `npm --prefix shell run omb-accept` 真实启动 Electron 跑完 React `web/app.html` 全量交互断言 0 FAIL、0 Console Error、退出后 0 孤儿进程。

- [ ] 升级 `omb-accept.cjs` 覆盖真实 React `web/app.html` 并修复 `shell/package.json` 启动方式
- [ ] 移除 `shell/src/main/index.ts` 死 `runSelfTest` 并清理废弃 legacy 测试脚本
- [ ] 实机运行 `npm --prefix shell run omb-accept` 并核查浅深双皮肤截图后提交

---

### T13：替换静态 grep 假测试并补齐后端/安全运行态测试

**现状问题：**
- `env-guard-smoke.cjs`、`pane-process-smoke.cjs`、`service-smoke.mjs` 存在大量静态字符串 grep 或自拷函数测试；`quorum-smoke.mjs:780-804` 存在假阳性隔离测试与泄漏占位符 `{{SECRET_jjm9kfza}}-both`；`e2e.mjs` / `real-ask.mjs` 缺少 `check_thread`/`thread_wait` 授权且无断言。

**实施方案：**
1. 重写 `shell/scripts/env-guard-smoke.cjs`：直接导入编译后的 `HubClient` 启动本地 mock HTTP 服务，真实断言跨 host `$ENV` 拒绝、自注册敏感变量拒绝、合法 `<home>/env` 探测成功。
2. 修正 `scripts/quorum-smoke.mjs`：清除占位符字面量、真正独立单测 `readQuorumModelSetup`、补充运行态断言（429 不留孤儿线程、`quorum.enabled=false` 允许 `@member`、`@Claude Code` 不重复命中 `@claude`、`user@claude.com` 不误命中、`pendingMention`、多 `@` 超 `maxActions`、自定义 `aliases`、`/mcp` 权限边界、奇数长度 `verifyMerkleProof`）。
3. 修复 `scripts/e2e.mjs` 与 `scripts/real-ask.mjs` 工具白名单与明确 pass/fail 退出码。

**验收标准：**
- `npm run verify` 全绿，且上述新增运行态测试在破坏对应实现时能真实 FAIL。

- [ ] 替换 `env-guard-smoke.cjs` 为真实运行态测试
- [ ] 补齐 `quorum-smoke.mjs` 路由/安全/Merkle 运行态断言并修正假阳性
- [ ] 修复 `e2e.mjs` / `real-ask.mjs` 后提交

---

### T14：文档一致性对齐、仓库卫生清理与重新验收

**现状问题：**
- `docs/GROUP-MESSAGE-ROUTING.md` 存在 4 处自相矛盾；`docs/DSH-PROVIDER-ALIGNMENT.md` 留有「当前提交」与表数错误；`docs/NOTIFICATION-DESIGN.md:169` 误称 React 不加载 `omb.css`；`README.md` 与 `docs/README.md` 停留在 `v0.2.0`；`docs/STATUS-2026-12-08.md` 结论与实机状态不符；本地工作区残留 13 个 `.*-smoke-home` 与过期 `shell/dist-app/`。

**实施方案：**
1. 同步修正 `docs/GROUP-MESSAGE-ROUTING.md`、`docs/DSH-PROVIDER-ALIGNMENT.md`、`docs/NOTIFICATION-DESIGN.md`、`README.md`、`docs/README.md`。
2. 清理本地过期 `shell/dist-app/` 及测试残留目录（不动 git 历史与 `~/.agent-hub` 用户数据）。
3. 重启本机 LaunchAgent Hub 与 Electron 壳加载最新构建产物，依次执行：
   - `npm run verify`
   - `npm --prefix shell run omb-accept`
   - `node dist/main.js doctor`
   - `npx astryx doctor --built web/app`
   - `npm --prefix shell run package:app:no-dmg` + 独立 `.app` 启动冒烟
   - 核查 `ps aux | grep quorum-status` 仅 1 个活进程、0 孤儿。
4. 基于全新实机输出重写交付状态报告，再交由用户做最终验收与决定是否出 DMG / push。

- [ ] 同步更新全部受影响文档并清理工作区残留目录
- [ ] 跑通全量验证 + 真实 React Electron 验收 + 独立 `.app` 冒烟
- [ ] 更新状态报告并提交，进入最终验收

---

## 附录：实机进程诊断与清理命令（Phase 1 起手）

```bash
# 1. 查看当前所有 quorum-status 进程与父进程 PID（PPID=1 即孤儿进程）
ps -eo pid,ppid,lstart,command | grep quorum-status | grep -v grep

# 2. 查看占用 7677-7687 端口的进程
lsof -nP -iTCP:7677-7687 -sTCP:LISTEN

# 3. 仅终止 PPID=1 的孤儿 quorum-status 进程（不动当前 Electron 子进程）
ps -eo pid,ppid,comm | awk '$2 == 1 && $3 ~ /quorum-status/ { print $1 }' | xargs -r kill -TERM

# 4. Phase 1 代码构建后重启 LaunchAgent Hub（使最新 dist/main.js 生效）
launchctl kickstart -k "gui/$(id -u)/com.agenthub.hub.a9352017ad"
curl -s http://127.0.0.1:7676/v1/health
```
