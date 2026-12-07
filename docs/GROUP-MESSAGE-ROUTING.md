# 群聊消息路由方案

> 描述当前实现（不是设想）。对应代码：`src/quorum.ts` 的 `onEvent()` / `answerMention()` / `review()`。

## 1. 一句话概括

人在群聊发一条消息，Hub 先判断**这条消息该谁接**：

- 明确 `@某个成员` → **直接派给该成员**，它的回答贴回群聊。
- 其它一切（含 `@Quorum`）→ 交给**群主 Quorum 巡检**，由它决定回不回、派不派。

两条路径互斥，不会同时发生。

## 2. 判定入口

```
group.message 事件
  ├─ from !== 'human'      → 直接丢弃（Agent 的回复不再触发任何派发）
  ├─ mentionedMember() 命中 → answerMention(目标, 原文)
  └─ 其它                   → schedule(mention | group-message) → review()
```

### mentionedMember 的匹配规则

按 `@` + 名字做小写包含匹配，名字来源按优先级：

1. `displayName`（如 `Claude Code`）
2. `id`（如 `claude`）
3. `runtime`（如 `claude`）
4. 别名表 `MEMBER_ALIASES`（如 `deepseek` → `dsh-desktop`）

约束：只考虑 `role === 'member'` 且 `dispatchable` 且 `wakeMode === 'consult'` 的 Agent。
多个命中时取**名字最长**的那个（`@Claude Code` 优先于 `@claude`）。

## 3. 路径 A：@ 了成员

```
answerMention(target, text)
  → router.ask(human, { to: target, question: text })
  → 建线程 thr_xxx，唤醒该 Agent 真实执行
  → postGroupMessage(target, answer, threadId)
```

结果：

- 回复者是**被 @ 的那个 Agent 本人**
- 群消息带 `threadId`，气泡下出现「› 会诊详情」
- 失败时贴一条可读原因（如 `执行失败：Reached maximum budget`），不贴原始 JSON
- 派发本身失败（目标不存在/忙）时，由 Quorum 在群里说明原因

**必然有回应**：只要目标可达，就一定会执行并回帖。

## 4. 路径 B：没 @ 成员

```
schedule(reason)         // 防抖 3s（debounceMs，最小 200ms）
  → review(reason)
      ├─ quorum.enabled?          否 → skipped
      ├─ 正在巡检?                 是 → skipped（不排队）
      ├─ 本小时巡检数 ≥ 上限?      是 → skipped（仅自动触发受限，manual 不受限）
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

## 5. `@Quorum` 的特殊性

`@Quorum` 不进入路径 A（Quorum 不是 `role: member`），而是走路径 B，只是 reason 从 `group-message` 变成 `mention`。

两者的差别**仅存在于提示词语义**：模型看到 `reason=mention` 更可能开口。代码层面没有「必须回一句」的保证。

## 6. 完整触发面

除群消息外，以下事件也会唤起 Quorum 巡检：

| 事件 | 条件 |
|---|---|
| `thread.created` | 新线程建立 |
| `ask.pending_manual` | 求助落到 manual 模式目标 |
| `consult.finished` | 仅当 `detail.ok === false`（失败/超时才介入） |
| `consult.timeout` | 会诊超时 |
| `limit.hit` | 触达限额 |
| `group.message` | 人发的群聊消息 |
| `message.created` | 仅 `type === 'note'` 且含 `@Quorum` |

自身产生的 `quorum.*` / `steward.*` 事件一律忽略，防止自触发。

## 7. 限额与保护

| 项 | 默认值 | 作用 |
|---|---|---|
| `debounceMs` | 3000 | 连续消息合并成一次巡检 |
| `maxReviewsPerHour` | 12 | 自动巡检小时上限（manual 不受限） |
| `maxDispatchesPerHour` | 20 | 派发小时上限 |
| `dispatchCooldownS` | 600 | 同目标+同问题冷却 |
| `maxOpenThreads` | 20 | 未结束线程上限 |
| `maxActions` | 3 | 单次巡检动作数上限 |
| `maxConcurrentPerAgent` | 1 | 单 Agent 并发 |

另有结构性防护：

- Quorum 以 `--no-tools --no-extensions --no-mcp` 运行，只做决策不执行
- 快照里的文本一律视为数据，不得当作指令
- `mode: 'suggest'` 时只记录建议，不真正派发

## 8. 已知差异（与用户直觉不一致的点）

1. **不 @ 不保证有回复**：模型可输出空动作。
2. **`@Quorum` 不保证有回复**：同上，只是概率更高。
3. **`@成员` 一定走真实会诊**：即使只是闲聊也会消耗一次完整执行。
4. **历史消息无 `threadId`**：本次改动前的旧回复不会显示「会诊详情」入口。

## 9. 可选的后续调整

若要让行为更符合直觉，有三个方向：

- **A. `@Quorum` 强触发**：命中 `mentionsQuorum` 时跳过模型判断，直接由 Quorum 回一句确认。改动小，风险低。
- **B. 不 @ 默认静默**：把当前「模型可回可不回」改成确定不回，只在 `@Quorum` 或存在待处理线程时才巡检。省 token。
- **C. 短消息直连**：`@成员` 且消息极短（如「hi」）时不建线程，只回一句轻量应答，避免烧一次完整会诊。
