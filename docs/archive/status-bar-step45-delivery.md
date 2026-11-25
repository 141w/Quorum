# 步骤 4+5 落地记录 · 壳集成 + 状态条接线

> 状态：**已实现并验证**。评审决议全部应用（D1=18px、D6=`--warp-error`，其余按建议）。
> 设计稿：`docs/status-bar-go-design.md` v3 §5.1 / §5.2。
> 视觉评审：`docs/status-bar-visual-review.md`。

---

## 0. 为什么 4 和 5 一起做

设计稿 §7 把步骤 5 写成「web only」，但 `live.status` 的**写方在步骤 4**（壳的 StatusClient + IPC）。
只做 5 会产出一段没有数据源、无法验证的死代码。所以本轮按**一条垂直切片**交付：
Go 服务 → 壳 spawn/代理 → IPC → renderer 渲染，端到端可跑、可断言。

## 1. 改动清单

| 文件 | 性质 | 说明 |
|---|---|---|
| `shell/src/main/status-client.ts` | 新增 454 行 | spawn + supervise + health ready 门闩 + SSE + 版本校验 |
| `shell/src/main/hub-client.ts` | +9 行 | 加 `getToken()`，复用已解析的 human token，不新增解析逻辑 |
| `shell/src/main/ipc.ts` | +7 行 | `status:snapshot` / `status:state` 两通道 |
| `shell/src/preload/index.ts` | +4 行 | 四个方法：两 invoke + 两 subscribe |
| `shell/src/main/index.ts` | +40 行 | app 级单例装配 + before-quit 异步收尾 + selftest 状态断言 |
| `web/status-bar.js` | 472 行（重写） | MOCK → 真实快照 + 权威规则回落 + `__shellState` 投影 |
| `web/index.html` | +2 行 | script 引用（步骤 5 前已加） |
| `shell/scripts/status-smoke.cjs` | 新增 261 行 | 无头 StatusClient 冒烟，30 项 |
| `shell/scripts/status-ipc-smoke.cjs` | 新增 | IPC 契约冒烟，16 项 |
| `scripts/status-smoke.mjs` | 修 1 处 | **修既有启动竞态**（见 §4） |
| `package.json` / `shell/package.json` | +3 行 | 两个新 smoke 挂进 verify 链 |

**未碰**：`web/app.js`、`web/style.css`、hub `src/`、`cmd/quorum-status/`（Go 源码一行未改）。

## 2. 关键实现决定

### 2.1 权威规则：不可用就**完全撤掉装饰**
设计稿要求「单一渲染路径，不会双轨显示」。实现上不是"回落到另一种环"，而是
`undecorateRow()` 把行还原成 app.js 原样（撤环、还原副标题文本、**还原 `.busy` 绿字 class**）。
实测三态切换：service → fallback → service，行内容与 class 完全正确复位。

### 2.2 `__shellState` 用访问器补投影
`publishShellState()` 每次整体赋值 `window.__shellState`，不能改 app.js。
用 `Object.defineProperty` 的 getter 在**每次读取时**补 `status` 字段，
保证探针任何时刻读到的都带投影（而不是只在 sidebar render 后才有）。

### 2.3 行 → agent id 靠 title 第一段
app.js 没把 id 写进 DOM，但 `el.title = agent.id + ' · ' + role + ' · ' + runtime`（app.js:1485）。
取第一段即 id，无需改 app.js。**这是个隐含契约**：若将来改 title 格式，这里要跟着改。

### 2.4 回落读 class 只读一次
装饰会撤掉 `.busy` class，再读就会误判 idle。所以首次读到的值记在 `dataset.sbBusy`；
app.js 每次 render 重建行，dataset 随之刷新，不会读到上一代陈旧值。

### 2.5 before-quit 必须异步拦一次
Go 子进程要 SIGTERM + 等 3s → SIGKILL。直接 `app.quit()` 会留孤儿。
实现用 `event.preventDefault()` + 收尾完成后置 `statusStopped` 再 quit（防重入死循环）。

## 3. 验证结果（全部实跑）

| 套件 | 结果 |
|---|---|
| `npm run smoke`（5 个套件） | 全绿（含 Go status-smoke 18/18） |
| `shell run status-smoke` | **30/30** |
| `shell run status-ipc-smoke` | **16/16** |
| `tsc`（hub + shell） | 无错 |
| renderer 权威规则（真实浏览器 + 注入桥） | service / fallback / recovered 三态全对 |
| 注意力条点击 | `selected` 从 `channel` → `thread/t-42`，走既有 selectShellTarget |
| D6 色值 | failed 在**深浅两主题**都是 `rgb(188,54,42)` |
| prefers-reduced-motion | 全部 `animation:none`，done 静态 0.45 |
| impeccable detect | `[]`（无 finding） |

### 30 项 StatusClient 冒烟覆盖
spawn/ready 门闩、五态矩阵（含 quorum 巡检 busy）、attention 三类 + 倒序、
SSE 全链路（改替身 → Go 防抖 → `agent.state_changed` 到达）、seq 去重、
**版本不匹配 → warning 且不阻断**、**二进制缺失 → available=false 静默降级 + snapshot 返回 null**、
**stop() 后 Go 进程真的没了（lsof 验 pid）**。

### 16 项 IPC 冒烟覆盖
两通道注册与透传、既有 `shell:snapshot` 未被破坏、
`StatusClient=null` 时返回 null 不抛错、preload 四个新方法 + 既有方法都还在。
用替身 electron 模块加载**真实编译产物**，不是 mock 逻辑。

## 4. 顺手修掉的既有缺陷（步骤 1-3 遗留）

**`scripts/status-smoke.mjs` 启动竞态**：原代码同时 spawn 替身 hub 与 Go，
Go 的首帧 refresh 可能打在还没 listen 的端口上；此后 Go **只在 30s 兜底 tick 才重试**
（SSE 重连不发 `reconnects` 信号，`watchConfig` 首轮只记 baseline），
而冒烟的 ready 门闩只等 8s → **必然超时**。实测 3/3 稳定失败，等到 t+30s 才 ready。

- 修法：先等替身 `/v1/health` 200，再 spawn Go。改完 18/18 恢复。
- **同一竞态在真实场景也成立**（壳比 hub 先起来），所以我把壳的 ready 门闩从 15s 提到 **35s**：
  门闩短于 Go 的 30s 兜底周期，会把一次正常慢启动误判成失败并反复重启，5 次后彻底放弃。
- **未改 Go 源码**（本步约束）。建议二期让 SSE 重连成功也发一次 `reconnects`，
  把「hub 晚到」的恢复时间从 30s 降到 1s 级。已记在 §6。

## 5. 本步没能验证的（受限，非遗漏）

- **Electron GUI selftest 跑不起来**：DSH 文件沙箱禁止 Electron 的 sandbox 初始化
  （`Failed to initialize sandbox` → GPU 进程 FATAL → SIGTRAP）。
  已改为两个无头冒烟覆盖同一契约（StatusClient 30 项 + IPC 16 项），
  并在 `runSelfTest` 里加了 `statusTest` 断言，**待有 GUI 权限时跑一次**。
- **`pty-smoke` 在本沙箱失败**（`posix_spawnp failed`）：与本步无关，
  该文件未被我改动，是沙箱禁止 spawn 原生进程所致。
- **打包态未验**（步骤 6）：`asar.unpackDir` 扩容、`bin/version.txt` 三方校验都还没做。

## 6. 交给下一步（步骤 6 打包）

1. `package-app.cjs` 5 处改动（设计稿 §6.2）：拷二进制 + version.txt、
   `unpackDir` 数组化、结构自检、版本三方比对、签名复验。
2. CI 两个 job 加 `setup-go`。
3. 建议修 Go 侧「hub 晚到」恢复慢（§4），可显著改善冷启动体验。
4. 有 GUI 权限时跑 `SHELL_SELFTEST=1`，核对 `selftest-report.json` 的 `statusTest`。

## 7. 复现

```bash
npm run build:status                      # 需要 Go；本机未装，用已构建产物
npm run smoke                             # 5 套件
npm --prefix shell run status-ipc-smoke    # 16 项
npm --prefix shell run status-smoke        # 30 项
```

浏览器预览（MOCK 五态）：`cd web && python3 -m http.server 49920`。
壳模式真实数据需要 Electron GUI 权限。
