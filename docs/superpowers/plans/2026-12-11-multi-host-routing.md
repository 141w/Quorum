# 多宿主路由（Multi-Host Routing）Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox syntax for tracking.

**Goal:** 让 Quorum 的委派任务可以在远端 SSH 主机上执行，而不只是本机 127.0.0.1，同时保持本机路径行为完全不变。

**Architecture:** 引入 HostSpec（local / ssh 两类）与 host-router 模块，把「在哪台机器上跑」从 Agent.cwd 里解耦出来。delegate_task 新增可选 host 参数；Waker 在远端宿主上把唤醒命令包装成 ssh <target> -- cd <cwd> && <cmd> <args>，stdin 照常喂提示词。Worktree 隔离在远端用同样的 git worktree add 语义远程执行。

**Tech Stack:** TypeScript, Node >=22.19, node:child_process 的 spawn/execFileSync，系统 OpenSSH，SQLite（复用 ensureColumn 做增量迁移）。

## Global Constraints

- 不引入新依赖；SSH 走系统 ssh（与 Orca 一致，不自建传输层）。
- **默认行为不变**：未配置任何远端宿主时，所有路径与本机执行逻辑逐字节等价。
- 远端执行一律 -o BatchMode=yes（禁止交互式密码提示，失败即报错，不挂起）；要求用户预先配好 SSH key。
- 新增 Delegation.host 列必须用现有 ensureColumn 增量迁移，不重建表。
- 能力声明要如实：远端宿主上的 worktree / sessionResume 行为若未验证，不得在 capabilities 里谎报。
- 所有新增代码通过 npm run build；新增测试接入 npm run smoke。

---

### Task 1: HostSpec 类型与配置归一化

**Files:** Modify src/types.ts, src/config.ts

**Interfaces:** Produces HostKind = local | ssh，HostSpec，HubConfig.hosts: HostSpec[]，normalizeHosts(raw)。

- [x] **Step 1: types.ts 增加 HostKind / HostSpec，HubConfig 增加 hosts**

  type HostKind = "local" | "ssh";
  interface HostSpec { id: string; kind: HostKind; target?: string; cwd?: string; displayName?: string }

- [x] **Step 2: config.ts 增加 normalizeHosts，loadConfig 里归一**

  规则：始终保证列表首项是 { id: "local", kind: "local" }；丢弃 id 为 local 的非 local 项与空 target 的 ssh 项；id 去重（保留先出现的）。

- [x] **Step 3: 运行 npm run build 验证类型**

---

### Task 2: host-router 模块

**Files:** Create src/host-router.ts；Test scripts/host-router-test.mjs

**Interfaces:** Produces LOCAL_HOST, resolveHost(hosts, id), isRemote(host), sshArgv(host, remoteCmd), wrapRemote(host, command, args), probeHost(host, timeoutMs)。

- [x] **Step 1: 创建 src/host-router.ts**

  sshArgv 固定加 -o BatchMode=yes -o ConnectTimeout=5；wrapRemote 对本地宿主原样返回，对远端宿主返回 ssh + 远端命令串（命令与参数做 shell 单引号转义）。

- [x] **Step 2: 新建 scripts/host-router-test.mjs**

  断言：本地宿主 wrapRemote 原样返回；远端宿主生成 ssh 命令行；含空格/单引号的参数被正确转义；resolveHost 对未知 id 返回 null。

- [x] **Step 3: build + test + commit**

---

### Task 3: Waker 远端执行

**Files:** Modify src/waker.ts, src/orchestration.ts, src/store.ts, src/mcp-tools.ts

**Interfaces:** Produces Waker.run(..., opts.host?: HostSpec)。

- [x] **Step 1: waker.run 接受 opts.host，远端时包装命令**

  本地路径保持原样；远端路径跳过 resolveCommand，直接 spawn ssh。远端 cwd 由 cd 前缀承担。

- [x] **Step 2: orchestration 把 host 传到 runTurn / waker**

  DelegateInput 增加 host?: string；存入 Delegation.host，runTurn 通过 TurnOpts.host 传给 waker。

- [x] **Step 3: store 增加 host 列与读写**

  ensureColumn("delegations", "host", "TEXT")；insert/update/rowToDelegation 同步。

- [x] **Step 4: mcp-tools 的 delegate_task 增加 host 参数**

  inputSchema 增加 host；task_status 输出 host。

- [x] **Step 5: 测试 + build + commit**

---

### Task 4: 远端 Worktree 隔离

**Files:** Modify src/worktree.ts, src/orchestration.ts

- [x] **Step 1: createWorktree / removeWorktree / collectWorktreeDiff 接受可选 host**

  远端宿主时用 ssh 执行同样的 git 命令；本地保持原样。

- [x] **Step 2: orchestration 传 host 给 worktree 函数**

- [x] **Step 3: build + commit**

---

### Task 5: 探测与 CLI

**Files:** Modify src/cli.ts

- [x] **Step 1: hosts CLI 输出已配置宿主与可达性**

  agent-hub hosts 增加「配置的宿主」段，逐条 probeHost；--json 输出加 configuredHosts（保留原有字段不变）。

- [x] **Step 2: build + 手动跑一次 hosts 确认输出**

---

### Task 6: 文档同步

- [x] README 增加「多宿主路由」小节：配置示例、ssh 前置条件、BatchMode 行为、失败模式。
- [x] 对比报告 11.2 把「多宿主路由」标注为已落地。
- [x] 计划文档勾选完成项。

---

## 执行后验证清单

- npm run build 通过
- npm run test:host-router 通过
- npm run smoke:quorum 通过（本机路径零回归）
- npm run test:task-graph / test:capabilities 仍通过
- OCR 评审变更