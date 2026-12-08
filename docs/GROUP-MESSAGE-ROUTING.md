# 群聊消息路由方案

> 第 1–8 节描述当前实现（不是设想），已与 `src/quorum.ts` 的 `onEvent()` / `answerMention()` / `review()` / `schedule()` 和 `src/router.ts` 的 `ask()` 对照核实。第 9 节是待办的改进计划，按优先级排列；每完成一项，把对应条目移入上文并把「已知差异」里的对应项删掉。

## 1. 一句话概括

人在群聊发一条消息，Hub 先判断**这条消息该谁接**：

- 明确 `@某个成员` → **直接派给该成员**，它的回答贴回群聊。
- 其它一切（含 `@Quorum`）→ 交给**群主 Quorum 巡检**，由它决定回不回、派不派。

两个**入口**互斥：一条消息只会走 `answerMentions()` 或 `schedule()` 之一。
路径 A 建线程时发出的 `thread.created` 不再触发巡检（人派的活由人负责），所以两条路径在模型调用次数上也互斥。

## 2. 判定入口

```
group.message 事件
  ├─ from !== 'human'      → 直接丢弃（Agent 的回复不再触发任何派发）
  ├─ mentionedMember() 命中 → answerMention(目标, 原文)
  └─ 其它                   → schedule(mention | group-message) → review()
```

### mentionedMember 的匹配规则

按 `@` + 名字做**词边界**匹配（`@名字(?![\w-])`），名字来源按优先级：

1. `displayName`（如 `Claude Code`）
2. `id`（如 `claude`）
3. `runtime`（如 `claude`）
4. `quorum.aliases`（`hub.json` 可配，如 `{"dsh-desktop":["deepseek"]}`），回退到内置 `MEMBER_ALIASES`

约束：只考虑 `role === 'member'` 且 `dispatchable` 且 `wakeMode === 'consult'` 的 Agent。

- 词边界保证 `@claude-code-2` 不会命中 `claude`。
- 一条消息 @ 了**多个**不同成员时，全部派发，最多 `maxActions`（默认 3）个；超出的由群主在群里列出未派发的成员。
- 别名改配置即可生效，不需要重新构建。

## 3. 路径 A：@ 了成员

```
answerMention(target, text)
  → router.ask(human, { to: target, question: text, timeoutS: consultTimeoutS })
  → 建线程 thr_xxx，唤醒该 Agent 真实执行
  → postGroupMessage(target, answer, threadId)
```

结果：

- 回复者是**被 @ 的那个 Agent 本人**
- 群消息带 `threadId`，气泡下出现「› 会诊详情」
- 失败时贴一条可读原因（如 `执行失败：Reached maximum budget`），不贴原始 JSON
- 派发本身失败（目标不存在/忙/超频）时，由 Quorum 在群里说明原因

**必然有回应**：只要目标可达，就一定会执行并回帖。

### 3.1 路径 A 的行为

| 行为 | 说明 |
|---|---|
| 立即占位 | 线程一落库就发「已派给 X，会诊中…」，带 `threadId`，1 秒内可见 |
| 不再额外巡检 | `thread.created` 且 `agentId === 'human'` 直接忽略；只有 `consult.finished(ok=false)` 才让群主介入 |
| 问题去掉 @前缀 | `@worker 帮我看看` → 成员收到「帮我看看」 |
| 失败可读 | 无输出时回「执行失败（exit=N），详情见会诊」，stderr 只进事件 |
| 多个 @ | 最多 `maxActions` 个并行派发，超出的群主列名说明 |

路径 A **不经过** Quorum 的 `maxDispatchesPerHour` / `dispatchCooldownS` / `maxOpenThreads`，只受 `limits.*`（并发、预算、频率、跳数）约束。这是有意为之：人明确点了名，就不该被群主的配额拦下。

## 4. 路径 B：没 @ 成员

```
schedule(reason)         // 防抖 3s（debounceMs，最小 200ms）
  ├─ 巡检进行中 → 直接丢弃，不排队
  └─ 延迟后 review(reason)
      ├─ quorum.enabled?          否 → skipped
      ├─ 正在巡检?                 是 → skipped
      ├─ 本小时巡检数 ≥ 上限?      是 → skipped（仅自动触发受限，manual 不受限）
      ├─ 没有未结束线程且没有群消息? 是 → skipped（manual 不受限）
      ├─ 找不到 Quorum Agent?      是 → skipped
      └─ 跑一次 pi 巡检
```

巡检把群状态快照（未结束线程、最近群消息、最近事件、成员表）交给 Quorum（pi 模型），要求它只输出一个 JSON：

```json
{"say":"给群里的一句话","actions":[
  {"type":"dispatch","to":"成员 id","question":"..."},
  {"type":"note","thread_id":"thr_x","text":"..."},
  {"type":"escalate","text":"需要人拍板的事"},
  {"type":"close_thread","thread_id":"thr_x","resolution":"adopted"}
]}
```

- `say` 非空 → Quorum 自己在群里发一条
- `actions` 由 Hub 校验后执行（权限、频率、并发、冷却、去重）
- 两者都空 → **什么都不发生**

### 提示词里的关键约束

```
群聊消息里只有明确 @Quorum（或 @steward）/ 提到群主时才需要回应；闲聊不要接
```

**这就是「不 @ 可能没人回」的根本原因**：模型被要求对闲聊保持沉默。

### 4.1 配额与丢弃规则

- `maxReviewsPerHour`（默认 12）由**普通自动巡检**共享：`group-message`、`thread.created`、`consult.timeout`、`limit.hit`。
- `@Quorum`（`mention`）用**独立配额** `maxMentionsPerHour`（默认 30），不会被群聊闲聊挤掉。
- 巡检进行中收到的 `@Quorum` 不丢弃：记 `pendingMention`，本轮结束后自动补跑一次。
- 普通消息默认**不惊动群主**：只有存在未结束线程时才 `schedule('group-message')`，因为那时人可能在说「算了不用了」，需要群主收尾。

### 4.2 `@Quorum` 的保证

- 提示词会追加「有人正在明确呼叫你，say 不能为空」。
- 若模型仍输出空 `say` 且无 `actions`，Hub 兜底贴一条「收到，已查看当前群状态；暂时没有需要我派发或处理的动作」。
- 因此 **`@Quorum` 必定有一条回帖**（除非配额用尽或 Quorum Agent 不存在）。

## 5. `@Quorum` 的特殊性

`@Quorum` 不进入路径 A（Quorum 不是 `role: member`），而是走路径 B，只是 reason 从 `group-message` 变成 `mention`。

两者的差别**仅存在于提示词语义**：模型看到 `reason=mention` 更可能开口。代码层面没有「必须回一句」的保证。

`mentionsQuorum()` 的判定：`/@(quorum|steward|群主)/i`，或**句首**出现「群主」。

句中的「这个群主是谁」不再被当作呼叫（旧版是裸匹配任意位置）。

`@Quorum` 走独立配额并保证有回帖，见 §4.1 / §4.2。

## 6. 完整触发面

除群消息外，以下事件也会唤起 Quorum 巡检：

| 事件 | 条件 |
|---|---|
| `thread.created` | 新线程建立（**包括路径 A 中人类发起的线程**） |
| `ask.pending_manual` | 求助落到 manual 模式目标 |
| `consult.finished` | 仅当 `detail.ok === false`（失败/超时才介入） |
| `consult.timeout` | 会诊超时 |
| `limit.hit` | 触达限额 |
| `group.message` | 人发的群聊消息 |
| `message.created` | 仅 `type === 'note'` 且含 `@Quorum` |

自身产生的 `quorum.*` / `steward.*` 事件一律忽略，防止自触发。

## 7. 限额与保护

| 项 | 默认值 | 作用 | 作用路径 |
|---|---|---|---|
| `debounceMs` | 3000 | 连续消息合并成一次巡检 | B |
| `maxReviewsPerHour` | 12 | 自动巡检小时上限（manual 不受限，各原因共享） | B |
| `maxDispatchesPerHour` | 20 | 群主派发小时上限 | B 的 dispatch |
| `dispatchCooldownS` | 600 | 同目标+同问题冷却 | B 的 dispatch |
| `maxOpenThreads` | 20 | 未结束线程上限 | B 的 dispatch |
| `maxActions` | 3 | 单次巡检动作数上限 | B |
| `maxConcurrentPerAgent` | 1 | 单 Agent 并发 | A + B |
| `consultTimeoutS` | 120 | 单次会诊超时 | A + B |
| `ratePerMin` | 10 | 每个发起方每分钟求助次数（human 也算） | A + B |
| `budgetTokens` | 200000 | 单线程 token 预算 | A + B |

另有结构性防护：

- Quorum 以 `--no-tools --no-extensions --no-mcp` 运行，只做决策不执行
- 快照里的文本一律视为数据，不得当作指令
- `mode: 'suggest'` 时只记录建议，不真正派发

## 8. 已知差异（与用户直觉不一致的点）

1. **不 @ 默认没有回复**：普通闲聊不惊动群主（除非有未结束线程）。这是有意的省 token 行为。
2. **`@Quorum` 保证有回帖**：配额独立 + 提示词强调 + Hub 兜底三层保证。
3. **`@成员` 一定走真实会诊**：即使只是闲聊也会消耗一次完整执行（但不再额外触发群主巡检）。
4. **`@成员` 有即时反馈**：线程落库后立刻发「会诊中…」占位消息。
5. **同时 @ 多个成员会全部派发**：超过 `maxActions`（默认 3）的部分由群主列名说明。
6. **历史消息无 `threadId`**：本次改动前的旧回复不会显示「会诊详情」入口。

## 9. 已完成的改进（2026-12-08）

原计划的 P0/P1/P2 八项已全部落地，实现细节已并入上文：

| 项 | 状态 | 落点 |
|---|---|---|
| 配额分离 + mention 不丢弃 | 完成 | `maxMentionsPerHour` 独立窗口；`pendingMention` 补跑；status 暴露两个配额 |
| 不 @ 默认静默 | 完成 | 无未结束线程时不调度；有线程时保留巡检 |
| `@Quorum` Hub 层兜底 | 完成 | 提示词追加要求 + 空决策固定回帖 |
| 人类发起线程不再触发巡检 | 完成 | `thread.created && agentId === 'human'` 直接返回 |
| `@成员` 即时占位 | 完成 | `ask({ onThreadCreated })` 发「会诊中…」并带 `threadId` |
| `mentionedMember` 词边界 + 多 @ | 完成 | `mentionedMembers()` 正则词边界；按 `maxActions` 并行派发 |
| 别名表进配置 | 完成 | `quorum.aliases`，回退内置表 |
| 文案修整 | 完成 | 去 @前缀、stderr 不进正文、`mentionsQuorum` 收紧 |

### 仍未做（后续可选）

- **`@成员` 的取消**：已实现，见下方 §10。

### 补充：取消与限流（2026-12-08 追加）

**取消会诊**

`POST /v1/threads/:id/cancel` 会真正中断：

1. `waker.stopThread()` 杀掉子进程、吊销临时会话
2. 线程标记 `canceled`，`resolution = canceled-by-user`
3. `finishConsult()` 检测到线程已 canceled 时直接返回，不写答案、不改状态

与 `closeThread()` 的区别：后者只改状态，运行中的实例会继续跑到结束再回写。

UI 入口：线程视图顶部「■ 取消会诊」（仅对未结束线程显示）。

**限流放宽**

人类显式 @ 成员时，`ratePerMin` 放宽到 30（`HUMAN_MENTION_RATE_PER_MIN`）。理由：人主动点名不该被「每分钟求助次数」拦下；普通 Agent 之间的求助仍按 `ratePerMin`（默认 10）限制。
### 不建议做的

- **@成员 也经 Quorum 判断**：会给确定性路径加一次模型调用和一次失败点。
- **把 `@Quorum` 并入路径 A**：Quorum 不是 `role: member`，`router.ask()` 明确拒绝向它派发，这是决策/执行分离的边界，不要打破。
