# Agent Hub / Quorum 交付说明

状态：2026-11-22（编排内核 v2 交付轮）。面向 macOS 本机交付；Windows / Linux 未支持。

> - **真实跨厂商链路首次跑通（`7b88331`）**：`npm run e2e:live` 在真机 claude 上全链路 PASS（21 项断言 / 0 失败 / exit=0）：`orchestrator_capabilities` → `delegate_task(isolation:'worktree', mode:'wait')` 真实建出隔离 worktree 并写入约定校验串 → 主工作区 `git status` 保持干净 → `thread_send` 多轮续接 → `thread_read` 分页 → `handoff_create` 交接包。首次尝试失败并暴露一个真实配置缺陷：无头 claude 不加 `--permission-mode acceptEdits` 时，Write 工具与 shell 重定向都会被判为「需批准」，模型只能通过 `pending_question` 上浮提问（该反向提问机制本身工作正常），委派回合永远产不出文件；已在 `wakeFor()` 补上该参数。

> - **Hub 内置进 Quorum.app，LaunchAgent 脱离仓库（`db90513`）**：此前 plist 指向仓库 `dist/main.js`，改后端必须回仓库 build。现在 `package-app` 用 `extraResource` 把 Hub 运行时（dist 的 24 个 .js + `@modelcontextprotocol/sdk`，约 22MB；跳过 142MB 双架构 status 二进制，壳自带 arm64 那份）打进 `Quorum.app/Contents/Resources/hub/`，并新增 `service install --from-app`（`buildServiceSpec({launchFromApp:true})`）让 LaunchAgent 指向 `Resources/hub/main.js`，WorkingDirectory 也落在 app 内。实测：Hub 以 PID 75931 从 `/Applications/Quorum.app` 启动，真实 claude worktree 委派产出 `APP_OK` 且无 pending_question，主仓库干净。`npm run verify` exit=0 / 0 FAIL、`omb-accept` 31 PASS / 0 FAIL、`e2e:live:dry` exit=0。
> - **12-04 Review 后修复（React 迁移）**：`openGroup` 先同步选中态再 await，避免群聊消息误投旧线程；Markdown 先渲染到游离节点再整体搬入 React 容器，保留链接/复制按钮事件；设置页 limits 输入做有限数校验并使用后端返回值回填，切换终端/恢复出厂后重新读取配置。新增 5 条 smoke，共 20 条；支持的 Agent 并入「本机已探测的 Agent」同一区域，作为下方 Astryx Collapsible 默认折叠，展开后仍是响应式 Grid，共 21 条 smoke；壳内补齐 `data-shell=1`，隐藏页面假红黄绿按钮、保留原生标题栏 spacer，共 22 条 smoke；主侧栏过滤未注册 Agent，恢复出厂后不再残留本机探测候选，共 23 条 smoke；引导页补齐真实的群主模型/Agent 扫描/终端选择，急停按钮只在忙碌时显示，共 25 条 smoke；引导页 BaseURL 不预填旧配置，保持置空，共 26 条 smoke；线程下拉改为受控轻量菜单，修复旧 `.glass-top{pointer-events:none}` 下点击卡住，共 47 条 smoke；关闭 pane 时抑制 focus 守护并用 app.focus 抢回前台，点击会诊群/设置不再把原生 pane 拉回；禁用 macOS 原生全屏（会切到独立 Space 导致 pane 不可见），改用 simple fullscreen 并绑定 ⌃⌘F；主窗口 focus 时也拉回已贴合 pane，双重保证点击 OMB 不会盖住终端；原生页内点击非标题栏区域时重新激活已贴合 pane，避免 OMB 抢前台盖住终端；Agent 原生面板改为独立原生页（顶部 native-bar + 带上下边框的 slot），不再覆盖会诊页，返回后恢复聊天；外观标题与 SegmentedControl 同一行，选中项用 composer 背景+描边高亮，并在皮肤切换时 remount 避免 Astryx 过渡残留；外观改用 Astryx SegmentedControl，浅色/深色/跟随系统三态使用太阳/月亮/显示器图标；恢复出厂设置区改为标题与按钮同一行横向排列；设置页终端只列已安装项、终端与 Agent 都有「重新扫描」、支持的 Agent 折叠头显示未安装数量、模型区显示凭据/模型状态并强制模型必填，未安装 Agent 标注「未安装」，并去掉说明文案；状态服务新增 CLI 进程注册表读取（Claude Code 的 `~/.claude/sessions/<pid>.json`），用户在终端里直接对话时按 `busy/waiting/idle` 实时反映到 Agent 行，不再只依赖 consult 线程；并为 Codex（rollout JSONL 的 task_started/task_complete）和 OpenCode（opencode.db 最近未完成的 assistant 消息）补上 adapter；接入新 adapter 见 [STATUS-ADAPTERS.md](STATUS-ADAPTERS.md)；Agent 原生页可直接点设置；Agent 一轮结束后按前后台状态给 Toast 或系统通知，并在 Agent 名称右侧保留 60 秒「完成 · 已用时 Ns」；主窗口开启 `acceptFirstMouse`，原生 pane 在终端上时第一下点击即可生效（此前被 macOS 吞掉，表现为点设置/其他 Agent 无反应）；侧栏设置行改为整行 `<button>` 可点（此前只有齿轮图标可点、整行却高亮），去掉齿轮 tooltip；设置页去掉 BaseURL/API Key 回显与模型下拉列表，只保留模型名输入与保存；`desktopApps()` 为 `dsh-main` 补 `dsh-desktop` 别名，DeepSeek 桌面 Agent 不再落到占位页；关闭 pane 后在目标窗口还原完成后再抢一次前台，避免第一下点击只激活窗口。

> - **12-06 Agent 插件 P10 收尾（评分编辑/缓存淘汰/双向同步/安装包）**：评分支持编辑回 pending、删除不计入聚合；截图缓存按 `QUORUM_SCREENSHOT_CACHE_BYTES` 与 `QUORUM_SCREENSHOT_MAX_AGE_S` 淘汰；跨 Hub 同步改为 pull+push 双向，导入报告 conflicts；构建 `Quorum.app` 与 `Quorum-0.2.0-arm64.dmg`（ad-hoc 签名，未公证）。

> - **12-06 Agent 插件 P10（Merkle/跨 Hub/签名吊销/市场 UI）**：审计批次生成 Merkle 根并写入 `seq/prevChain/chainHash`，新增 `/v1/plugins/audit/verify`；跨 Hub 去重按事件 id + `X-Quorum-Origin`；`GET /v1/plugins/revocations` 支持 Ed25519 签名并由 CLI 验签；设置页新增插件市场区域，读取索引缓存展示名称/版本/描述/截图/评分，并提供「安装」按钮经 `shell:plugin-install` IPC 调用本地 CLI；新增 `GET /v1/plugins/audit/proof` 独立 Merkle 证明、`export/import` 跨 Hub 全量同步；web 与 shell 构建通过（未打包安装包）。

> - **12-06 Agent 插件 P9（激活/吊销分发/审计签名）**：锁文件增加 `active`，`plugin activate` 在多个版本间切换，状态服务/壳/Hub 均按 active 选择；Hub 新增 `GET /v1/plugins/revocations` 与 SSE `.../stream` 分发插件撤回和密钥过期/吊销；`plugin audit push` 支持 Ed25519 批量签名，Hub 用 `X-Quorum-Audit-Key` 验签并按事件 id 去重；冒烟覆盖签名审计去重与多版本激活布局。

> - **12-06 Agent 插件 P8（多版本/密钥生命周期/审计汇聚）**：`plugin install --multi-version` + `installId` 版本化目录支持同 id 多版本落盘/锁记录；密钥支持 `--expires` 与 `key revoke`，验签自动过滤过期/吊销；Hub 新增 `POST/GET /v1/plugins/audit`，CLI `plugin audit push` 汇聚本地审计；冒烟覆盖多版本计划、版本化安装、密钥到期/吊销与 Hub 审计聚合。

> - **12-06 Agent 插件 P7（冲突/重连/审计）**：依赖解析改为多约束交集求解，冲突时列出各父插件要求；`plugin watch` SSE 断线按 1s→30s 指数退避重连并重置；`plugin key rotate` 原子上换密钥并写入 `plugin-index-keys-audit.jsonl`（0600），`plugin key audit` 可查轮换历史；冒烟覆盖依赖冲突、重连与审计。

> - **12-06 Agent 插件 P6（信任库/实时撤回/依赖）**：新增 `plugin key add/list/remove` 多公钥信任库（0600，keyId→公钥+指纹）；`plugin watch` 订阅 `revocationFeed` SSE，对每份签名快照重新验签并热更新 `plugins-index.json`；`plugin install` 用 DFS 解析 `dependencies`，按依赖优先安装，支持 semver 范围、可选依赖、环检测、平台/撤回/engines 校验；新增 `scripts/plugin-watch-smoke.mjs` 与依赖解析冒烟。

> - **12-06 Agent 插件 P5（签名/多平台/撤回）**：索引支持 Ed25519 签名（`--public-key`、`--require-signature`、canonical payload）；索引项支持 `targets` 多平台包并按 `platform-arch` 选择，单平台回退旧格式；索引支持 `revoked` 列表，install/list/doctor 拦截，状态服务/shell/Hub 读取 `plugins-index.json` 跳过撤回插件；新增签名索引、多平台、撤回冒烟与 Go 撤回单测。

> - **12-06 Agent 插件 P4（远程索引 + engines）**：新增 `plugin index` / `plugin install`，索引缓存 0600、https 强制、tarball sha256 校验、本地测试镜像逃生口；新增 TS/Go 双端 `engines.quorum` semver 门禁（比较符/^/~ /空格与集/||），trust/add/install 与 PluginHost 双层校验；新增 `scripts/plugin-index-smoke.mjs` 覆盖拉取、缓存、安装、doctor 与不兼容拒绝。

> - **12-06 Agent 插件 P3（签名/公证 + WASI）**：`binary` Mach-O 入口增加 `codesign --verify` 与可选 `spctl` 公证检查（`--require-signed-plugins` / `--require-notarized-plugins`），`plugin doctor` 显示签名状态；新增 `entry.runtime="wasi"`，用 wazero 运行 `.wasm`，默认无文件系统/网络/子进程，仅 stdio JSON-RPC；新增 `examples/plugin-wasi`、WASI 端到端 Go 测试与 Mach-O 检测测试。

> - **12-06 Agent 插件 P2-SDK（SDK + 脚手架）**：新增 `packages/plugin-sdk`（`@quorum/plugin-sdk`：协议类型、`runPlugin`、`handleMessage`、状态校验、EOF/SIGTERM 退出）与 `packages/create-quorum-plugin`（status/probe 两种模板）；根脚本 `build:plugin-sdk`/`test:plugin-sdk`/`smoke:plugin-template` 接入 `npm run verify`；模板冒烟真实启动生成的 status 插件跑完 initialize → status → shutdown。

> - **12-06 Agent 插件 P2-Tier1（声明式只读探针）**：`plugin.json` 支持 `probe`（json / jsonl 尾部 / sqlite 只读 SELECT/WITH）替代 sidecar，零代码、零常驻子进程；路径必须在 `permissions.fs` 内，sqlite 强制 `-readonly` 且单语句；状态默认映射 busy/waiting/idle，可用 `map` 覆盖；Go `PluginHost` 直接轮询 probe-only 插件；CLI `plugin add/trust` 支持无 entry 清单；新增 `examples/plugin-probe`、JSON busy/idle、权限越界、宿主热加载单测与 probe-only 安装冒烟。

> - **12-06 Agent 插件 P1 收尾（热重载 + 安装 + 图标）**：`agent-hub plugin add <dir>` 复制安装并自动 trust；shell 轮询 `plugins-lock.json`/`plugins/` 签名并广播 `shell:plugins-changed`，renderer 清空插件元数据缓存后刷新 Agent；Go `PluginHost` 对比插件签名，变化时取消旧 sidecar、重建索引、按 generation 安全重启；设置页候选卡片按 runtime 使用插件 PNG/WebP 图标。新增热重载单测与 `plugin add` 冒烟。

> - **12-06 Agent 插件 P1 续（/v1/plugins + detect/wake）**：`GET /v1/plugins` 输出已信任插件的 `ui/native/detect/wake/permissions`；`scanHostsBase(home)` 合并插件 detect 候选（CLI/App/配置目录）并带 runtime；`POST /v1/agents` 无显式 wake 时使用插件 wake 模板（仍由 makeAgent/hardenConsultWake 兜底）；新增 `scripts/plugin-hub-smoke.mjs` 真实启动 Hub 验证三条链路。

> - **12-06 Agent 插件 P1（shell/web 元数据合并）**：`shell/src/main/plugin-meta.ts` 读取 `plugins-lock.json` + `plugin.json`，校验 manifest/entry 哈希后输出 `native.desktop/terminal/web` 与 `ui`；`DesktopPaneHost.getApps()` 按「内置 < 插件 desktop < shell-apps.json」合并；`WebPaneHost` 动态放行已锁存插件 `native.web.url` 域名（仍禁 http/环回/私网）；新增 `shell:plugins` IPC，`web/omb-data.js` 动态合并 GROUPS/COLOR/MARK/CLI_RUNTIMES/图标，`brandSrc()` 使用插件 PNG/WebP data URL；`openAgentNative()` 支持插件 web/desktop/terminal 路由；新增 `scripts/plugin-meta-smoke.mjs` 并接入 `npm run verify`。

> - **12-06 Agent 插件 P0（Sidecar 协议 + 信任锁）**：新增 `$AGENT_HUB_HOME/plugins/<id>/plugin.json` 与 `plugins-lock.json`（0600）信任锁，记录 manifest/entry 的 SHA-256、权限与 web url，篡改即拒载；Go `quorum-status` 新增 `PluginHost`，按 JSON-RPC 2.0 over stdio 并发托管 sidecar（2s 轮询 / 500ms 超时 / 4s null 宽限 / 6s TTL 清缓存 / 退避重启 / 进程组强杀 / 1.2s 退出预算），状态经 `DeriveAgents` 与内置 adapter 合并，内置 claude/codex/opencode 默认优先，插件需 `overrideBuiltin` 才接管；支持 `binary` 与受控 `node` 入口（`QUORUM_PLUGIN_NODE_BIN`，Electron 内置 Node 走 `ELECTRON_RUN_AS_NODE=1`）；新增 `agent-hub plugin list/trust/remove/doctor`、示例插件 `examples/plugin-demo` 与 `scripts/plugin-smoke.mjs`（已接入 `npm run verify`）。详见 [PLUGIN-ARCHITECTURE.md](PLUGIN-ARCHITECTURE.md)。

> - **12-03 OMB 前端迁移到 React 19 + Astryx（未打包）**：新增 `web/app.html` + `web/app/`（React 19、`@astryxdesign/core`、esbuild），壳改为加载 `web/app.html`；设置按钮换成 Astryx `IconButton`（纯图标，`aria-label="设置"`）；侧栏用 `useResizable`，最小宽度从 200 放到 96，`container query` 在 ≤168px 隐藏文字、logo 用 `clamp(14px,12%,30px)` 继续缩小；设置页「本机已探测的 Agent」和「支持的 Agent」都改成响应式 `Grid`；主题用 `Theme mode` 接回「跟随系统/浅色/深色」，并去掉 Google Fonts 外链以守住 CSP。数据桥继续用 `omb-data.js` / `omb-brand.js`，Hub preload API 未改；视觉上直接复用旧 `web/omb.css`（Geist 字体、暗色 token、sidebar/roster/chat/composer/settings 布局类），只把设置按钮换成 Astryx IconButton、Agent 区换成 Grid，避免迁移后变成另一套 UI。旧 `web/omb.html`、`web/omb.js` 暂留作 224 条 legacy smoke 夹具，运行时不加载；新增 `scripts/omb-react-smoke.mjs`（9 条）并接入 `npm run smoke` / `verify`；打包脚本在复制 `web/` 前会先跑 `build:web`。已知未完全对齐：提及菜单/附加菜单、HUD 活体 logo、引导页的终端/模型配置仍是简化版，线程切换已补入口。

> - **12-03 并发 hub.json 丢更新**：`loadConfig` 记录 `__baseline`，`saveConfig` 改成「跨进程锁 + 锁内重读最新文件 + 基线三方合并」：本进程没改的字段保留别人的值，改过的字段才覆盖；`agents` 数组按 id 合并（并发各加一个 Agent 不会互相覆盖）。字段不冲突的并发写实测 20/20 全保住；两个进程各加一个 Agent 实测 `both:true`。同一字段的并发写仍是 last-writer-wins（语义上无法同时保留两个值）。

> - **12-03 同 home 双实例 SQLite lock**：`Store` 的 schema 初始化（WAL + CREATE TABLE）加锁重试（最多 2s，只对 `database is locked` / `SQLITE_BUSY` 退避），并确保 `busy_timeout` 在 `journal_mode=WAL` 之前生效。并发建库 5/5 通过；同 home、不同端口同时启动两个 Hub 3/3 都 healthy，不再有实例因锁退出。

> - **12-03 高风险环境项：Finder 启动的 home 发现 + MCP 跨 home 冲突**：新增 `shell/src/main/hub-home.ts`，env 未设时从 `~/Library/LaunchAgents/*agenthub*.plist` 的 `AGENT_HUB_HOME` / `--home` 反查，并且只认真正有 `hub.json` 的目录；壳入口、HubClient、StatusClient、DesktopPane 统一走 `resolveHubHome()`，Finder/Dock 启动不再固定读 `~/.agent-hub`。MCP 复用前新增 `mcpEntryUrlConflict()`：同一个 `quorum-<agentId>` 键若已指向别的 host:port，注册时拒绝复用并明确报「已被另一个 Hub 占用」，不再静默串线；实测冲突地址 `127.0.0.1:9999` 会被拒绝，同地址仍正常复用。仍未处理：同 home 双实例 SQLite 锁、并发 `hub.json` last-writer-wins。

> - **12-03 环境假设审计（未打包）**：按「多显示器」同类问题扫环境边界，修 12 处：消息日期改为按 `createdAt` 本地化分组（跨天/时区不再硬编码 Today）；`serve` 的 `listen` error 收口为一行可读错误 + exit 1；状态服务采纳 Go 端口回落时 stderr/health 里的 `listen`（避免多实例串台）；终端进程名改用 catalog 显式值（WarpOss=`warp-oss`、iTerm2=`iTerm2`）；终端 pane 与桌面 pane 一样 `setVisibleOnAllWorkspaces`（跨 Space 不丢壳）；LaunchAgent 的 PATH 合并安装时 `process.env.PATH`（nvm/bun/volta 的 CLI 可见）；`saveConfig` 改临时文件 + rename（并发写不再产出非法 JSON，实测 corrupt 0/20）；Store 加 `busy_timeout=5000`；`fetchHealth` 校验 `ok:true`（假 Hub 的 200 不再算在线）；doctor 检查 Quorum 已启用但模型未配置；CLI 时间戳改本地时区（实测 `[16:35:09]` 与本地一致）；皮肤「跟随系统」存原始 `auto` 而非解析后的固定值；reduced-motion 补侧栏过渡与平滑滚动。仍留 4 个已知项：Finder 启动读不到自定义 `AGENT_HUB_HOME`、MCP key 跨 home 串线、同 home 同时启动 SQLite 仍可能 `database is locked`、并发 `hub.json` 仍有 last-writer-wins 丢更新（已不损坏文件）。

> - **12-03 只读审计第二轮（未打包）**：派两个只读子代理审最近提交并实测未覆盖路径，确认并修 6 处：(1) `restart` 后旧回合的 `sessionId` 写在世代守卫之前，会覆盖新会话，已把写入移到守卫之后；(2) `steer` 在「线程已结束」时回落 queue 同样不排水、消息静默丢失，已补 `drainQueue`；(3) `extractFencedJson` 只取第一个可解析块，Agent 先回显 schema 时会抓错，改为逐块校验取第一个合规块并发 `task.output` 事件；(4) 恢复出厂未先停运行中任务，清空后仍会写回，新增 `Orchestrator.abortAll()`（杀进程 + 世代过期 + 清队列）；(5) 恢复出厂把 `model/provider/agentDir` 也重置，凭据文件还在但群主变「未配置」，改为保留三件套并在重置前按原 agentDir 调 `syncBrowseOff` 断开 mcp.json 的 chrome-devtools 条目；(6) 引导第 2 步扫描把 `sh` 写成 `s` 抛 ReferenceError、候选整块不渲染，且「扫描本机 Agent」按钮没有 click 监听，均已修。隔离 home 实测：factory reset 时运行中任务被杀、12 秒后仍 0 残留；自定义 agentDir 的 model/provider/agentDir 保留且 browse 条目 `enabled:false`；引导扫描出 7 个候选。没有打包。另把台前调度探测从同步 `execFileSync` 改为异步 `execFile` + 在途复用，避免 `defaults read` 卡住时冻住主进程最长 1.5s；`pane-resize-probe` 与 `omb-accept` 桌面 pane 断言仍全过。多显示器：外窗定位用 `getContentBounds()` 全局坐标 + 相对矩形（副屏负坐标成立），并补监听 `display-added` / `display-removed`——插拔显示器与改排列不再让外窗留在旧坐标。

> - **12-03 真实派发链路实测与 `outputSchema` 契约修复**：真实 `claude-consult`（`--max-budget-usd 0.5`）跑通 `delegate_task` 同步/异步、`thread_send` 的 `auto/queue/steer/restart`、`outputSchema` 兜底与反向提问。修了一个 `queue` 静默丢失：排水只挂在 `runTurn.finally`，回合已结束时入队没人排水，现在 `!running` 时显式补一次（`b3fa7d6`）。`outputSchema` 原契约要求会诊实例调 `submit_output`，但 `--strict-mcp-config` 有意不挂 MCP（防递归求助），实测 Agent 为找工具派生 Explore 子任务、烧穿 `$0.5` 预算并 `failed`：契约改为「有 submit_output 用它，没有就输出 ```json 代码块由 Hub 兜底校验」，并禁止为找工具派生子任务；同时把 `Task`/`ToolSearch` 加进会诊实例 `--disallowedTools`，旧配置读时迁移。实测 `completed` 且 `output={verdict:'ok',score:7}`，零反向提问；service-smoke +8 断言。

> - **12-02 群主 logo 与六人会诊动画（`fab5fa7`）**：`quorum-logo.svg` 换成 1600² PNG；新增 `web/vendor/bots/quorum-mark.js`（**非移植**，Apache-2.0 合规声明见 `PORTED.md`），把新 logo 天生的六成员分层素材（`web/assets/quorum/01..06` + `mark-256`）做成四相位动画：idle 整圈 6s 呼吸、working 六成员 0.3s 依次点亮、asking 中心菱形 question 脉冲、done 依次回全彩。与 `createBotMark` 接口同构（`set` / `dispose` / `onNoArtwork`），由 `mountBot` 按 `key === quorum` 分流，共用 token / IntersectionObserver / dispose 生命周期；idle 与 reduced-motion 走静态 img，动画只挂 canvas。`agent-artwork` 把 quorum 从借 pi 改为自己的 key。`omb-smoke` 补素材 / 导出 / 分流 / CSS 降级四组断言。
> - **12-02 DMG 出盘三段兜底（`ea9b8a7`、`adaf394`）**：出盘实现抽到 `shell/scripts/dmg-lib.cjs`，按 `diskutil image create from`（macOS 26 推荐）→ `hdiutil create -srcfolder`（旧系统）→ `hdiutil makehybrid(HFS+)` + `convert(UDZO)`（两步法，不依赖创建挂载空卷，受限沙箱/CI 可出包）依次尝试，三条全失败才抛错并汇总各自原因；`makehybrid` 前清 xattr 避免 codesign 严格校验告警。`package-app.cjs` 与新增的 `make-dmg.cjs` 共用该实现。实测产出 `Quorum-0.2.0-arm64.dmg`（132MB），`hdiutil verify` checksum VALID、可挂载、Electron 44.7.0 版本回读一致、ad-hoc 签名 ok、app 内 `electron.icns` 与 `assets/Quorum.icns` md5 一致（新图标已打入），打包 app 双击启动正常。`service-smoke` 的出盘断言同步改为锚在 `dmg-lib.cjs`。
> - **12-02 收尾三轮（`246dc81`、`1446216`、`110707c`）**：(1) 修 macOS 全屏/缩放后原生 pane 停在旧坐标被遮挡——main 侧记录 renderer 上报的原始矩形，在 `resize`/`maximize`/`unmaximize`/`restore`/`enter-full-screen`/`leave-full-screen` 后按新 content 尺寸重算并 clamp，进出全屏时幂等重挂视图；renderer 侧用 `ResizeObserver` + `resize` 合帧重报；新增 `shell/scripts/pane-resize-probe.cjs` 断言缩窗后 bounds 跟随且落在 content 内。(2) 按 Astryx ChatLayout anatomy 对齐聊天区：composer dock 毛玻璃层、`#scrollBottom`「回到最新」、`role=log` 配专用 announcer 朗读、`100dvh`、空会话引导；渲染后仅在原本贴近底部时跟随，否则恢复 `scrollTop`。(3) OCR 评审 `a4be64c..HEAD`（7 文件 / 26 分钟）→ 0 critical / 2 high / 11 medium 全部处理：描边型图标补 `stroke`（此前 close/arrowUp 实际不可见）、修正滚动位置丢失、朗读改 announcer、阈值统一 96px、pane 重报合帧去重、`addChildView` 幂等判断、`#scrollBottom` 随视图切换隐藏、按钮按 dock 实际高度定位、验收 5c 移到点击 dsh-main 之前并修正空状态断言。README 补「桌面壳（OMB 会诊页）」一节。`npm run verify` exit=0、`omb-accept` 全过、pane probe PASS。
> - **12-01 打磨 + OCR 评审修复**：dsh 丢 managed 标记后按条项识别归属并去重（同块用户插件不被误删、无 serverName 项原地保留）；插件 id 规则抽成共享函数；SSE 广播跳过已断开连接。评审 1 high + 2 medium 全部修复并补断言。`npm run verify` exit=0。
> - **11-30 晚 per-agent MCP key（F27）**：MCP 接入键改为 quorum-<agentId>，同一 runtime 的多个 Agent 各自独立、互不覆盖；codex/dsh 用合并策略保留其他 Agent 的段；uninstall 支持 --agent 精确摘除；新增 scripts/mcp-per-agent-smoke.mjs 并纳入 npm run smoke。`npm run verify` exit=0。
> - **11-30 三轮实测 F19-F20**：侧栏按用户显式添加集合过滤（跳过后为空）；设置页改卡片化自适应两列布局。`npm run verify` exit=0。
> - **11-29 二轮实测 F16-F18**：模型列表改 BaseURL+Key 自动检测上游（`fetchUpstreamModels` IPC）；扫描候选已安装优先、未安装折叠为「支持的 Agent」；引导卡片对齐主体风格；`window.ts` 移除 `transparent:true` 修毛玻璃/主题切换故障；皮肤新增「跟随系统」。`npm run verify` exit=0。
> - **用户实测二轮修复（）**：(1)  端点漏掉 —— 的「会诊线程」列表读的是委派任务单，导致清理后侧栏残留两条旧委派。补 ，范围新增 ，前端加勾选项。(2) F8 初始化页重做为**全屏三步向导**（群主模型 → 扫描本机 Agent → 选择终端），带 tab 切换、上一步/下一步、扫描候选并可直接添加。验证：
> agent-hub@0.2.0 verify
> npm run build && npm run build:status && npm run smoke && npm --prefix shell run build && npm --prefix shell run status-ipc-smoke && npm --prefix shell run status-smoke


> agent-hub@0.2.0 build
> tsc -p tsconfig.json


> agent-hub@0.2.0 build:status
> node scripts/build-status.mjs

[build:status] darwin/arm64 → dist/status/quorum-status-darwin-arm64
[build:status] darwin/amd64 → dist/status/quorum-status-darwin-amd64
[build:status] 完成 version=0.2.0

> agent-hub@0.2.0 smoke
> node scripts/smoke.mjs && node scripts/quorum-smoke.mjs && node scripts/service-smoke.mjs && node scripts/guard-smoke.mjs && node scripts/status-smoke.mjs && node scripts/hosts-smoke.mjs && node scripts/session-smoke.mjs && node scripts/store-smoke.mjs && node scripts/delegate-smoke.mjs && node scripts/thread-send-smoke.mjs && node scripts/output-smoke.mjs && node scripts/handoff-smoke.mjs && node scripts/mcp-http-smoke.mjs && node scripts/mcp-shim-smoke.mjs && node scripts/omb-smoke.mjs && node scripts/mcp-install-smoke.mjs && node scripts/pi-mcp-extension-smoke.mjs

1) 鉴权
  PASS 无 token 返回 401
  PASS 错误 token 返回 401
2) 注册 manual Agent（热重载）
  PASS 注册返回 201
  PASS 列表含 web-ai
  PASS 列表不返回任何 token
  PASS query 传 token 被拒（401）
3) ask manual → pending，reply → answered
  PASS manual ask 返回 pending
  PASS reply 成功
  PASS 线程 completed
  PASS 含 question+answer 两条消息
  PASS 上下文包已落库
4) 错误处理
  PASS 未知 Agent 返回 404
  PASS 空问题返回 400
  PASS 重复注册返回 409
  PASS 注册时一次性返回 token
  PASS 非被求助方 reply 返回 403
  PASS 非参与方 close 返回 403
  PASS 非 human 角色注册 Agent 返回 403
  PASS 非 human 角色修改群主配置返回 403
  PASS 非 human 角色急停返回 403
5) 起飞前检查（不真跑模型）
  PASS 注册 consult Agent 成功
  PASS cwd 不存在 → status failed
  PASS 报错说明是工作目录不存在
  PASS 可执行文件找不到 → status failed
  PASS 报错说明找不到可执行文件
  PASS 失败线程状态为 failed
6) close_thread + stop
  PASS close 成功
  PASS 重复 close 返回 400
  PASS stop 返回 killed
7) 异步 ask (wait=false) + 长轮询
  PASS 异步 ask 立即返回 pending + asyncConsult
  PASS 长轮询拿到 completed + answer

冒烟测试全部通过
1) 注册 worker 与假群主
  PASS worker 注册成功
  PASS quorum 注册成功
  PASS 旧角色名 steward 仍可注册（201）
  PASS 旧角色名 steward 归一为 quorum
  PASS claude Agent 注册成功（用于 MCP 元数据）
  PASS claude Agent 带 MCP target/configFile
  PASS MCP 示例不含 token
  PASS /v1/config 也带 MCP 元数据
  PASS generic Agent 的 MCP 元数据为 null
  PASS 普通 ask 直连群主被拒（400）
  PASS 旧角色 Agent 同样拒绝普通 ask（400）
2) 用旧配置键 steward 打开群主并手动巡检（兼容层）
  PASS 旧 steward 配置键仍能驱动巡检
2b) 迁移到新配置键 quorum
  PASS 新 quorum 配置键巡检成功
  PASS 动作数 0
2c) 派发、去重与贴条拒绝
  PASS 巡检成功
  PASS 动作数 3
  PASS 执行 1 条（重复派发与不存在的线程被拒）
  PASS 两次重复派发中的第二次被拒（冷却或目标正忙）
  PASS 快照提示词已送到假 pi
  PASS 提示词包含 worker 与 quorum
3) 派发线程与群聊公告
  PASS 产生了 quorum -> worker 线程
  PASS worker 的答案已回写并完成
  PASS 线程里含 question + answer（群主公告不混入答案）
  PASS 群聊频道有群主公告
  PASS 有 quorum.dispatch 审计事件
  PASS 有 quorum.dispatch_finished 审计事件
4) @steward（旧名）触发巡检
  PASS 群聊发言成功
  PASS @steward 触发了巡检
  PASS @steward 的那轮巡检已结束
  PASS 群主回应已进群聊频道
5) 线程 note 里的 @steward 也能触发
  PASS 线程贴条成功（note）
  PASS note 里的 @steward 触发了巡检
5b) @Quorum 也能触发
  PASS 群聊发言成功（@Quorum）
  PASS @Quorum 触发了巡检
6) suggest 模式不执行派发
  PASS suggest 巡检成功
  PASS suggest 模式把动作记为建议
  PASS suggest 模式没有产生新线程
7) CLI 与 HTTP 兼容层（旧名 steward）
  PASS agent-hub chat 能读到群主公告
  PASS agent-hub chat 显示群主对外名称 Quorum
  PASS agent-hub quorum status 返回 JSON
  PASS agent-hub steward status（旧名别名）同样返回 JSON
  PASS GET /v1/steward/status（旧路径）仍可用
  PASS POST /v1/steward/review（旧路径）仍可触发巡检
  PASS quorum init 注册 pi 群主
  PASS quorum init 的显示名为 Quorum
  PASS quorum init 写入源码构建的 pi 路径
  PASS quorum init 写入模型与未启用状态
  PASS quorum init 的配置键是 quorum（不再是 steward）
8) 真实 pi 构建产物可启动（无凭据时应明确报错，不烧额度）
  PASS vendor/pi CLI 输出版本号
  PASS 无凭据时 pi 明确提示 No API key
9) 方案 C：浏览器中继（无模型、不碰真网页）
  PASS JSON 前后带叙述文字仍能解析（parseDecision 加固）
  PASS browse 补丁被接受且越界值被夹
  PASS browse 白名单归一化（小写、去空、剔脏项）
  PASS 白名单传空数组保持为空（不回退默认）
  PASS browse 传非对象被拒绝
  PASS 关闭时 mcp.json 条目被显式断开
  PASS 工具白名单只有 10 个且含 take_snapshot / press_key，不含 click
  PASS wrapper 拒绝清单含 evaluate_script 和 click，且不含 press_key
  PASS wrapper 指向仓库内脚本
  PASS 额度用尽时 browse_blocked 有明确原因
  PASS 额度用尽时条目仍是断开态
  PASS status 暴露 browse 段与 wrapper 就绪标志
  PASS status 暴露巡检小时预算
  PASS 巡检小时上限阻断自动巡检

群主 Quorum 冒烟测试全部通过
PASS label 稳定且按 home 区分
PASS plist 含运行参数 / KeepAlive / 日志路径，且不含 token
PASS plist 对 XML 特殊字符转义
PASS servicePaths 的日志路径在 home/logs 下
PASS env 文件解析：引号、注释、不覆盖已有值
PASS 打包脚本锁 Electron 版本、非 macOS 早停、签名/出盘失败即非零
PASS CLI service install --dry-run 输出 plist 且不写 plist
PASS doctor 在临时 home 上输出结构化检查（16 项）
PASS doctor 对未初始化 home 报 hub.json 尚未创建
PASS waitForPortRelease：占用时不返回成功，释放后返回成功
service smoke total: 10 passed, 0 failed
PASS 中继子进程全程存活（未因脏输入崩溃）
PASS list_pages 放行
PASS 非白名单 URL 拒绝
PASS 白名单 URL 放行
PASS click 被拒绝
PASS press_key 非 Enter 被拒绝
PASS press_key Enter 放行
PASS 超过单次调用上限拒绝
PASS JSON-RPC 批处理请求被拒绝
PASS 审计文件记录了放行与拒绝（含超限与批处理）
guard smoke: 全部通过
  ok  无 token 得 401
  ok  错 token 得 401
  ok  带 token 得 200
  ok  schema_version=1
  ok  hub.online=true
  ok  hub.quorum_running=true
  ok  a-work=busy（working 线程）
  ok  a-fail=failed（24h 内）
  ok  a-done=done（窗口内 completed）
  ok  a-idle=idle（无线程）
  ok  human=waiting（manual open）
  ok  quorum=busy（status.running）
  ok  human.waiting_on_you=true
  ok  attention 倒序 [failed_thread, pending_manual]
  ok  stats open=2 completed=1 failed=1 pending_manual=1
  ok  替身收到状态改写
  ok  quorum busy→failed 事件
  ok  刷新后 quorum=failed
  ok  attention 增加 quorum_error
[status-smoke] 全部通过
1) GET /v1/hosts 结构
  PASS 返回 200
  PASS terminals 覆盖 5 个已知终端 id
  PASS 每个终端项有 id/name/appPath/installed
  PASS 本机至少探测到一个已安装终端（Warp/WarpOss）
  PASS agents 是数组且每项有 id/command/installed
  PASS 默认终端为 warp
  PASS 探测到至少一个已安装 CLI Agent（本机 node 也算 generic，跳过则宽松断言）
2) 默认终端可改可读
  PASS PATCH /v1/config 返回 200
  PASS 默认终端已变为 iterm2
  PASS 非法终端名返回 400
3) CLI hosts 子命令（本地扫描，不连 Hub）
  PASS CLI 退出码 0
  PASS CLI 输出含终端区与 Agent 区
  PASS CLI --json 输出可解析且含 terminals/agents

hosts-smoke: 全部通过
1) 静态 token 仍可用（兼容已安装 MCP 配置）
  PASS GET /v1/agents 200
  PASS 静态 token 可过会诊路由（404 即鉴权通过）
2) 签发只读会话令牌
  PASS POST /v1/sessions 201
  PASS 返回 token/expiresAt/capabilities
3) cap 鉴权
  PASS read cap：GET /v1/agents 200
  PASS read cap：POST /v1/ask 403
  PASS read cap：POST /v1/reply 403
  PASS orchestrate cap：POST /v1/ask 到达业务层（404）
  PASS orchestrate 会话不能再签发会话（403）
  PASS submit cap：POST /v1/reply 到达业务层（404）
4) 过期与篡改
  PASS 过期令牌 401
  PASS 同 secret 签发的未过期令牌 200
  PASS 篡改签名 401
  PASS 会话令牌可读线程列表
5) secret 文件权限
  PASS session-secret 存在且权限 0600

session-smoke: 全部通过
1) 老库（无新列）打开不炸并自动迁移
  PASS 老线程可读
  PASS 老线程 sessionId 为 undefined（未写列）
2) thread 新列可写可读
  PASS sessionId 落库
  PASS parentThreadId 落库
  PASS updateThread 可改 sessionId
3) delegations CRUD 与幂等
  PASS getDelegation 命中
  PASS getDelegationByRequestId 命中
  PASS 不同发起方不串单
  PASS updateDelegation 生效
  PASS 同一 (fromAgent, clientRequestId) 唯一索引拒绝重复
4) listDelegations
  PASS 列表含 1 条

store-smoke: 全部通过
  PASS 注册 echo-worker 201
  PASS 注册 slow-worker 201
1) delegate wait 模式基本链路
  PASS 返回 200
  PASS 有 taskId/childThreadId
  PASS answer 含 worker 回显
  PASS status completed
2) 幂等重放
  PASS 同一 taskId
  PASS receipt=true
  PASS 没有重复建线程（仍 1 条）
3) worktree 隔离
  PASS worktree 委派成功
  PASS 子进程 cwd 指向 worktree
  PASS 任务单记录 worktree 路径
  PASS git 视角 worktree 已登记
  PASS 注册 ng-worker 201
  PASS 非 git 目录 worktree 委派返回 400
4) async 模式 + task_status 轮询
  PASS async 立即返回 running
  PASS 轮询时状态 running 且 next=wait_for_wakeup
5) task_cancel
  PASS 取消返回 killed=1
  PASS 任务状态 canceled
6) 权限天花板（只读发起方 + 写角色必须 worktree）
  PASS 注册 reader 201
  PASS 只读父 + implementation + shared → 403
  PASS 只读父 + implementation + worktree → 放行
7) 会话令牌只能以声明的 cap 调用
  PASS read cap 调 delegate → 403

delegate-smoke: 全部通过
  PASS 注册 steer-worker 201
  PASS 注册 fake-claude 201
1) auto：空闲线程直接起一轮
  PASS auto 返回 sending
  PASS 第二轮答复含 AUTO-FOLLOW
2) queue：运行中入队，首轮结束后自动执行
  PASS queue 返回 queued
  PASS 队列消息已被执行（出现 QUEUED-MSG）
3) steer：运行中插话透传 stdin
  PASS steer 返回 steered=true
  PASS 同一回合答复同时含任务与插话内容
4) restart：杀旧轮起新轮，迟到输出让位
  PASS restart 返回 killed>=1
  PASS 新轮答复含 RESTARTED-MSG
  PASS 旧轮迟到输出没有污染线程（无 RESTART-TASK 答复）
5) claude --resume 会话恢复
  PASS 首轮拿到 session_id
  PASS 续接轮注入了 --resume sess-fixed-1

thread-send-smoke: 全部通过
  PASS 注册 qa-worker 201
  PASS 注册 schema-worker 201
1) 子任务反向提问上浮与代答
  PASS wait 提前返回 hasPendingQuestion
  PASS 答复里剥掉了 QUESTION 标记
  PASS 任务单挂着待决问题
  PASS 选项已带回
  PASS pending read 返回问题
  PASS respond 返回 resumed
  PASS 代答后任务完成
  PASS 子线程含代答消息与最终结论
2) outputSchema 校验（兜底提取 + submit_output）
  PASS delegate 200
  PASS 合规 json 代码块被提取并校验通过
  PASS 缺必填字段 → 400 + 字段级错误
  PASS 补齐后 submit_output 200
  PASS output 已更新
  PASS 不合规输出记 outputError 且含字段路径
3) thread_read 游标分页
  PASS 第一页 1 条且有 nextCursor
  PASS 第二页不重复且推进
  PASS 翻页收敛（末页无 nextCursor）
  PASS 翻页无重复消息
  PASS 翻页覆盖全部消息（5 条）

output-smoke: 全部通过
1) 默认预算（16000 token）
  PASS threadRef 形如 <quorum-thread://thr_xxx>
  PASS token 估算不超 16000 预算
  PASS 原始需求取自首条 question
  PASS 问答对最多 10 对且每条截断
  PASS 关键结果行不超过 240 字符
  PASS 关键结果抓到了 exit code / PASS 行
  PASS 文件清单含上下文包与正文路径
2) 小预算压限
  PASS budget=200 时问答对收敛到 1 对
  PASS 小预算的 token 估算显著小于默认
3) 原文仍可按游标取回
  PASS 20 条消息一条不少
  PASS 被省略的长文仍在原文里（651 字符原文）

handoff-smoke: 全部通过
1) initialize / 通知
  PASS initialize 200
  PASS 返回 protocolVersion/serverInfo/capabilities
  PASS 通知返回 202 空体
2) tools/list
  PASS 16 个工具全部在目录里
  PASS delegate_task 带 inputSchema 与必填
3) tools/call orchestrator_capabilities
  PASS 返回可解析的 agents 清单
  PASS 带 limits 与推荐角色
4) tools/call delegate_task 全链路
  PASS 注册 echo-mcp 201
  PASS 委派成功且拿到 taskId
  PASS answer 含 echo 回显
  PASS task_status 一致
5) 鉴权与错误码
  PASS 无 token 401
  PASS read cap 调 delegate_task → -32000
  PASS read cap 调 capabilities → 正常
  PASS 未知方法 -32601
  PASS 未知工具 -32602

mcp-http-smoke: 全部通过
1) initialize
  PASS 返回 serverInfo
2) tools/list
  PASS 工具数 >= 16
  PASS 含编排 10 件套
3) tools/call orchestrator_capabilities（经 stdio → Hub /mcp）
  PASS 返回 agents 清单
  PASS isError 未置位
4) tools/call delegate_task（业务校验经垫片透传）
  PASS 注册 manual Agent 201
  PASS 委派给 manual 身份被拒并给出原因

mcp-shim-smoke: 全部通过
1) 文件与结构
  PASS omb.html/css/js 均存在
  PASS HTML 含 #sidebar
  PASS HTML 含 #roster
  PASS HTML 含 #quorumRow
  PASS HTML 含 #agentRows
  PASS HTML 含 #chatColumn
  PASS HTML 含 #peerDrawer
  PASS HTML 含 #composerInput
  PASS HTML 含 #btnToggleSidebar
  PASS HTML 含 #memberFaces
  PASS omb.html 是唯一入口（无 index.html 引用）
  PASS 旧工作台文件已移除
  PASS omb.html 不再有返回工作台入口
2) 令牌（与 OMB 源码一致）
  PASS CSS 含 --app:#121212
  PASS CSS 含 --panel:#0e0e0e
  PASS CSS 含 --card:#1f1f1f
  PASS CSS 含 --ink:#f5f5f5
  PASS CSS 含 --bubble-user:#5a5a5a
  PASS CSS 含 --accent:#1084fe
  PASS CSS 含 Daylight app
  PASS CSS 含 sidebar 280px
  PASS CSS 含 rail 88px
  PASS JS 语法可被 node --check 解析
3) 组件与交互
  PASS JS 含 drawHud
  PASS JS 含 STATUS_COLOR
  PASS JS 含 renderRoster
  PASS JS 含 renderMessages
  PASS JS 含 openDrawer
  PASS JS 含 exchange
  PASS JS 含 boot
  PASS 含 18px 气泡与 22px composer
  PASS 含 440px PeerExchange 抽屉
  PASS 含 415 字重与 Geist 字体
  PASS 含五态颜色
  PASS 含 reduced-motion 降级
4) 壳内真实数据接入
  PASS omb.html 先加载 omb-data.js
  PASS 适配器含 loadAgents
  PASS 适配器含 loadMessages
  PASS 适配器含 sendGroupMessage
  PASS 适配器含 statusSnapshot
  PASS 适配器含 window.shell
  PASS 浏览器回落 mock（无 shell 时，浅拷贝防污染）
  PASS omb.js 用适配器渲染 roster
  PASS omb.js 发送走 shell.sendGroupMessage
  PASS 壳只加载 omb.html（legacy 回退已下线）
  PASS macOS 背景透明以透出 vibrancy
  PASS 应用外壳透明
  PASS 左侧栏半透明 + backdrop-filter
  PASS 主体舞台保持实色
  PASS 设置页与原生视图保持实色
  PASS 消息气泡与输入框保持实色
  PASS 输入框在正常流内（不再绝对浮层）
  PASS 聊天区不再为浮层留 120px 底部 padding
4.5) roster 数据契约（时间与等待）
  PASS rosterMember 透传 state_since
  PASS rosterMember 透传 last_event_age_s
  PASS aggregateMembers 保留 members 原始数组
  PASS omb-data.js 无 working 别名残留
  PASS omb.js 无 working 别名残留
  PASS omb.js 定义 STATE_META 五态
  PASS omb.js 定义 relTime
  PASS relTime 支持 刚刚/m/h/d 四档
4.6) 设置页说明文字（T3 借鉴）
  PASS 默认终端有说明文字
  PASS 群主开关有说明文字
  PASS 模型有说明文字
  PASS 皮肤有说明文字
  PASS 设置样式有 settings-hint
  PASS 未安装终端显示原因且 radio 原生禁用
  PASS roster 行使用 row-meta 槽位
  PASS roster 行渲染等待徽标
  PASS 等你状态合并进待你回复徽标
  PASS 等待徽标带 data-kind="wait"
  PASS 聚合行有展开箭头
  PASS 聚合行可展开成员
  PASS relTime 对 null 返回空串（不谎报刚刚）
4.7) bug 修复回归
  PASS peer 抽屉用 threadId 拉真实线程
  PASS 子成员查找遍历聚合 members
  PASS 群聊频道 SSE 事件主动重载
4.8) 安全 Markdown 与 @Agent 提及
  PASS markdown 模块存在
  PASS markdown 无 innerHTML 注入
  PASS markdown 用 textContent 建节点
  PASS markdown 只是 http(s) 放行
  PASS 代码块有复制按钮并走壳桥
  PASS 外链走 openExternal
  PASS 气泡接入 markdown 渲染
  PASS 抽屉接入 markdown 渲染
  PASS 用户气泡保持纯文本
  PASS omb.html 引入 markdown 模块且在 omb.js 之前
  PASS 提及菜单容器存在
  PASS 提及按 isComposing 守卫
  PASS 提及候选来自 rosterCache
  PASS 提及候选按已输入内容过滤
  PASS 光标横移会关闭提及菜单
  PASS 提及只认行首/空格后的 @
  PASS 提及支持上下键/回车/Tab/Esc
  PASS 提及插入后恢复光标
  PASS 提及菜单样式存在
4.9) F2/F3 扫描与添加 Agent
  PASS 候选列表支持 candidates
  PASS 未添加候选渲染添加按钮
  PASS 添加走壳桥 addAgent
  PASS 已注册标记为已添加
4.10) F4/F5 布局切换与图标
  PASS 布局切换按钮存在
  PASS probeList 带 data-layout
  PASS 布局偏好持久化
  PASS 图标库存在且为内联 SVG
  PASS 合理图标名已引用
  PASS 设置齿轮已换成 wrench 图标
  PASS 网格布局样式存在
4.11) F7/F10 首页精简与左下入口
  PASS 未注册 Agent 不进主页 roster
  PASS 左下只保留单一设置入口
  PASS 设置入口文案为设置
4.12) F11 运行限制设置
  PASS 限制分区存在
  PASS 限制项带 aria-describedby
  PASS 保存走壳桥 setLimits
  PASS 限制项回填自 getConfig
  PASS 后端 PATCH 支持 limits
4.13) F1 历史数据清理
  PASS 数据维护分区存在
  PASS 清理范围三项可选
  PASS 清理走壳桥 purgeHistory
  PASS 后端提供 purge 端点且不动 Agent
4.14) F8 首次安装引导
  PASS 引导容器存在
  PASS 引导三步字段存在
  PASS 引导为全屏向导（tab + 上一步）
  PASS 完成后写向本地标记
  PASS 完成走壳桥保存凭据与终端
  PASS 引导样式存在
5) sidebar linkage (phase 3)
  PASS omb.js routes selection
  PASS adapter has thread loading
  PASS adapter has native routing
  PASS routing covers terminal/web/desktop/detail
  PASS CLI runtimes route to default terminal
  PASS terminal bridge via openTerminalPane
  PASS desktop check handles Record shape (desktoppane:apps returns object)
  PASS desktop checked before web
  PASS built-in xterm/pty removed
  PASS terminal slot container present
  PASS native view containers
  PASS css has native view styles
6) thread selection follow
  PASS follow state declared
  PASS thread follow functions
  PASS thread row selected class
  PASS event-driven refresh on followed thread
  PASS thread chip in markup and css
  PASS chip closes back to group
7) T2 品牌与活体 HUD
  PASS 品牌渲染模块存在
  PASS 品牌素材齐全
  PASS HUD 展开 40px / Rail 52px
  PASS Bot 动态 import 且带 dispose
  PASS Bot 滚出视口保留 observer 订阅（滚回可重挂）
  PASS 探测含 qoder/DSH/codex 桌面应用
  PASS 探测仅在有证据时标 installed
  PASS 原厂 logo 与消息头像接入
8) T5 设置视图与顶栏真操作
  PASS 设置视图容器
  PASS 终端单选与探测清单
  PASS 默认终端持久化走 patchConfig
  PASS 急停按钮与巡检接线
  PASS 模型名来自 getConfig
  PASS 审批卡真实提交 replyThread
9) T7 检阅修复回归
  PASS .speaker-avatar 有 overflow:hidden
  PASS .speaker-avatar img 受容器约束
  PASS .member-face 有 overflow:hidden
  PASS .member-face img 受容器约束
  PASS .quorum-mark 有 overflow:hidden
  PASS .quorum-mark img 受容器约束
  PASS renderFaces 不再 disposeAllHudBots
  PASS observer 回调判重 botMarks.has
  PASS releaseBot 支持 unobserve
  PASS 群主开关走 setQuorumConfig
  PASS 模型按 current 结构读取
  PASS 模型下拉有候选列表
  PASS 模型清单由后端 PI_PROVIDERS 提供
  PASS showConsultation 先 hideSettings
  PASS showAgentNative 先 hideSettings
  PASS btnModel 打开设置页
  PASS loadMessages 读 groupMessages
  PASS 壳内隐藏手画交通灯 + 拖拽区
  PASS appDirs 含系统 Utilities
  PASS resolveTerminal 含系统 Utilities
10) T4 模型凭据与偏好持久化
  PASS HTML 含 #quorumBaseUrl
  PASS HTML 含 #quorumApiKey
  PASS HTML 含 #quorumSaveModel
  PASS HTML 含 #quorumModelStatus
  PASS BaseURL 为文本输入
  PASS API Key 为密码输入（不回显明文）
  PASS BaseURL 控件带 aria-describedby
  PASS API Key 控件带 aria-describedby
  PASS BaseURL 说明文字存在
  PASS API Key 说明文字存在
  PASS 保存按钮带 aria-describedby
  PASS 保存按钮文案为「保存凭据」
  PASS 说明文字不是挂在 label 上
  PASS 凭据行有单句中文说明（settings-hint）
  PASS 保存走 shell.saveQuorumModel
  PASS 保存按钮已接线
  PASS 成功反馈写到 status 节点
  PASS 失败展示后端错误
  PASS 保存后刷新 #btnModel
  PASS 保存后刷新 apiKeyMask（走 refreshSettings）
  PASS 留空 Key 走沿用分支（不发整包）
  PASS API Key 永不写入 value（只写 placeholder 掩码）
  PASS BaseURL 自动回填 current.baseUrl
  PASS localStorage 键 quorum.omb.skin
  PASS localStorage 键 quorum.omb.sidebarState
  PASS localStorage 键 quorum.omb.sidebarWidth
  PASS 偏好读写包在 try/catch 中
  PASS 宽度钳制 200..420
  PASS 非数字宽度回落到默认值
  PASS 拖拽结束才落盘宽度
  PASS 折叠态变更即持久化
  PASS 切皮肤即持久化
  PASS boot() 首次渲染前恢复偏好
  PASS 皮肤说明不再写「仅本次会话」
  PASS 皮肤说明改为自动记住
11) F12/F13 输入框与附加菜单
  PASS F12 composer 输入框带 .composer-input
  PASS F12 鼠标 focus-within 不再加高亮环
  PASS F12 键盘焦点由 :has + data-focus-modality="key" 画 2px 环
  PASS F12 鼠标焦点收敛为无环（pointer 只留基础阴影）
  PASS F12 输入方式在 bind() 里接线（mousedown=pointer / keydown=key）
  PASS F12 不再把 composer 塞进旧的高亮 box-shadow 组合选择器
  PASS F12 强制颜色模式保留 outline 兜底
  PASS F12 不支持 :has 时退回 textarea 自身细环
  PASS F13 #btnPlus 有 aria 菜单关联
  PASS F13 bindPlusMenu 有真实 click handler 并切换 aria-expanded
  PASS F13 附加菜单在 bind() 中调用（不是只有定义）
  PASS F13 附加菜单含 @/代码块/清单三个动作
  PASS F13 三个模板定义齐全
  PASS F13 插入后聚焦 textarea 并校正光标
  PASS F13 插入后补发 input 事件（@ 模板才唤起提及菜单）
  PASS F13 菜单支持 Esc 关闭并把焦点还给按钮
  PASS F12 只有 Tab 才切回键盘焦点（点完接着打字不炸出高亮）

omb-smoke: 全部通过
1) 四家 install --dry-run
  PASS dsh dry-run 退出码 0
  PASS dsh dry-run 日志/预览不含真实 token
  PASS dsh dry-run 未写配置
  PASS claude dry-run 退出码 0
  PASS claude dry-run 日志/预览不含真实 token
  PASS claude dry-run 未写配置
  PASS codex dry-run 退出码 0
  PASS codex dry-run 日志/预览不含真实 token
  PASS codex dry-run 未写配置
  PASS opencode dry-run 退出码 0
  PASS opencode dry-run 日志/预览不含真实 token
  PASS opencode dry-run 未写配置
2) 四家写入 + 幂等重复
  PASS dsh 写入退出码 0
  PASS dsh 写入输出 日志/预览不含真实 token
  PASS dsh 配置不含真实 token 之外的展示泄漏
  PASS dsh managed block 完整
  PASS dsh 重复写入退出码 0
  PASS dsh 重复写入内容不变
  PASS claude 写入退出码 0
  PASS claude 写入输出 日志/预览不含真实 token
  PASS claude 配置不含真实 token 之外的展示泄漏
  PASS claude HTTP 条目为 quorum
  PASS claude 重复写入退出码 0
  PASS claude 重复写入内容不变
  PASS codex 写入退出码 0
  PASS codex 写入输出 日志/预览不含真实 token
  PASS codex 配置不含真实 token 之外的展示泄漏
  PASS codex 双入口 + profile + omit_tools_from
  PASS codex 重复写入退出码 0
  PASS codex 重复写入内容不变
  PASS opencode 写入退出码 0
  PASS opencode 写入输出 日志/预览不含真实 token
  PASS opencode 配置不含真实 token 之外的展示泄漏
  PASS opencode remote 条目为 quorum
  PASS opencode 重复写入退出码 0
  PASS opencode 重复写入内容不变
3) opencode --session-key 隔离
  PASS session-key alpha 写入成功
  PASS session-key beta 写入成功
  PASS 两会话键并存
4) uninstall / rollback
  PASS dsh uninstall 退出码 0
  PASS dsh uninstall 清掉配置
  PASS dsh rollback 退出码 0
  PASS dsh rollback 恢复原内容
  PASS dsh 生成备份文件
  PASS claude uninstall 退出码 0
  PASS claude uninstall 清掉配置
  PASS claude rollback 退出码 0
  PASS claude rollback 恢复原内容
  PASS claude 生成备份文件
  PASS codex uninstall 退出码 0
  PASS codex uninstall 清掉配置
  PASS codex rollback 退出码 0
  PASS codex rollback 恢复原内容
  PASS codex 生成备份文件
  PASS opencode uninstall 退出码 0
  PASS opencode uninstall 清掉配置
  PASS opencode rollback 退出码 0
  PASS opencode rollback 恢复原内容
  PASS opencode 生成备份文件
5) 老键清理
  PASS claude 清理旧 agenthub 键
  PASS opencode 清理旧 agenthub 键
  PASS claude uninstall 同时删除 quorum/agenthub
5) /mcp?profile=standard|direct 过滤
  PASS 无 profile 返回全量 16 工具
  PASS standard 排除 delegate_task/thread_wait
  PASS direct 只含 delegate_task/thread_wait
  PASS 未知 profile → -32602

mcp-install-smoke: 全部通过
  INFO TypeScript module imported directly by Node strip-types
  PASS extension written to <home>/cache/quorum-pi-mcp-extension.ts
  PASS generator has zero Quorum imports
  PASS runtime crypto import node:crypto
  PASS no hard 60s timeout
  PASS idempotent rewrite skipped when hash unchanged
  PASS generated extension syntax parses
  PASS initialize + tools/list registered Hub tool as native Pi tool
  PASS tools/call forwarded and isError/content accurate
  PASS result with normal signal is not marked error
  PASS AbortSignal cancellation propagates through fetch (no 60s wait)
  PASS cancellation observed promptly
  PASS revoked token is rejected before any tool registers
  PASS revoked token path reports 401 when invoked

pi-mcp-extension-smoke: 全部通过

> agent-hub-shell@0.2.0 build
> tsc -p tsconfig.json


> agent-hub-shell@0.2.0 status-ipc-smoke
> npm run build && node scripts/status-ipc-smoke.cjs


> agent-hub-shell@0.2.0 build
> tsc -p tsconfig.json

  ok  status:snapshot 已注册
  ok  status:state 已注册
  ok  既有 shell:snapshot 未被破坏
  ok  status:snapshot 透传快照
  ok  status:state 透传服务状态
  ok  StatusClient=null 不抛错
  ok  StatusClient=null → snapshot null
  ok  StatusClient=null → state null
  ok  preload 暴露 window.shell
  ok  preload 暴露 statusSnapshot
  ok  preload 暴露 statusState
  ok  preload 暴露 onStatusEvent
  ok  preload 暴露 onStatusState
  ok  preload.statusSnapshot 走 status:snapshot
  ok  既有 preload.snapshot 仍在
  ok  既有 preload.onEvent 仍在

[status-ipc-smoke] 全部通过

> agent-hub-shell@0.2.0 status-smoke
> npm run build && node scripts/status-smoke.cjs


> agent-hub-shell@0.2.0 build
> tsc -p tsconfig.json

  ok  二进制定位 + spawn + ready 门闩
  ok  available=true
  ok  online=true
  ok  快照非空
  ok  schema_version=1
  ok  五态 · busy（working 线程）
  ok  五态 · busy（quorum 巡检中）
  ok  五态 · waiting（manual open）
  ok  五态 · failed（24h 内）
  ok  五态 · done（窗口内 completed）
  ok  五态 · idle
  ok  attention 队列非空
  ok  attention 含 pending_manual
  ok  attention 含 failed_thread
  ok  attention 按 age 倒序
  ok  版本一致 → 无 warning
  ok  SSE 事件到达 renderer 侧
  ok  事件含 agent.state_changed
  ok  事件 seq 单调递增（去重）
  ok  注入错误后 quorum → failed
  ok  attention 增加 quorum_error
  ok  listen 端口在 7677..7687
  ok  stop() 后 Go 子进程已退出（无孤儿）
  ok  版本不匹配 → warning
  ok  版本不匹配不阻断（仍 available）
  ok  warning 含期望与实际
  ok  二进制缺失不抛错
  ok  二进制缺失 → available=false
  ok  二进制缺失 → 无 error（静默）
  ok  二进制缺失 → snapshot 返回 null（供回落）

[shell-status-smoke] 全部通过 exit=0 / 0 FAIL、 全过、 exit=0；实测 hub.db 全表清零（threads/messages/group_messages/delegations/events=0）。
> - **外部检阅 P0/P1/P2 收口（`8826b61`）**：
>   - **P0-1 代码块崩溃**：`1e7eb0a` 把 `omb-markdown.js` 的 `var head` 改名为 `const headEl` 时漏改三处引用，任何含围栏代码块的 Agent 消息都会抛 `ReferenceError: head is not defined` 并中断整轮渲染。已修，并在 `omb-accept.cjs` 新增「5b) Markdown 运行时渲染」真执行测试（代码块/表格/XSS 载荷/`javascript:` 链接 4 项），静态正则再也盖不住这类悬空引用。
>   - **P0-2 旧产物**：`dist-app` 里是修复前的包。已 `rm -rf dist-electron dist-app` 后重建，确认包内含 `headEl` 与 `shell:copyText`，且清掉了 tsc 遗留的 `cli-pane.js`。
>   - **P1-3 真实 Hub 写权限**：`acceptEdits` 之前只加在 E2E 脚本自拼的 wake 上，用户真实注册的 claude Agent 在 worktree 委派写代码时仍会被拒。现在 `Orchestrator.runTurn` 对 `runtime==='claude' && worktree && role ∈ {implementation,test}` 剔除 `--disallowedTools` 并补 `--permission-mode acceptEdits`；普通只读会诊实例不受影响。
>   - **P1-4 mcpUrl 端口**：`OrchestratorDeps` 从来没有 `port` 字段，强转只会永远回落 7676；改为读 `getConfig().port`。
>   - **P2 清理**：删除约 4MB 无引用的 `Hack-*.ttf` / `Roboto-*.ttf`；README 目录树与许可段、DELIVERY 产物名与许可行、`shell/package.json` 描述、`ipc.ts` 旧注释一并更新。
>   - 验证：`npm run verify` exit=0 / 0 FAIL；`omb-accept` **29 PASS / 0 FAIL**（含新增 4 项 Markdown 运行时断言）；`e2e:live:dry` exit=0；重打包产出 `Quorum.app` + `Quorum-0.2.0-arm64.dmg`（145MB，ELECTRON 44.7.0 VERIFY ok）。
> - **v5 OCR 的 medium 收口（`37e2a77`）**：18 条 medium 全部处理，其中三条是会影响真实使用的真缺陷：(1) `mcp-info` 的 Pi 配置路径错写 `~/.pi/mcp.json`，而 Pi 实际读 `~/.pi/agent/mcp.json`——设置页因此恒显示未安装；(2) `mcp-install-smoke` 的 `spawn/waitForHealth/hub.json` 都在 `try` 之前，health 超时或 human 缺失会泄漏 Hub 子进程并占住 7811 端口；(3) `pi-mcp-extension-smoke` 的 fallback 导入用 `new URL('../' + 绝对路径)`，会把 `/tmp` 解析成 `<repo>/tmp` 导致 MODULE_NOT_FOUND。其余为 `e2e` 的 dry-run 语义（无 CLI 时应通过而非失败）与重复计数，以及前一提交已完成的 preload 死桥接、嵌套三元、提及过滤等。修复后 `npm run verify` exit=0 / 0 FAIL、`omb-accept` 25 PASS / 0 FAIL、两个新 smoke 与 `e2e:live:dry` 全通过。
> - **v5 收尾的 OCR 评审**：范围 `3ae68f4..b7a66d3`（30 文件 / 30 完成 / 0 失败）→ **0 critical / 7 high / 18 medium**；全部 high 与关键 medium 已在 `666afbf`、`1e7eb0a` 修复：(1) 恢复缺失的 `shell:copyText` IPC（否则 Markdown 复制按钮永远失败）；(2) 重新生成 `shell/package-lock.json`（否则 `npm ci` 与 CI 双 job 必挂）；(3) E2E worktree 路径改 `<cwd>/.agent-hub/worktrees`、初始化带 `.gitignore` 忽略 `.agent-hub/`、MCP 参数改 snake_case `thread_id`；(4) Pi 注入扩展时剔除 `--no-tools/--no-mcp/--no-extensions`（否则扩展工具被整体过滤，桥接形同虚设）；(5) 临时 token TTL 按回合超时签发（`min(3600, max(180, timeoutS+60))`），避免长任务中途 401；(6) `orchestration` 把 Pi 设置移进 `try` 保证 `finally` 清理；(7) 清理 preload 里 `onPtyData/onPtyState` 死桥接与 `terminal-pane-test` 脚本残留；(8) 嵌套三元改辅助函数 `filterToolsByProfile`；(9) 提及候选按已输入内容过滤、光标横移关闭浮层；(10) `omb-markdown.js` 迁到 `const/let`；(11) E2E 增加 `INCONCLUSIVE` 退出码 2 并在 spawn 失败时杀 Hub 进程。修复后 `npm run verify` exit=0 / 0 FAIL、`omb-accept` 25 PASS / 0 FAIL。
> **2026-11-27 更新（v5 日常化 M1–M3）**：
> - **M1 T1 MCP 安装器升级**：`InstallTarget` 增 `codex`；claude 默认写 HTTP `mcpServers.quorum`（`--transport stdio` 保留老客户端兼容），codex 写 `~/.codex/config.toml` 托管块并注册 `quorum` / `quorum-direct` 双入口，opencode 升为 remote HTTP 且支持 `--session-key` 会话隔离；`POST /mcp` 增 `?profile=standard|direct` 工具集过滤（不传仍返全量 16 工具）；`mcp-info` 补 codex/pi 探测，所有 snippet 与预览脱敏 token。
> - **M1 T2 Pi 动态 RPC 扩展桥接**：新增 `src/pi-mcp-extension.ts`，按内容哈希生成自包含扩展到 `~/.agent-hub/cache/`，把 Hub MCP 工具注册成 Pi 原生工具并透传 `AbortSignal`，绕开 pi mcp.json 的 60s 硬超时；每回合签发绑定 (agentId, childThreadId, caps) 的临时 token，回合结束立即吊销（`session.ts` 增 `revokeSession`，只存 sha256）。
> - **M1 T3 真实端到端联调**：新增 `scripts/live-interconnect-e2e.mjs`（`npm run e2e:live`，opt-in 不进 verify），`--dry-run` 验管道，真实路径跑 worktree 隔离委派 → 多轮追问 → 分页读 → 交接包，并断言主工作区 git status 干净。
> - **M2 T4 设置页凭据与偏好持久化**：设置页新增 BaseURL / API Key / 「保存凭据」（掩码只进 placeholder，不回填明文；留空只改模型）；皮肤、侧栏折叠态与宽度用 localStorage 持久化（`try/catch` 防隐私模式，宽度钳制 200–420），boot 首帧前恢复避免闪烁。
> - **M2 T5 安全 Markdown 与 @Agent 提及**：新增 `web/omb-markdown.js`，全程 DOM API + `textContent`，零原始标记注入；支持围栏代码块（含复制，走壳桥）、行内代码、加粗、列表、表格、http(s) 外链（走 `openExternal`，拒绝 javascript:/file:）；输入框 `@` 弹候选（`isComposing` 守卫，不干扰中文 IME），支持上下键/回车/Tab/Esc。
> - **M2 T6 Geist 字体**：引入 SIL OFL 1.1 的 `GeistVariable.woff2` / `GeistMonoVariable.woff2`（约 70KB/个）与许可，`@font-face` `font-weight: 100 900` / `font-display: swap`，正文 415 / 列表 500 / 标题 600 三档字重真实生效。
> - **M3 T7 剥离原生依赖**：删除 `cli-pane.ts` 与所有 `ptypane:*` IPC，移除 `node-pty` / `@xterm/*` / `@electron/rebuild`，`postinstall` 精简为 `ensure-electron`，不再触发 C++ 原生编译。
> - **M3 T8 下线 Legacy 工作台**：删除 `index.html` / `app.js` / `style.css` 等约 350KB 旧文件与 `web/vendor/xterm/`；`omb.html` 成为壳与 `http://127.0.0.1:7676/` 的唯一入口，`--view=legacy` 回退分支移除。
> - **M3 T9 Quorum.app 打包**：产物更名 `Quorum.app` / `Quorum-0.2.0-arm64.dmg`，纯 JS `app.asar`（无 unpacked 原生目录），图标由 `quorum-logo.svg` 生成 `shell/assets/Quorum.icns`，保留 Electron 版本锁与 ad-hoc 签名。
> - **验证**：`npm run verify` exit=0 / 0 FAIL（smoke 套件增至 17，含新增 mcp-install-smoke 与 pi-mcp-extension-smoke）；`npm run e2e:live -- --dry-run` 14 项断言全过；`npm --prefix shell run package:app` 产出 Quorum.app + dmg 并回读 Electron 44.7.0 VERIFY ok。

> **2026-11-27 更新（用户实测小修 5 项）**：会诊折叠条抽屉改为按 `threadId` 拉真实线程消息；聚合子成员点击保留 runtime/state；活体 Bot 滚出视口保留 observer 订阅；群聊频道 SSE 新消息主动重载；设置页群主模型下拉提供 `PI_PROVIDERS` 候选列表。同步修正设置页条目里 `aria-disabled` 旧描述。`a847f21` / `1eee1df` 两次提交完成，`npm run verify` 与 24 项 `omb-accept` 全绿。
>
> **2026-11-22 更新（NEXT_PLAN Phase 1 数据面 + Phase 4/5 编排内核）**：
> - 新增 `POST /mcp` HTTP MCP 端点（JSON-RPC）与 16 工具目录；stdio 垫片改为薄桥，两条传输一份实现。
> - 新增 `POST /v1/sessions` 会话级动态 Bearer 令牌（HMAC + 四级能力 + 禁止逐级提权）。
> - 新增 `delegate_task`（幂等 / 权限天花板 / worktree 隔离 / outputSchema / wait-async 两模）、
>   `task_status` / `task_cancel`、`thread_send` 四态、`thread_read` 分页、`submit_output`、`pending_request`、`handoff_create`。
> - 新增 `GET /v1/hosts` 与 `agent-hub hosts` 本机探测；`hub.json` 增 `shell.defaultTerminal`（`PATCH /v1/config`）。
> - 壳：macOS vibrancy 毛玻璃；设置页新增「本机探测」分区（终端 / Agent CLI 清单 + 默认终端选择）。
> - 测试：`npm run smoke` 扩到 13 套件（新增 hosts / session / store / delegate / thread-send / output / handoff / mcp-http / mcp-shim）；`npm run verify` 全绿。
> - 详细设计：`docs/superpowers/plans/2026-11-22-quorum-orchestration-v2.md`；方案分析：`docs/next-plan-analysis.md`。
> - 前端 1:1 复刻 OpenMausBot（Phase 2/3）未在本轮交付，拆分理由见分析文档第 3 节。
> - **OMB 侧栏联动的代码评审（OCR）**：~/Documents/Qoder/ocr-reviews/Quorum-20261123-125741-d37423f4/review.md（会话 d37423f4，范围 894b3c3..8282d74）→ 0 critical / 2 high / 12 medium；全部 high 与相关 medium 已在 f2e9382 修复（切 Agent 时先拆旧原生视图与 pty、openPty 缺失守卫与详情回落、pty 监听器退订、线程渲染令牌防重复分组、agent 查找改 Map、xterm 字体改计算值、pty 尺寸在槽位可见后测量），修复后浏览器复验（pty 143×55、四路径、零报错）与 npm run verify 全绿。
> - **桌面 pane 的代码评审（OCR）**：~/Documents/Qoder/ocr-reviews/Quorum-20261123-162047-450774b6/review.md（会话 450774b6）→ 0 critical / 1 high / 4 medium；已在 642b499 修复：给 `DesktopPaneHost` 补 `dispose()`（停表、退订 7 个 win 监听 + display-metrics、归还目标窗口——此前窗口销毁会泄漏监听与定时器）、桌面命中判断显式区分 Record/数组（避免数字 id 命中数组下标）、验收脚本清理改调 dispose、还原校验补位置公差。修复后 `npm run verify` 全绿、桌面实测（size/pos/restored 全 true）、壳内验收 17 项全过。
> - **线程跟随的代码评审（OCR）**：~/Documents/Qoder/ocr-reviews/Quorum-20261124-172611-c91a2cdf/review.md（会话 c91a2cdf）→ 0 critical / 0 high / 6 medium；已在 dc54890 修复：群聊快照在事件到达时失效（避免冻结在首个快照）、群聊加载令牌（防快速切换时过期响应覆盖）、状态提交移到 await 之后（视图切换失败不会留下不一致的胶囊/选中态）。修复后浏览器复验（切换高亮/消息跟随、事件刷新 NEW-REPLY）与 npm run verify 全绿。
> - **T7 检阅修复（2026-11-25，commit 908aaa2）**：按计划 Task 7 修完 4 P0 + 3 P1。P0-1 三处头像容器（.speaker-avatar/.member-face/.quorum-mark）补 overflow:hidden 与 img 约束，根除 512px 原图撑破 20px 容器的遮挡；P0-2 删除 renderFaces() 里的 disposeAllHudBots()（boot/折叠/切肤都会紧跟调用它，会瞬间销毁左侧活体 Bot）；P0-3 IntersectionObserver 回调先判 botMarks.has(n) 再 mount，releaseBot 补 unobserve，消除死循环重挂与节点泄漏；P0-4 后端 PATCH /v1/config 只处理 body.shell（body.quorum 被忽略），群主开关改走 setQuorumConfig，/v1/quorum/models 返回 {current:{...}} 非数组，改按 current.model 渲染；P1-5 showConsultation/showAgentNative 开头 hideSettings，#btnModel 从「切皮肤」改为打开设置页聚焦群主模型；P1-6 loadMessages 改读 shell.snapshot().groupMessages（HubClient camelCase，注意不是 Go 服务的 snake_case statusSnapshot），活跃线程渲染为 peer 折叠条，仅纯浏览器预览回落 MOCK；P1-7 壳内隐藏手画交通灯保留 72px 原生占位、.traffic-row/.stage-head 加 -webkit-app-region:drag、appDirs 与 resolveTerminal 补 /System/Applications/Utilities。验收：omb-smoke 新增第 9 节 18 条静态断言；omb-accept 新增第 7 节运行时断言（头像不溢出/Bot 存活/设置页可开可切走/开关落盘）；程序化核验 4 头像 0 溢出、5 个 HUD Bot 存活、无 >200px 图标；verify exit=0、accept 21 PASS、terminal-pane 6/6。
> - **设置页借鉴 T3 Code（2026-11-25）**：按 `docs/superpowers/plans/2026-11-25-settings-t3-inspired.md` 完成 2/2 Task，采用 Subagent-Driven 执行。借鉴 T3 的两项可迁移做法：(1) 行级说明文字——默认终端、群主开关、模型、皮肤各加一句中文说明，并用 `aria-describedby` 关联到控件本身（review 时从 label 移到控件，避免读屏器不传递描述）；(2) 不可用原因可见——未安装终端不再只靠 `opacity` 灰化，改为显示「未安装」徽标（原生 `radio.disabled` 已向读屏器传达禁用语义；OCR 评审后移除了冗余的 `aria-disabled`）。明确不做路由分页与设置搜索（本项目仅 3 分组 7 项设置，属于过度工程）与作用域切换（单机单用户）。验证：`node scripts/omb-smoke.mjs` 4.6) section 7 条全 PASS、`npm run verify` exit=0/0 FAIL、`omb-accept` 24 PASS/0 FAIL。用户目视确认两处视觉均通过（11px 说明文字对比度/负边距、侧栏 59px 行）。
> - **侧栏 Agent 信息增强（2026-11-25）**：对标 T3 Code 侧栏信息密度，补齐本项目缺失的四项——(1) 五档状态徽标（busy/waiting/failed/done/idle，取代原先仅 3 个文案）；(2) 相对时间（刚刚/Nm/Nh/Nd，消费后端已有 `last_event_age_s`，缺失时回落到 `state_since` 计算）；(3) 「待你回复」徽标（消费已有 `waiting_on_you`）；(4) 聚合行可展开查看同厂商各实例状态。全部消费后端既有字段，零后端改动。同步把状态枚举去别名（`working`→`busy`）与 T3 的 `StatusAgent.state` 对齐。验证：`npm run verify` 全绿、`omb-accept` 23 项 PASS。
> - **Hub 重启与 getHosts 真实验证（2026-11-25）**：旧 Hub 是重启前的构建，/v1/hosts 返回 401（壳报「未知路由」）。重启后实测：defaultTerminal=warp 且 appPath 精确指向 /Applications/WarpOss.app（印证 T4 运行时探测的必要性——硬编码 Warp.app 会失败）；已安装 CLI 为 claude@2.1.322 / opencode@1.19.5 / pi@1.5.2 / qwen@1.0.0-preview，codex/dsh/gemini/crush 缺失。壳桥（shell.getHosts/listTerminals）与 OMB 页面均消费到真实数据：设置页终端单选仅 warp 可选、探测清单 8 项版本/徽标真实；壳内验收 roster 显示注册 agent 聚合（claude-main→Claude Code 等）+ 未注册但已安装的 qwen 自动出现，人类观察员已剔除。新增 shell/scripts/hosts-bridge-test.cjs 与 omb-hosts-e2e.cjs 两个验证脚本。
> - **OMB 收尾 T1–T6（2026-11-25）**：完成 docs/superpowers/plans/2026-11-24-omb-shell-polish.md 全部 6 个任务。T2 品牌 Logo/活体 Bot/HUD 双尺寸（展开 40px、Rail 52px+28px logo+400ms 毛玻璃详情卡）；T3 本机探测聚合 roster（剔除 human、厂商合并、合入未注册 CLI）；T4 CLI 走默认终端原生贴合并完全剥离内置 xterm/pty（终端表运行时探测 bundleId，实测命中 WarpOss）；T5 设置视图（默认终端持久化/探测清单/模型/皮肤）与顶栏真实联动（真实模型名/急停/巡检/审批卡经 replyThread 闭环）；T1 默认入口切 omb.html + macOS 真毛玻璃透景；T6 全量回归 + OCR 评审。
> - **收尾轮的 OCR 评审**：~/Documents/Qoder/ocr-reviews/Quorum-20261125-132316-4adf4a85/review.md（会话 4adf4a85）→ 1 critical / 4 high / 15 medium；已在 e3e353e 修复（renderDetail 误删导致降级路径 ReferenceError、终端 close() 不还原、0x0 rect 被钳成小窗、审批失败锁死按钮、resize 未同步终端、showSettings 泄漏原生视图、rosterCache 未防御、fire-and-forget 缺 catch、view-route-test 路径、shell 命名混淆等）。修复后 omb-smoke 全过、terminal-pane 6/6、view-route 双路由通过、壳内验收 17 项全过、npm run verify exit=0。
> - **线程选中跟随（2026-11-24）**：侧栏线程行现在有持久选中态（左侧强调条）；主视图持续展示选中线程的消息，事件到达时自动刷新正在跟随的线程（加载令牌防过期响应覆盖）；顶部新增「会诊线程 · 标题 ×」胶囊，一键回群聊频道；切到 Agent 原生视图时胶囊自动收起；群聊视图用兜底快照避免反复 IPC。浏览器实测：选中高亮/切换/事件刷新（NEW-REPLY 出现）/胶囊可见（143×28 位于顶栏）均通过，零 page error。
> - **T2+T3 品牌 Logo/活体 Bot 与探测聚合 roster（2026-11-25）**：新增 web/omb-brand.js（原厂 PNG + source-in 铺色、活跃态动态 import vendor/bots、reduced-motion/idle 回落静态图、切肤与 pagehide 统一 dispose）；HUD 环双尺寸（展开 40px/3px/logo22，Rail 52px/3.5px/logo28 + 400ms 毛玻璃详情卡）；loadAgents 并发 statusSnapshot+getHosts，剔除 human、按厂商聚合（claude-main+claude-consult 合并等）、合入已安装未注册 CLI。浏览器实测：品牌图全部替代字母、Rail 52px/28px、Claude canvas 动画逐帧变化（sig 20811→22107）。
> - **T4 CLI 走默认终端（2026-11-25）**：desktop-pane.ts 加 TERMINAL_CATALOG + resolveTerminal（按本机 .app 探测 bundleId，实测命中 WarpOss）+ openTerminal 复用定位/跟随/还原/dispose；路由优先级 桌面>终端>网页>详情；完全剥离 omb.js 的 xterm/pty 与 omb.html 的 xterm 脚本。真机 6 项断言全过（含 900×600 精确落位与还原）；浏览器链路验证 badge=终端、openTerminalPane(warp)、bounds 711×741、返回时 closeDesktopPane 还原。
> - **桌面 pane 路径修复与实测（2026-11-23）**：`desktoppane:apps` 返回的是 `Record<agentId, spec>` 而适配器用 `Array.isArray` 判断，桌面分支**永不命中**——已改为 `hasOwnProperty` 并让桌面先于网页版路由（`dsh-main` 两者都配，现在走桌面贴合）。同时修掉切换 Agent 时 `closeNative` 未 await 与新 `openDesktopPane` 竞争擦掉状态的竞态。真机实测（`npm --prefix shell run desk-pane-test`）：DSH 窗口被精确落到请求 rect（900×600），关闭后还原到原尺寸（±16px 内，余量为 App 自身 chrome 调整）；壳内验收脚本第 6 组断言（dsh-main→桌面、槽位可见/网页隐藏、pane 已激活）全过。
> - **OMB 侧栏联动（2026-11-23）**：侧栏现分三组——会诊（Quorum 群）/ 本机 Agent / 会诊线程（最近 12 条）。点击 Agent 按 app.js 同款规则唤起原生视图：claude/opencode/codex → CLI 面板（embedded pty + xterm 渲染）、有 webUrl → 网页面板、桌面应用 → 桌面贴合、pi 无头会诊/人类观察员 → 页内详情卡（如实降级）；点击线程在会诊页加载该线程真实消息；点击 Quorum 返回。浏览器实测全通过（3 组、pty 117×59 启停、网页/详情/线程/返回四路径），壳内验收脚本同步扩到 18 项断言。
> - **OMB 壳内真机验收（2026-11-23）**：以 `--view=omb` 启动壳成功加载会诊页（截图证实侧栏 9 个真实 Hub Agent + HUD 环 + 玻璃栏 + 审批卡 + 胶囊输入框）；新增可复用验收脚本 `shell/scripts/omb-accept.cjs`（与壳同一套 HubClient + registerIpc，15 项断言全过：preload 桥 47 方法、真实 roster 与 HUD、88px rail、PeerExchange 抽屉、真实发送落到 Hub 群聊频道、零 console error），入口 `npm --prefix shell run omb-accept`。验收中发现并修复：群主合成项与 Hub `steward` 重复（改按 role 去重）、`omb.html` 缺 CSP（与 index.html 对齐）。
> - **OMB 壳内接入的代码评审（OCR）**：~/Documents/Qoder/ocr-reviews/Quorum-20261122-204815-cf5691bc/review.md（会话 cf5691bc，范围 ff155d7..30d1333）→ 0 critical / 4 high / 22 medium；全部 high 与相关 medium 已在 372b15f 修复（事件回调容错、quorum 去重、TDZ 声明顺序、boot/send 容错、搜索防抖、显示名解析、mock 浅拷贝、STATE 补 working、threads[0] 守卫、smoke 读文件兜底），修复后浏览器双路径（壳内真实数据 / 无壳 mock）复验通过、npm run verify 全绿。
> - **OMB 会诊页接入壳内正式视图（2026-11-22 续）**：新增 `web/omb-data.js` 数据适配器——壳内经 `window.shell` 读 `statusSnapshot`（Agent 五态/线程数）、`threads` + `getThread`（真实消息流）、`sendGroupMessage`（真实发送），浏览器无壳时回落 mock；`web/omb.js` 改为异步渲染 + 真实发送；`shell/src/main/window.ts` 增加 `--view=omb` / `QUORUM_VIEW=omb` 壳级路由（默认仍为工作台）。入口：工作台 toolbar ✦，或 `cd shell && npm start -- --view=omb`。
> - **Phase 2/3 前端（2026-11-22 续）**：新增独立原型 `web/omb.html` + `web/omb.css` + `web/omb.js`（OpenMausBot 风格会诊页：Midnight/Daylight 精确令牌、280/88px 双态侧栏、Agent HUD 五态 Canvas 环、18px 聚合气泡、440px PeerExchange 抽屉、内联审批卡、22px 胶囊输入框），经 `web/omb-bridge.js` 与工作台 toolbar ✦ 入口导航；`npm run smoke` 扩到 14 套件，`npm run verify` 全绿。该原型为独立页面，未改 `app.js` 主体，避免与既有三个装饰器互相覆盖。
> - **代码评审（OCR）**：~/Documents/Qoder/ocr-reviews/Quorum-20261122-175234-c2afc5fd/review.md（会话 c2afc5fd，范围 1c5fbd5..8db03d4）→ 0 critical / 0 high / 1 medium；该 medium（startTurn 中冗余 catch 重抛）已在 15b614d 修复并重新通过全量测试。另一次全范围（95ee07c..HEAD）评审因运行环境工具并发限制（429）与 LLM 调用挂起而主动终止，未产出报告；以已完成评审 + 自审 + 全量冒烟作为本轮 review 证据。

## 1. 组成

- **Hub 守护进程**：`dist/main.js serve`，REST + SSE，默认 `127.0.0.1:7676`。
- **Web 控制台**：Hub 在 `/` 托管的 Warp 风格界面；浏览器直接打开是 mock 预览（有 MOCK 横幅），真实数据只在 Electron 壳里。
- **Quorum 群主**：pi 驱动的只读协调者；浏览器中继（方案 C）默认关闭。

## 2. 前置条件

- macOS（Apple Silicon 已在 2026-10-31 实测；Intel 未实测）。
- Node.js **>= 22.19.0**（Hub 使用 `node:sqlite`，会打印 ExperimentalWarning）。
- 可选：macOS「辅助功能」权限（只影响桌面 App 浮窗）。
- 外部 CLI：`claude` / `opencode` / `codex` 至少一个（对应 runtime 的 CLI 面板）；`vendor/pi` 由仓库源码构建。

## 3. 一次性安装

```bash
cd '/Users/wweiqi/Desktop/update plan/Quorum'
npm install
npm run build
npm run build:pi            # vendor/pi 源码构建，首次较慢

cd shell
cd ..

node dist/main.js serve     # 或安装 LaunchAgent（见 4）
node dist/main.js agent add --id claude-consult --runtime claude --cwd "$PWD"
node dist/main.js quorum init --model step-3.7-flash --keep-disabled
node dist/main.js doctor --home ~/.agent-hub
```

- **CLI 入口**：用 `node dist/main.js …`，或 `npm link` 后使用 `agent-hub …`（仓库根 `package.json` 已有 bin）。
- **模型凭据**：可在壳的设置页填写 BaseURL + API Key + 模型名；或把 provider 环境变量写入 `~/.agent-hub/env`（`chmod 600`），launchd 下也能读到。
- **pi-consult**：默认 `--provider openrouter`，LaunchAgent **不会继承 shell 的 `OPENROUTER_API_KEY`**；必须把它写进 `~/.agent-hub/env`，否则该 Agent 在服务模式下会报 No API key。`doctor` 会检查这个缺口。
- **MCP 垫片**：`agent-hub install --agent ID --target claude|dsh|opencode`（先 `--dry-run`）；卸载/回滚用 `uninstall` / `rollback`。

## 4. 常驻运行（macOS LaunchAgent）

```bash
node dist/main.js service install --home ~/.agent-hub
node dist/main.js service status  --home ~/.agent-hub
node dist/main.js service start|stop|restart --home ~/.agent-hub
node dist/main.js service logs    --home ~/.agent-hub
node dist/main.js service uninstall --home ~/.agent-hub
```

- plist 写在 `~/Library/LaunchAgents/com.agenthub.hub.<hash>.plist`，不包含 token。
- `KeepAlive=true`：Hub 被 kill 后会自动拉起（已实测）。
- 日志：`~/.agent-hub/logs/hub.out.log` / `hub.err.log`。
- 手工进程占用 7676 时，`service install` 会拒绝，避免 launchd 反复重启。
- `service restart` 走 bootout → 等端口释放（最多 4 秒）→ bootstrap → 等健康，不靠固定 sleep。
- `--dry-run` / `service print` / `status` / `logs` 只读配置，不会在未初始化的 home 里创建 `hub.json`。

## 5. Electron 壳

```bash
cd shell
npm start                   # 开发运行
npm run package:app         # 生成未公证的 .app + dmg
```

产物：`shell/dist-app/Quorum-darwin-arm64/Quorum.app` 与 `shell/dist-app/Quorum-<version>-arm64.dmg`（约 140MB，纯 JS app.asar）。

- `package:app` 把 Electron 版本锁到 `shell/package.json` 的 `devDependencies.electron`，打包后回读产物里的框架版本做比对（`ELECTRON 44.7.0 · VERIFY ok`）；非 macOS、缺入口二进制/asar、codesign 或 hdiutil 失败都以非零退出。
- 默认路径下 `@electron/get` 仍会访问 github.com 取 `SHASUMS256.txt` 校验缓存；到不了 github 的机器用离线通道：
  `ELECTRON_ZIP_DIR=<放着 electron-v44.7.0-darwin-arm64.zip 的目录> npm run package:app`（例如 `~/Library/Caches/electron/<hash>/`，已实测）。
- dmg 为 **ad-hoc 签名、未公证**；本机可打开，对外分发前请用你自己的 Developer ID 重新签名并 notarize。
- CLI 面板只接受 renderer 传来的 agentId；命令映射由 main 决定，不允许 renderer 指定 command/env/cwd。
- 网页版需要各站点自己的登录；首次在专用 profile 登录一次。

## 6. 验证矩阵

| 命令 | 预期 |
|---|---|
| `npm run build` | tsc 通过 |
| `npm run smoke` | Hub、Quorum、service/doctor、URL guard 全部 PASS |
| `npm --prefix shell run build` | 壳 tsc 通过 |
| `npm --prefix shell run package:app` | 生成 .app 与 dmg；`ELECTRON <版本> · VERIFY ok` + CODESIGN ad-hoc |
| 打包后 app + `SHELL_SELFTEST=1 SHELL_SELFTEST_PTY=1 SHELL_SELFTEST_OUT=/tmp/...` | `ready=true`、`online=true`、pty ready |
| `agent-hub service install/status` | 安装后在线；kill 进程 15 秒内新 pid |
| `agent-hub doctor --json` | `ok=true`，无 FAIL |

### 评审记录

- 2026-10-31 首轮 `ocr`（模型 step-5-preview）评审交付变更：0 critical / 1 high / 15 medium，已在 2026-11-02 全部处理（其中"`shell/package.json` 缺 `pty-smoke` 脚本"经复核为误报，脚本在 HEAD 存在且 verify 实跑通过）。
- 2026-11-02 对修复区间 `842ed44..HEAD` 复评：0 critical / 0 high / 6 medium，逐条修掉（pty 的 `onData` 身份守卫、打包脚本的版本回读前置检查、冒烟断言锚定到具体表达式、端口释放用例的错误路径），并补了 `ELECTRON_ZIP_DIR` 离线打包通道。
- `web/app.js` 第三次单独复评（commit `731298c`，2/2 文件完成）：0 critical / 0 high / 1 medium —— 认为同帧连点「命令行」会让第二个 `open()` 落在已脱离文档的宿主上导致面板空白。加了 rAF 取消与过期帧守卫；但实测（壳 selftest 的连点探针）两种情况都是 1 个宿主、终端在位、内容正常，白屏未复现，守卫按"少做一遍 open、少起一个 pty"的正确性保留。探针留在 `SHELL_SELFTEST_PTY` 里持续观测这条用户可见性质。

## 7. 浏览器中继（方案 C）

```bash
node dist/main.js quorum browse on|off
```

- 默认关闭；关闭时 Hub 会立即把 `<agentDir>/mcp.json` 的 chrome-devtools 条目置 `enabled=false`。
- 写盘失败（home 只读、`agentDir` 被占成文件等）不会静默：`quorum browse off` 打印原因并以退出码 1 结束，`/v1/quorum/config` 回执带 `browse_sync_error`。
- 专用 profile 登录必须用巡检同款 `--password-store=basic` 启动 Chrome；登录后 Cmd+Q 退出。
- 允许工具 10 个：`list_pages / new_page / select_page / navigate_page / take_snapshot / take_screenshot / wait_for / fill / press_key / type_text`。
- `click` 永久禁用；网页提交只允许 `fill + press_key Enter`，避免点击链接跳白名单。
- 默认限额 3 次/小时、12 次工具调用/巡检；群主另有每小时巡检次数上限（默认 12）。
- 残余风险：wrapper 只能校验带 `url` 参数的工具；登录 profile 使用 `--password-store=basic`（本机专用 profile，权限 0700）；Hub 无法在浏览器动作前拦截。

## 8. 已知限制 / 未完成

- **签名/公证**：当前 ad-hoc；对外分发需要 Apple Developer ID。
- **平台**：macOS only。Windows/Linux 未做；桌面浮窗依赖 Accessibility。
- **dsh 本地 Web UI**：401 鉴权未接；dsh 走桌面 App 浮窗。
- **网页版登录**：ChatGPT / Gemini / Claude 的逐家登录流程未验；Claude 曾受区域限制。
- **多用户/多机**：单用户本机；无 A2A、多机互联。
- **数据库**：SQLite（Node 实验特性）；没有 schema 迁移和自动备份；升级前备份 `~/.agent-hub/hub.db`。
- **许可**：本项目为 MIT（根目录 `LICENSE`）；`vendor/pi` 为 MIT，字体为 SIL OFL 1.1（见 `web/assets/fonts/LICENSE-Geist.txt`），第三方声明见 `THIRD_PARTY_NOTICES.md`。
- **成本**：群主巡检有小时次数上限，但没有按 token/金额的硬预算；模型质量未做系统评测。

## 9. 回滚与清理

```bash
node dist/main.js service uninstall --home ~/.agent-hub
node dist/main.js uninstall --target claude	dsh	opencode   # 按需
node dist/main.js quorum browse off
# 删除专用浏览器 profile 前确认不再需要登录态：
# rm -rf ~/.agent-hub/chrome-profile
```

- MCP 安装会写 `*.bak-agenthub-*` 备份；`rollback` 可恢复最近一次。
- 测试数据可用 `agent-hub threads clear`、`agent-hub channel clear` 清理；删除不可恢复。

## 10. 安全边界

- Hub 只监听 `127.0.0.1`；`hub.json` 权限 0600，token 不入库。
- MCP 垫片 token 写在各家配置里，属于本机信任边界。
- 浏览器中继四层闸门：pi 参数、mcp.json `toolExposure`、`scripts/mcp-url-guard.mjs`、提示词；但 Hub 无法在浏览器动作发生前拦截。
- 不要在日常 Chrome profile 上运行巡检；只使用 `~/.agent-hub/chrome-profile`。
