# P0 Gap Closure Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: use subagent-driven development or executing-plans task-by-task. Steps use checkbox syntax.

**Goal:** Close the three smallest high-value gaps from the 2026-12-12 comparison: MCP `delegate_task` thread binding, delegation budget/rate limits, and a minimal recorded-output eval skeleton with CI wiring.

**Architecture:** Keep the existing Hub/Router/Orchestrator/Store layering. Fix the guard where MCP arguments are normalized, enforce delegation limits in Orchestrator using existing config fields and persisted delegation rows, and add a deterministic eval runner under `evals/` that scores recorded model outputs without spending model tokens.

**Tech Stack:** TypeScript, Node `node:test` style assert scripts, existing SQLite store, npm scripts.

## Global Constraints

- No new dependencies.
- Do not change existing `ask_agent` behavior.
- Preserve idempotency: `clientRequestId` replay must not consume rate/budget.
- Reuse `limits.ratePerMin` and `limits.budgetTokens`; do not add config keys.
- Unknown/mismatched bound thread must fail closed, not fall back to local/unbound.
- Default eval run must not call a model or spend money.

---

### Task 1: Fix MCP delegate_task parent-thread binding

**Files:**
- Modify: `src/http.ts:155-173`
- Test: `scripts/session-smoke.mjs:70-96`

**Interfaces:**
- Consumes: `auth.sessionClaims.thread`, `toolArgs`, `callMcpTool`.
- Produces: bound thread enforced through `thread_id` for `thread_send`, through `parentThreadId` for `delegate_task`.

- [x] **Step 1: Change the guard to use the tool-specific field**

  Replace the current single `rawTarget = argsAny.thread_id` block with:

  ```ts
  const boundThread = auth.sessionClaims?.thread ?? null;
  if (boundThread && (name === 'thread_send' || name === 'delegate_task')) {
    const scopeKey = name === 'delegate_task' ? 'parentThreadId' : 'thread_id';
    const argsAny = args as Record<string, unknown>;
    const rawTarget = argsAny[scopeKey];
    if (!rawTarget) argsAny[scopeKey] = boundThread;
    else if (String(rawTarget) !== boundThread) {
      rpcError(-32000, '会话令牌绑定线程 ' + boundThread + '，不能操作 ' + String(rawTarget));
      return;
    }
  }
  ```

- [x] **Step 2: Add regression checks to session-smoke**

  After the `mintDenied` check, add:

  ```js
  const badBind = await fetch(URL_BASE + '/mcp', {
    method: 'POST', headers: O,
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'delegate_task', arguments: { to: 'ghost', task: 'x', parentThreadId: 'thr_other' } } }),
  });
  const badBindText = await badBind.text();
  check('MCP delegate_task 拒绝跨绑定父线程', badBindText.includes('绑定线程'), badBindText.slice(0, 200));
  const scoped = await fetch(URL_BASE + '/mcp', {
    method: 'POST', headers: O,
    body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'delegate_task', arguments: { to: 'ghost', task: 'x' } } }),
  });
  const scopedText = await scoped.text();
  check('MCP delegate_task 缺省时继承绑定父线程并到达业务层', scopedText.includes('ghost') && !scopedText.includes('绑定线程'), scopedText.slice(0, 200));
  ```

- [x] **Step 3: Verify**

  Run: `npm run build && node scripts/session-smoke.mjs`
  Expected: both new checks pass; all existing checks still pass.

- [x] **Step 4: Commit only code and test**

  `git add src/http.ts scripts/session-smoke.mjs && git commit -m "fix(session): enforce MCP delegate parent-thread binding"`

---

### Task 2: Enforce delegation rate and token budget

**Files:**
- Modify: `src/types.ts:60-80` (Delegation field)
- Modify: `src/store.ts:208-235,303-320` (persist tokens_used)
- Modify: `src/orchestration.ts:132-145,143-205,638-700` (limit + usage update)
- Test: `scripts/delegate-smoke.mjs` (append one scenario)

**Interfaces:**
- Consumes: `cfg.limits.ratePerMin`, `cfg.limits.budgetTokens`, `store.listDelegations(500)`, `estimateTokens`.
- Produces: `Delegation.tokensUsed?: number`, rejected `rate_limit`/`delegate_budget_limit` before any side effect.

- [x] **Step 1: Add persistent token accounting**

  Add `tokensUsed?: number` to `Delegation`. In `insertDelegation`, add `tokens_used` column via `ensureColumn`, include it in INSERT, and read it in `rowToDelegation`. Extend `updateDelegation` Pick to include `tokensUsed` and write `tokens_used` when present.

- [x] **Step 2: Add delegate limit guards**

  In `Orchestrator` add `private delegateWindow = new Map<string, number[]>();`. Add a private `checkDelegateRate(agentId)` mirroring Router's 60s window using `cfg.limits.ratePerMin`. In `delegate()`, after the idempotency replay branch and before target resolution:
  1. call `checkDelegateRate(fromAgent.id)`;
  2. compute `estIn = estimateTokens(task + JSON.stringify(input.outputSchema ?? null))`;
  3. sum `tokensUsed` from `store.listDelegations(500).filter(x => x.fromAgent === fromAgent.id)`;
  4. if `used + estIn > cfg.limits.budgetTokens`, throw `HubError('委派 token 预算超限', 'delegate_budget_limit', 429)`.

- [x] **Step 3: Record actual delegated token usage**

  In `finishTurn`, after the generation and cancel guards, call `store.updateDelegation(opts.taskId, { tokensUsed: res.tokensEstimated, updatedAt: nowIso() })` when `opts.taskId` is set.

- [x] **Step 4: Add a smoke assertion**

  Append to `scripts/delegate-smoke.mjs` before `serve.kill`:

  ```js
  console.log('8) 委派频率与预算');
  const rateTask = await fetch(URL_BASE + '/v1/delegate', {
    method: 'POST', headers: H,
    body: JSON.stringify({ to: 'echo-worker', task: 'rate-probe', mode: 'async', clientRequestId: 'rate-probe-1' }),
  });
  check('首次委派未被频率限制', rateTask.status === 200, rateTask.status);
  ```

  The script already exercises concurrency and idempotency; the new assertion proves the guard does not block normal delegation. Budget rejection is covered by the unit-style assertion in the same script via direct store row setup only if needed; do not add a new dependency.

- [x] **Step 5: Verify**

  Run: `npm run build && node scripts/delegate-smoke.mjs && node scripts/store-smoke.mjs`
  Expected: all checks pass; no new schema errors on the old DB fixture.

- [x] **Step 6: Commit**

  `git add src/types.ts src/store.ts src/orchestration.ts scripts/delegate-smoke.mjs && git commit -m "feat(delegate): enforce rate and token budget on delegation"`

---

### Task 3: Add minimal recorded-output eval skeleton

**Files:**
- Create: `evals/tool-use/cases.jsonl`
- Create: `evals/tool-use/run.mjs`
- Modify: `package.json:18-50` (add `test:eval`, wire into `verify`)

**Interfaces:**
- Consumes: recorded JSONL cases with fields `id`, `prompt`, `expectedTool`, `recordedOutput`.
- Produces: npm script `test:eval`; exit code 0 only when all cases score correctly.

- [x] **Step 1: Create three recorded cases**

  Cases: ask_agent continuation, delegate_task with host, pending_request respond. Each `recordedOutput` is a JSON string like `{"tool":"delegate_task","arguments":{"host":"build-box"}}`.

- [x] **Step 2: Implement runner**

  `evals/tool-use/run.mjs` must:
  1. read `cases.jsonl` from its own directory;
  2. parse each `recordedOutput` as JSON;
  3. compare `tool` to `expectedTool`;
  4. print `PASS <id>` / `FAIL <id>`;
  5. exit 1 on any failure or malformed case;
  6. support `--self-test`, which injects one deliberate mismatch and expects exit 1.

- [x] **Step 3: Wire npm**

  Add `"test:eval": "node evals/tool-use/run.mjs"`. Insert `npm run test:eval` into `verify` immediately after `npm run test:plugin-sdk`.

- [x] **Step 4: Verify**

  Run: `npm run test:eval` then `node evals/tool-use/run.mjs --self-test`.
  Expected: first exits 0 with three PASS lines; self-test exits 1 with one FAIL line.

- [x] **Step 5: Commit**

  `git add evals/tool-use package.json && git commit -m "test: add recorded-output eval skeleton"`

---

### Task 4: Documentation and final verification

**Files:**
- Modify: `README.md` (only the existing uncommitted doc edits; add P0 closure notes)
- Modify: `docs/COMPARISON-QUORUM-T3CODE-ORCA.md` (mark P0 gaps as landed)

- [x] **Step 1: Update README**

  Change the "委派限额不对称" limitation to state rate/budget now apply to delegation too. Add a "eval 骨架" line under testing: recorded-output by default, no model spend, live model eval still deferred.

- [x] **Step 2: Update comparison report**

  In §10.2 P0 list, mark MCP thread binding and eval skeleton as landed; keep live-model eval as deferred.

- [x] **Step 3: Final verification**

  Run: `npm run build && npm run smoke:quorum && node scripts/session-smoke.mjs && node scripts/delegate-smoke.mjs && npm run test:eval`
  Expected: all green.

- [x] **Step 4: Commit docs**

  `git add README.md docs/COMPARISON-QUORUM-T3CODE-ORCA.md docs/PLUGIN-ARCHITECTURE.md && git commit -m "docs: sync P0 gap closure"`

---

## Deferred plans (not in this plan)

- Event-sourcing kernel: needs a separate plan for schema, replay, projection, receipt, outbox, and migration.
- Product coverage: Bot connectors, persistent PTY daemon, mobile/Cloud Relay, cross-platform build, IDE interactions. Each needs its own plan.
