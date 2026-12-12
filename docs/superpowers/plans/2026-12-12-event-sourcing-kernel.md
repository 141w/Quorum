# Event Sourcing Kernel Implementation Plan

> **For agentic workers:** use subagent-driven development or executing-plans task-by-task. Steps use checkbox syntax.

**Goal:** Replace direct table mutations for delegation and Quorum decisions with an append-only event log, projections, command receipts, and an effect outbox, so decisions are replayable and auditable.

**Architecture:** Keep the current SQLite store and Orchestrator API. Add an event-sourced decision layer beside it: commands validate once, events append atomically with projection updates and outbox rows, and a small worker drains outbox effects into the existing Waker/Router. Do not rewrite the whole app.

**Tech Stack:** TypeScript, node:sqlite, existing EventSink/Store boundaries, npm assert scripts.

## Global Constraints

- No new dependencies.
- Existing MCP tool surface and REST routes stay source-compatible.
- Every command produces a receipt; duplicate `clientRequestId` returns the original receipt.
- Events are append-only; projections are disposable and rebuildable from events.
- Outbox effects are at-least-once and idempotent by event id.
- Migration preserves existing threads/delegations; no destructive table rewrite.

---

### Task 1: Define command/event/receipt schema

**Files:**
- Create: `src/event-kernel.ts`
- Modify: `src/types.ts`
- Test: `scripts/event-kernel-test.mjs`

**Interfaces:**
- Consumes: existing `DelegateInput`, `Delegation`, `HubEvent`.
- Produces: `DecisionCommand`, `DecisionEvent`, `CommandReceipt`, `appendDecision()`.

- [ ] Define a discriminated union for `delegate.created`, `delegate.assigned`, `delegate.completed`, `delegate.failed`, `quorum.action`, `thread.message`.
- [ ] Define receipt shape `{ commandId, status, resultRef, createdAt }` persisted in a new `command_receipts` table.
- [ ] Assert test: two identical command ids produce one event sequence and the same receipt.

### Task 2: Transactional EventSink

**Files:**
- Modify: `src/store.ts`
- Create: `src/event-sink.ts`
- Test: `scripts/event-sink-test.mjs`

- [ ] Add tables `decision_events(seq, kind, aggregate_id, payload, created_at)`, `decision_projections(name, cursor)`, `effect_outbox(id, event_seq, kind, payload, attempts, created_at)`.
- [ ] Implement `commitDecision(command, events, effects)` in one SQLite transaction: events, projection upserts, receipt, outbox.
- [ ] Test that a failing projection update rolls back events and receipt together.

### Task 3: Rebuild projections

**Files:**
- Create: `src/projection.ts`
- Test: `scripts/projection-test.mjs`

- [ ] Implement `rebuildProjections(fromSeq = 0)` replaying `decision_events` into `delegations`, `threads`, `messages`.
- [ ] Add CLI `agent-hub events rebuild [--dry-run]`.
- [ ] Test: delete projection rows, rebuild, delegation status and task graph are restored.

### Task 4: Effect worker

**Files:**
- Create: `src/effect-worker.ts`
- Modify: `src/orchestration.ts`, `src/service.ts`, `package.json`
- Test: `scripts/effect-worker-test.mjs`

- [ ] Drain `effect_outbox` in small batches; dispatch `wake.run` and `quorum.action` through existing services.
- [ ] Track attempts, dead-letter after a fixed retry count, never delete outbox rows.
- [ ] Start the worker from `serve`; add `npm run test:event-kernel` to `smoke`.

### Task 5: Documentation and migration

**Files:**
- Modify: `README.md`, `docs/COMPARISON-QUORUM-T3CODE-ORCA.md`, `docs/DELIVERY.md`

- [ ] Document replay/rebuild commands and backup requirements.
- [ ] Mark event sourcing as landed only after replay and effect-worker tests pass.
- [ ] Verify: `npm run build && npm run smoke && npm run test:event-kernel`.
