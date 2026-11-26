# Quorum 下一阶段执行计划：跨 Agent 互联实战、OMB 日常化与 `Quorum.app` 瘦身封装（2026-11-27）

> **定位**：v4（[NEXT_PLAN.md](../../../NEXT_PLAN.md)）五阶段骨架与 OMB 默认界面已全部验收闭环（基线 commit `52fd34f`）。本计划聚焦从「功能跑通、无模型冒烟全绿」迈向「**每天可放进 Dock 顺手使用的真实多 Agent 协作工作台**」。
> **拆分原则**：按 **M1 → M2 → M3 → M4** 四个可独立验收的里程碑推进；每个里程碑完成后执行全量验证 + OCR 代码评审闭环（0 critical / 0 high），再进入下一里程碑。

---

> **执行状态（2026-11-27）**：T1–T10 全部完成并逐任务提交（`0831a6d` → `b7a66d3`）。
> 验证：`npm run verify` exit=0 / 0 FAIL（17 套 smoke，含新增 mcp-install-smoke、pi-mcp-extension-smoke）；
> `npm run e2e:live:dry` 14 项断言全过；`omb-accept` 25 PASS / 0 FAIL；`npm --prefix shell run package:app` 产出 `Quorum.app` + `Quorum-0.2.0-arm64.dmg`（Electron 44.7.0 VERIFY ok）。
> 执行中的偏差记录：T6 因目录未变，字体取自 jsdelivr 官方 `geist@1.9.2` 而非本地构建；T9 的 `.icns` 被 packager 以 `electron.icns` 名义写入（MD5 校验一致，不影响生效）。

## 明确不做（本轮边界）

以下事项仍保持延后，避免范围膨胀：
- Apple Developer ID 正式签名与公证（本轮仍为 ad-hoc 签名供本机常驻）；
- Windows / Linux 跨平台支持（保持 macOS only）；
- 多用户、多机互联、A2A 协议；
- DSH 本地 Web UI 401 鉴权接入、各网页版 AI 登录逐家自动化；
- 设置页搜索、路由分页、作用域切换（单机单用户仅 3 分组）。

---

## 总览表（4 里程碑 · 10 任务）

| 里程碑 | 序号 | 任务 | 核心目标 | 主要涉及文件 |
| :--- | :--- | :--- | :--- | :--- |
| **M1 互联实战** | **T1** | MCP 安装器升级（HTTP `/mcp` + Codex 双入口 + OpenCode 隔离） | 外部 CLI 接入升级为原生 HTTP `/mcp`，补齐 Codex 双注册与 OpenCode 隔离，保留 stdio 回退与一键回滚 | `src/installers.ts`、`src/mcp-info.ts`、`src/cli.ts` |
| **M1 互联实战** | **T2** | Pi 动态 RPC 扩展桥接（绕过 60s 硬超时） | 借鉴 T3 Code，在拉起无头 Pi 时生成并注入 `--extension` 脚本，走 `/mcp` + `AbortSignal` | `src/pi-mcp-extension.ts`（新）、`src/waker.ts`、`src/orchestration.ts` |
| **M1 互联实战** | **T3** | 真实异构 Agent 端到端实战联调 | 本机真 `claude` + `pi` / `opencode` 跑通 `delegate_task(worktree)` → `thread_send` → OMB 会诊页实时观察 | `scripts/live-interconnect-e2e.mjs`（新）、`package.json` |
| **M2 日常体验** | **T4** | OMB 设置页补齐模型凭据与偏好持久化 | 接入已有 `saveQuorumModel`（BaseURL/API Key/模型），持久化皮肤与侧栏宽度/折叠态 | `web/omb.html`、`web/omb.js`、`web/omb.css` |
| **M2 日常体验** | **T5** | 会诊气泡安全 Markdown + 输入框 `@Agent` 提及浮层 | 气泡支持代码块/行内代码/表格/一键复制与外链跳转（零 `innerHTML` 原始注入）；输入框 `@` 补全 | `web/omb.js`、`web/omb.css`、`web/omb.html` |
| **M2 日常体验** | **T6** | Geist 字体像素对齐（可选） | 补入 SIL OFL `Geist` / `Geist Mono` woff2，替换当前回落系统字体的状态 | `web/assets/fonts/`、`web/omb.css` |
| **M3 瘦身封装** | **T7** | 彻底剥离 `node-pty` / `@xterm/*` 与原生 ABI 编译链 | 删除内置 CLI 面板遗留与 C++ 原生编译钩子，显著加快安装与打包 | `shell/package.json`、`shell/src/main/cli-pane.ts`、`shell/src/main/ipc.ts`、`shell/src/preload/index.ts` |
| **M3 瘦身封装** | **T8** | 下线 Legacy 工作台 UI 遗留文件 | 移除旧 `index.html` / `app.js` / `warp-*.html` 等遗留，Hub `/` 默认服务 `omb.html` | `web/`、`shell/src/main/window.ts`、`src/http.ts` |
| **M3 瘦身封装** | **T9** | 更名并打包轻量 `Quorum.app` | `Agent Hub.app` → `Quorum.app` + 图标 + 瘦身打包脚本，可直接拖入 `/Applications` 常驻 | `shell/scripts/package-app.cjs`、`shell/package.json`、`src/doctor.ts` |
| **M4 封版收尾** | **T10** | 仓库清理、文档同步、全量验收与里程碑打标 | 处理 `pastes/`，更新 `README.md` / `DELIVERY.md`，全量回归 + OCR 评审 + 打版本 tag | `README.md`、`docs/DELIVERY.md`、`docs/README.md`、`.gitignore` |

---

## M1：异构 Agent 互联「最后一公里」与真机实战

> **背景**：Phase 4/5 编排内核的 `POST /mcp`、动态会话令牌、`delegate_task(worktree)`、`thread_send` 四态、`outputSchema`、`PortableContextHandoff` 已实现并通过无模型 smoke；但 `src/installers.ts` 仍停留在 2026-10-25 的静态 token + stdio 垫片实现，且缺少 Pi 扩展桥接、Codex 双入口及真机有模型端到端验证。

### Task 1：升级 MCP 安装器（HTTP `/mcp` + Codex 双入口 + OpenCode 隔离）
- **现状问题**：
  1. [src/installers.ts](../../../src/installers.ts) 仅支持 `dsh | claude | opencode`，且一律写入 `dist/mcp-shim.js`（stdio）+ 静态 token；
  2. [src/mcp-info.ts](../../../src/mcp-info.ts) 仅检查三家旧配置，无 `codex`、`pi` 状态检测；
  3. 外部在 Warp 中手敲启动的 `claude` / `codex` 无法直接通过 `agent-hub install` 接入新 HTTP `/mcp` 网关。
- **实施方案**：
  1. **Claude Code（`target: 'claude'`）**：
     - 默认改为写入 HTTP MCP 条目（`~/.claude.json` 下 `mcpServers.quorum`）：
       ```json
       {
         "type": "http",
         "url": "http://127.0.0.1:<port>/mcp",
         "headers": { "Authorization": "Bearer <agent-token>" }
       }
       ```
     - 保留 `--transport stdio` 参数用于兼容老版本 Claude CLI，卸载/回滚同时兼容清理旧 `agenthub` 与新 `quorum` 键。
  2. **Codex（新增 `target: 'codex'`，借鉴 `refs/t3code/docs/orchestration-v2/orchestrator-mcp-server.md`）**：
     - 写入 `~/.codex/config.toml` 的受控注释块（沿用 `BEGIN_MARK` / `END_MARK` 备份回滚机制），注册**双入口**指向同一 `http://127.0.0.1:<port>/mcp`：
       - `[mcp_servers.quorum]`：承载常规非阻塞工具（排除 `delegate_task`、`thread_wait`）；
       - `[mcp_servers.quorum-direct]`：仅承载 `delegate_task`、`thread_wait`（若 Hub `tools/list` 支持按 query `?profile=direct|standard` 过滤工具集，则在 `/mcp` 端点补上该查询参数），声明 `omit_tools_from = ["code_mode", "deferred"]`，避免 Codex Code Mode 30s 后退化为循环脚本轮询。
  3. **OpenCode（升级 `target: 'opencode'`）**：
     - 升级为 remote HTTP MCP 配置（或保留 `--transport stdio` 回退），并支持 `--session-key <id>` 写出独立键名 `quorum-<id>`，避免同目录多会话互相覆盖连接。
  4. **DSH（保持 `target: 'dsh'`）**：
     - 维持 `cordis.patch.yml` managed block（DSH 侧走 `@deepseek-ai/dsh-mcp-client` stdio 稳定路径）。
  5. **同步更新 `src/mcp-info.ts`、`src/cli.ts` 与 `/mcp` profile 过滤**：
     - `src/http.ts` 的 `POST /mcp` 支持可选 `?profile=standard|direct` 过滤 `tools/list` 返回的子集（未传时返回全量 16 工具，保持 100% 向后兼容）；
     - `src/mcp-info.ts` 补齐 `codex` / `pi` 探测，`agent-hub install --target claude|codex|opencode|dsh [--transport http|stdio] [--dry-run]` 全部支持备份与 `rollback`；日志与 `snippet` 严禁打印真实 token。
- **验收标准**：
  - 新增/扩充 smoke 套件覆盖 4 家 `--dry-run`、写入、重复写入幂等、`uninstall`、`rollback` 及 `/mcp?profile=direct` 工具过滤；
  - `npm run verify` 全绿。

---

### Task 2：落地 Pi 动态 RPC 扩展桥接（绕过 60s 硬超时）
- **现状问题**：
  - Pi 原生 `mcp.json` 有 60 秒单次请求硬超时；当 Pi 作为子 Agent 或编排调用方执行长耗时 `delegate_task(mode: "wait")` / `thread_wait` 时会被中途掐断。
- **实施方案**（参考 [refs/t3code/packages/provider-pi/src/server/mcpExtensionSource.ts](../../../refs/t3code/packages/provider-pi/src/server/mcpExtensionSource.ts)）：
  1. 新增 `src/pi-mcp-extension.ts`：
     - 导出 `ensurePiMcpExtension(homeDir): string`，将自包含的轻量扩展文件写入 `~/.agent-hub/cache/quorum-pi-mcp-extension.ts`（仅当内容哈希变化时重写，零外部 Quorum 源码 import，运行时只依赖 Pi 自身环境与 `node:crypto`）；
     - 扩展读取环境变量 `QUORUM_MCP_URL`（默认 `http://127.0.0.1:7676/mcp`）与 `QUORUM_MCP_BEARER_TOKEN`；
     - 在 Pi 扩展初始化时调用 `initialize` + `tools/list`，把 Hub MCP 工具注册为 Pi 原生工具，执行时直接 `fetch(url, { method: 'POST', signal })` 透传 Pi 的 `AbortSignal`（无 60s 截断），并将 `isError` / `content` 准确回传给模型。
  2. 集成到 `src/orchestration.ts` 与 `src/waker.ts`：
     - 当 `target.runtime === 'pi'` 启动无头会诊或委派回合时，由 `SessionRegistry` 签发绑定 `(agentId, childThreadId, cap)` 的临时会话 Bearer Token；
     - 自动追加 `--extension <cache>/quorum-pi-mcp-extension.ts`，并通过子进程 `env` 注入 `QUORUM_MCP_URL` 与 `QUORUM_MCP_BEARER_TOKEN`（回合结束立即吊销该临时 session token）；
     - 调整 `src/waker.ts` `cleanEnv()` 放行显式传入的 `spec.env`（当前已保留 `spec.env`，需确保不把 `QUORUM_MCP_*` 泄露给其他无关进程）。
- **验收标准**：
  - 新增无模型 smoke 测试：校验生成的扩展脚本语法可解析、对本地 mock `/mcp` 端点完成 `initialize → tools/list → tools/call`、透传 `AbortSignal` 取消且无 60s 硬截断；
  - 临时 session token 在回合结束后吊销校验通过（401）。

---

### Task 3：真实异构 Agent 端到端实战联调（Live E2E）
- **现状问题**：
  - 当前 16 套件均为无模型 mock 冒烟，从未用本机真实已装的 `claude` / `pi` / `opencode` 跑过一次完整跨厂商编排闭环。
- **实施方案**：
  1. 新增 `scripts/live-interconnect-e2e.mjs`（并在 `package.json` 挂 `"e2e:live": "node scripts/live-interconnect-e2e.mjs"`，**不**并入无模型 `npm run verify`，避免 CI/离线受模型额度影响）；
  2. 脚本在临时 git 仓库下执行完整链路（自动选用本机 `/v1/hosts` 探测到的已安装 CLI，如 `claude` + `opencode` 或 `pi`）：
     - 步骤 1：通过 `/v1/sessions` 签发会话令牌，经 `POST /mcp` 调用 `orchestrator_capabilities` 确认返回真实本机能力表；
     - 步骤 2：调用 `delegate_task({ to: <target>, role: 'implementation', isolation: 'worktree', task: '新建 hello.txt 写入固定校验串', mode: 'wait' })`，断言返回 `childThreadId`、隔离 worktree 内文件真实生成且主工作区 `git status` 保持干净；
     - 步骤 3：调用 `thread_send({ threadId: childThreadId, message: '请补充一行确认信息', sendMode: 'auto' })` 验证多轮续接；
     - 步骤 4：调用 `thread_read` 验证游标分页与消息完整性；
     - 步骤 5：可选调用 `handoff_create` 验证生成 16k 预算内便携交接包；
     - 步骤 6：清理临时 worktree 与临时仓库，输出结构化耗时与断言报告。
  3. 同步在 Electron 壳里打开 OMB 页面，人工/自动化确认上述真实线程在右侧会话流显示 `PeerCompactRow`、点击滑出 440px `PeerExchange` 抽屉可看到真实多轮往来、且左侧 HUD 环在执行期变身为活体 Bot 动画并在结束后回落静态品牌 Logo。
- **验收标准**：
  - `npm run e2e:live` 在本机至少一对真实异构 Agent 上全链路 PASS；
  - 联调中暴露的任何提示词/超时/解析/UI 刷新问题全部当轮闭环修复并补进无模型回归测试。

---

## M2：OMB 日常交互打磨与设置页完备度

> **背景**：OMB 已成为默认界面，但目前仍缺「换模型凭据」「持久化皮肤/侧栏」「气泡 Markdown 与代码块复制」「输入框 `@Agent` 提及」，日常使用很快会撞墙。

### Task 4：OMB 设置页补齐模型凭据与偏好持久化
- **现状问题**：
  1. [web/omb.html](../../../web/omb.html#L89-L100) 设置页仅有群主开关与模型下拉，缺少 Provider BaseURL 与 API Key 配置入口（后端 `POST /v1/quorum/model` 与 IPC `shell.saveQuorumModel` 均已就绪，仅前端未接）；
  2. 皮肤切换（`#skinChoice`）仅改内存 `dataset.skin`，重启丢失；侧栏拖拽宽度与折叠态（`expanded/rail`）同样未持久化。
- **实施方案**：
  1. **群主模型凭据表单**（保持设置页简洁的 3 分组结构，不拆多页）：
     - 在「群主 Quorum 与模型」分区下方增加折叠/轻量行：
       - `BaseURL` 文本输入（自动回填 `quorumModels().current.baseUrl`）；
       - `API Key` 密码输入（`placeholder` 显示 `current.apiKeyMask || '输入 API Key'`，不回填明文；留空且已有凭据时提示或只更新其他字段）；
       - 「保存凭据」按钮（调 `window.shell.saveQuorumModel({ baseUrl, apiKey, model })`，成功显示状态反馈并刷新 `#btnModel` 与 `apiKeyMask`，失败展示后端校验错误）。
     - 每行保持 M0 借鉴 T3 的单句中文说明与 `aria-describedby` 关联。
  2. **本地外观偏好持久化**：
     - 使用 `localStorage` 持久化三项 UI 偏好（包在 `try/catch` 中防隐私模式抛错）：
       - `quorum.omb.skin`（`'midnight' | 'daylight'`）
       - `quorum.omb.sidebarState`（`'expanded' | 'rail'`）
       - `quorum.omb.sidebarWidth`（钳制在 `200..420` px）
     - 启动 `boot()` 时在首次渲染前恢复，避免闪烁；
     - 同步修正 [web/omb.html](../../../web/omb.html#L110) 皮肤说明文案（去掉「仅本次会话」，改为「切换立即生效并自动记住」）。
- **验收标准**：
  - 在设置页保存 BaseURL + API Key + 模型后，`~/.agent-hub/` 配置与 `GET /v1/quorum/models` 回读的 `apiKeyMask`/`baseUrl`/`model` 一致；
  - 切换 Daylight 皮肤或折叠到 88px Rail 后重载窗口，状态保持不变；
  - `scripts/omb-smoke.mjs` 与 `shell/scripts/omb-accept.cjs` 补齐断言。

---

### Task 5：会诊气泡安全 Markdown 渲染 + 输入框 `@Agent` 提及浮层
- **现状问题**：
  1. [web/omb.js](../../../web/omb.js#L458-L461) `renderMessages()` 把所有气泡当纯文本 `textContent` 渲染，Agent 返回的代码块、列表、路径难以阅读，也无法一键复制；
  2. 底部输入框提示写着支持发给群聊，但缺少 `@Agent` 候选弹层，用户需要死记内部 Agent ID。
- **实施方案**：
  1. **零 `innerHTML` 原始注入的安全 Markdown 渲染器（新增轻量模块 `web/omb-markdown.js`）**：
     - 全程用 DOM API（`createElement` + `textContent`）构建节点，彻底杜绝 XSS，兼容 `omb.html` 严格 CSP；
     - 支持常用结构：
       - 围栏代码块（```` ```lang ... ``` ````）：对齐 OpenMausBot 样式（`1px solid var(--hairline)` 描边 + 微弱透明底嵌在气泡内），右上角悬停显示「复制」按钮，点击调 `window.shell.copyText(code)`（浏览器预览回落 `navigator.clipboard.writeText`）并反馈「已复制」；
       - 行内代码（`` `code` ``）、加粗（`**text**`）、无序/有序列表、Markdown 简单表格（`1px hairline` 描边）；
       - `http://` / `https://` 链接：点击走 `window.shell.openExternal(href)`（仅放行 `http/https`，拒绝 `javascript:`/`file:`）。
     - 同样复用于 `PeerExchange` 抽屉内的消息文本。
  2. **底部胶囊输入框 `@Agent` 提及浮层**：
     - 监听 `#composerInput` 的 `input` / `keydown`（严格判断 `!e.isComposing`，不干扰中文输入法选字）；
     - 当光标前出现 `@`（行首或空格后）时，在胶囊上方弹出 `rounded-xl` 毛玻璃候选菜单，列出 `Quorum` 与当前 `rosterCache` 中可交互 Agent（含 18px 品牌图标 + 名称 + `@id`）；
     - 支持 `↑/↓` 移动选中、`Enter`/`Tab` 确认插入 `@<id> `、`Escape` 关闭；点击候选项同样插入并恢复光标焦点。
- **验收标准**：
  - 含 `<script>` / `<img onerror=...>` 的消息只以纯文本安全显示，不执行脚本；
  - 代码块正常渲染、样式符合 Midnight/Daylight 对比度、复制按钮可用；
  - 输入 `@` 弹出候选并可键盘/鼠标补全，中文 IME 输入不误触发；
  - 补齐 `omb-smoke.mjs` 与 `omb-accept.cjs` 断言。

---

### Task 6：Geist 字体像素对齐（可选子项，执行前可二次确认）
- **现状问题**：
  - [web/omb.css](../../../web/omb.css#L9-L10) 声明了 `"Geist Variable"` 与 `"Geist Mono Variable"`，但 `web/assets/fonts/` 当前仅包含旧版 `Hack-*.ttf` 与 `Roboto-*.ttf`，页面实际回落到了 `-apple-system` / `SF Mono`。
- **实施方案**：
  1. 引入官方开源（SIL OFL 1.1）的 `GeistVariable.woff2` 与 `GeistMonoVariable.woff2` 放到 `web/assets/fonts/` 并附 `LICENSE-Geist.txt`；
  2. 在 `web/omb.css` 顶部补 `@font-face`（`font-weight: 100 900; font-display: swap;`），确保正文 `415`、列表 `500`、标题 `600` 三档字重在 Electron 内真实生效；
  3. 在 M3 T8 下线 Legacy UI 后，同步清理不再引用的 `Hack-*.ttf` 与 `Roboto-*.ttf` 减小安装包体积（约省 ~4MB）。
- **验收标准**：Electron 壳内 `document.fonts.check('415 15px "Geist Variable"')` 返回 `true`，截图对比中英文混排清晰无发虚。

---

## M3：壳体彻底瘦身与正式 `Quorum.app` 打包

> **前置条件**：M1 + M2 在本机日常运行稳定、确认不再需要 `--view=legacy` 回退或内置 xterm 终端后执行。

### Task 7：彻底剥离 `node-pty` / `@xterm/*` 与原生 ABI 编译链
- **现状问题**：
  - [shell/package.json](../../../shell/package.json) 仍依赖 `node-pty`、`@electron/rebuild`、`@xterm/xterm`、`@xterm/addon-fit`，且 `postinstall` 会强行跑 `electron-rebuild -f -w node-pty`；
  - [shell/src/main/cli-pane.ts](../../../shell/src/main/cli-pane.ts) 与 [shell/src/main/ipc.ts](../../../shell/src/main/ipc.ts#L163-L193) 的 `ptypane:*` 在 OMB 默认路由下已完全无调用方。
- **实施方案**：
  1. 删除 `shell/src/main/cli-pane.ts`，移除 `shell/src/main/index.ts`、`shell/src/main/ipc.ts`、`shell/src/preload/index.ts`、`shell/src/preload/types.d.ts` 中所有 `CliPane` / `ptypane:*` / `openPty` 引用；
  2. 从 `shell/package.json` 移除 `node-pty`、`@xterm/xterm`、`@xterm/addon-fit`、`@electron/rebuild`，将 `postinstall` 精简为 `node scripts/ensure-electron.cjs`；移除不再适用的 `rebuild:pty` / `pty-smoke` / `selftest:pty` 脚本及对应死脚本文件；
  3. 同步更新根 `package.json` 的 `verify` 脚本（若其引用了 `pty-smoke`，改为保留 `omb-accept` / `hosts-bridge-test` 等有效壳校验）。
- **验收标准**：
  - `shell` 目录下零 `node-pty` / `xterm` 引用；
  - `npm --prefix shell run build` 与 `npm run verify` 全绿；不再触发 C++ 原生编译。

---

### Task 8：下线 Legacy 工作台 UI 遗留文件
- **现状问题**：
  - `web/` 下仍保留 ~350KB 的旧 Warp 工作台文件（`index.html`、`app.js`、`style.css`、`settings-view.js`、`sidebar-simple.js`、`status-bar.js`、`group-bubbles.js`、`omb-bridge.js`、`warp-layout.html`、`warp-settings.html`、`vendor/xterm/`），增加维护心智与打包体积。
- **实施方案**：
  1. 移除上述旧工作台文件及 `web/vendor/xterm/`（**完整保留** `web/omb*.{html,css,js}`、`web/assets/`、`web/vendor/bots/`）；
  2. 简化 `shell/src/main/window.ts`：直接加载 `web/omb.html`（移除 `--view=legacy` 分支与相关 `view-route-test` 中针对 `index.html` 的旧断言）；
  3. 核查 `src/http.ts` 静态文件根路径 `/`：默认返回 `web/omb.html`（方便直接浏览器预览）。
- **验收标准**：
  - `web/` 目录结构清爽，无失效静态资源引用；
  - 壳启动、浏览器访问 `http://127.0.0.1:7676/`、`omb-smoke`、`omb-accept` 全绿。

---

### Task 9：更名并打包轻量 `Quorum.app`
- **现状问题**：
  - [shell/scripts/package-app.cjs](../../../shell/scripts/package-app.cjs) 仍把产物命名为 `Agent Hub.app` / `Agent-Hub-<version>-arm64.dmg`，且硬检查 `app.asar.unpacked/node_modules/node-pty`。
- **实施方案**：
  1. 更新 `shell/scripts/package-app.cjs`：
     - 产品名改为 **`Quorum`**（产物 `Quorum.app` 与 `Quorum-<version>-arm64.dmg`）；
     - 去掉 `node-pty` / `node-addon-api` / `@xterm` 依赖拷贝与 `asar.unpackDir` 校验，改为纯 JS `app.asar`；
     - 由 `web/assets/quorum-logo.svg` 生成标准 macOS `.icns` 图标（存放于 `shell/assets/Quorum.icns`），传入 `packager({ icon: ... })`；
     - 保留 Electron 版本锁校验、ad-hoc `codesign`、`ELECTRON_ZIP_DIR` 离线打包通道与严格非零退出检查；
     - 产物结构自检改为校验 `Contents/MacOS/Quorum`、`Contents/Resources/app.asar` 与 Electron Framework 版本回读。
  2. 更新 `src/doctor.ts` 与 `shell/package.json`（版本号推进至 `0.2.0`），确保 `agent-hub doctor` 检查项与新版无 `node-pty` 架构一致。
- **验收标准**：
  - `npm --prefix shell run package:app` 成功产出 `Quorum.app` 与 `Quorum-0.2.0-arm64.dmg`；
  - 双击 `Quorum.app` 可正常启动、连接本机 LaunchAgent Hub、毛玻璃/HUD Bot/默认终端贴合/设置页全部正常工作。

---

## M4：仓库收尾、文档同步与里程碑封版

### Task 10：清理、全量验收、OCR 评审与里程碑打标
- **执行清单**：
  1. **清理未跟踪产物**：确认仓库根目录未跟踪的 `pastes/` 来源——若为临时测试产物则删除或加入 `.gitignore`，保证 `git status` 完全干净；
  2. **文档同步**：
     - 更新根 [README.md](../../../README.md)（目前状态停留在 2026-10-31，更新为 Quorum v0.2 OMB 界面 + T3 Code 互联能力 + 最新安装启动命令）；
     - 更新 [docs/DELIVERY.md](../../DELIVERY.md)（新增本轮交付记录、移除已废弃的 `node-pty` / `selftest:pty` 验证矩阵项、补充 `e2e:live` 与 `Quorum.app` 打包说明）；
     - 更新 [docs/README.md](../../README.md) 索引状态；
  3. **每里程碑评审与最终回归**：
     - M1 / M2 / M3 各自交付后分别执行一轮 OCR 代码评审并清零 Critical / High；
     - 最终跑全量：`npm run verify` + `npm --prefix shell run omb-accept` + `desk-pane-test` + `terminal-pane-test` + `package:app` + `npm run e2e:live`；
  4. **封版与 Dogfooding**：
     - 打里程碑 tag（如 `v0.2.0`），经用户确认后推送 `origin/main` 与 tag；
     - 将 `Quorum.app` 拖入 `/Applications` 并固定到 Dock，进入真实日常使用反馈周期。

---

## 推荐执行节奏

1. **先做 M1（T1 → T2 → T3）**：优先打通真实跨 Agent 互联与真机实战，这是 Quorum 的核心差异化价值，也能最早暴露协议与交互上的真实问题；
2. **再做 M2（T4 → T5，T6 按需）**：补齐日常使用的配置与聊天手感；
3. **稳定用 2–3 天后再做 M3（T7 → T8 → T9）+ M4（T10）**：确认不再需要回退 Legacy UI 后一次性彻底瘦身、改名打包并封版 `v0.2.0`。
