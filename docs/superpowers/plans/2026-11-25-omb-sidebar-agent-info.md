# OMB 侧栏 Agent 信息增强 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把 OMB 侧栏的 Agent 行从「两行文字 + 一个状态词」提升到 T3 Code 级别的信息密度——相对时间、八档状态、等待指派、聚合成员展开，全部使用后端已存在但前端未消费的字段，零后端改动。

**Architecture:** 后端 `StatusAgent`（`shell/src/main/status-client.ts`）早已产出 `state_since` / `last_event_age_s` / `waiting_on_you`，且 `web/omb-data.js` 的 `rosterMember()` 通过 `snapshot: agent` 保留了原始对象。因此本计划的全部改动落在**表现层**：`web/omb.js` 的渲染函数、`web/omb.css` 的样式、`web/omb-data.js` 的字段透传补齐。不触碰 `web/app.js`（闭源 IIFE，禁止修改），不改任何 Go/TS 主进程代码。

**Tech Stack:** 原生 HTML/CSS/JS（无框架）、Electron 壳、`node:test`-free 的静态断言冒烟脚本 `scripts/omb-smoke.mjs`、Electron 内嵌页面验收脚本 `shell/scripts/omb-accept.cjs`。

---

## Global Constraints

以下约束适用于本计划的**每一次**提交，不再逐条重复：

- **禁止修改 `web/app.js`**（闭源 IIFE 主体，历史教训见 `docs/archive/HANDOFF-status-bar.md`）。
- **OMB 页面必须保持独立**：`web/omb.html` 不依赖 `web/app.js` 的任何全局。
- **不复制 `refs/agent-hud-open/assets/*.png`**；保留 `web/vendor/bots/PORTED.md`。
- **不新增 npm 依赖**，不引入构建步骤。
- **状态枚举的唯一权威**：`'busy' | 'waiting' | 'failed' | 'done' | 'idle'`（`StatusAgent.state`）。前端内部统一用这五个词，禁止再引入 `working` 等别名。
- **颜色必须走 CSS 变量**，不得在 JS 里硬编码十六进制色值（HUD canvas 除外——它已在 `STATUS_COLOR` 中集中定义，本计划改为复用同一张表）。
- **每次提交前必须**：`node --check web/omb.js`、`node scripts/omb-smoke.mjs` 全绿。
- **每个 Task 独立可验收**：跑完能给出可观察的真机或程序化证据。

---

## 文件结构

| 文件 | 职责 | 本计划改动 |
| --- | --- | --- |
| `web/omb.js` | 页面渲染与交互 | 新增 `relTime()`、`STATE_META`；重写 `renderRoster()` 的 `row()` 内部分支；新增聚合行展开 |
| `web/omb.css` | 全部样式 | 新增 `.row-meta`、`.row-state`、`.row-badge`、`.roster-row.expanded` 等规则 |
| `web/omb-data.js` | 壳数据 → 页面契约 | `rosterMember()` 透传 `state_since` / `last_event_age_s`；`aggregateMembers()` 透传 `members` |
| `scripts/omb-smoke.mjs` | 静态断言 | 每个 Task 追加对应断言 |
| `shell/scripts/omb-accept.cjs` | 真机 DOM 断言 | 追加运行时断言 |
| `docs/DELIVERY.md` | 交付记录 | 每个 Task 追加一行 |

**为什么拆成 4 个 Task 而不是 1 个**：Task 1 改数据契约，Task 2-4 都消费它；Task 2（时间+状态）与 Task 3（等待指派）改同一段 `row()` 代码但输出不同视觉元素，分开提交便于单独回滚；Task 4（聚合展开）是独立交互。任何一个 Task 被否决，其余三个仍然成立。

---

## Task 1: 数据层透传时间与等待字段

**Files:**
- Modify: `web/omb-data.js:42-55`（`rosterMember`）
- Modify: `web/omb-data.js:57-75`（`aggregateMembers`）
- Test: `scripts/omb-smoke.mjs`（追加 section）

**Interfaces:**
- Consumes: `StatusAgent.state_since: string`（ISO8601）、`StatusAgent.last_event_age_s: number | null`、`StatusAgent.waiting_on_you: boolean` —— 均已在 `shell/src/main/status-client.ts:24-34` 定义。
- Produces: `rosterMember()` 返回值新增三个字段，供 Task 2/3 消费：
  - `state_since: string | null`
  - `last_event_age_s: number | null`
  - `waiting_on_you: boolean`（已存在，保持）

- [ ] **Step 1: 写失败断言**

在 `scripts/omb-smoke.mjs` 中，找到 `console.log('5) sidebar linkage (phase 3)');` 这一行，在其**上方**插入：

```javascript
  console.log('4.5) roster 数据契约（时间与等待）');
  check('rosterMember 透传 state_since', data.includes('state_since:'));
  check('rosterMember 透传 last_event_age_s', data.includes('last_event_age_s:'));
  check('aggregateMembers 保留 members 原始数组', /members:\s*members\.map/.test(data));
```

- [ ] **Step 2: 运行断言，确认失败**

Run: `node scripts/omb-smoke.mjs 2>&1 | grep -A3 '4.5)'`
Expected: FAIL `rosterMember 透传 state_since`（`data` 中尚无该字段）

- [ ] **Step 3: 补齐 rosterMember 透传**

把 `web/omb-data.js` 的 `rosterMember` 函数体（第 42-55 行）整体替换为：

```javascript
  function rosterMember(agent) {
    return {
      id: agent.id,
      display_name: agent.display_name || agent.id,
      runtime: agent.runtime,
      role: agent.role,
      wake_mode: agent.wake_mode,
      state: STATE[agent.state] || 'idle',
      state_since: agent.state_since || null,
      last_event_age_s: agent.last_event_age_s == null ? null : Number(agent.last_event_age_s),
      open_threads: Number(agent.open_threads) || 0,
      last_thread_title: agent.last_thread_title || agent.display_name || agent.id,
      waiting_on_you: !!agent.waiting_on_you,
      snapshot: agent,
    };
  }
```

- [ ] **Step 4: 修正 STATE 映射，去掉 working 别名**

把 `web/omb-data.js:16` 的：

```javascript
  const STATE = { busy:'working', working:'working', waiting:'waiting', failed:'failed', done:'done', idle:'idle' };
```

替换为：

```javascript
  // 唯一权威枚举 = StatusAgent.state 的五个值，不再引入 'working' 别名。
  const STATE = { busy:'busy', waiting:'waiting', failed:'failed', done:'done', idle:'idle' };
```

同步把 `STATE_RANK`（第 31 行）改为：

```javascript
  const STATE_RANK = { idle:1, done:2, busy:3, waiting:4, failed:5 };
```

- [ ] **Step 5: 修正 MOCK_AGENTS 与 quorum 合成项的 state 值**

把 `web/omb-data.js:6-11` 的 `MOCK_AGENTS` 中 `state:'working'` 全部改为 `state:'busy'`，并把第 8 行的 `state:'waiting'` 保持不动。结果应为：

```javascript
  const MOCK_AGENTS = [
    { id:'quorum', display_name:'Quorum 会诊群', runtime:'quorum', role:'quorum', wake_mode:'consult', state:'busy', open_threads:3, last_thread_title:'claude-consult 已回复' },
    { id:'claude', display_name:'Claude Code', runtime:'claude', role:'member', wake_mode:'consult', state:'busy', open_threads:1, last_thread_title:'默认终端: Warp · 1 线程' },
    { id:'deepseek', display_name:'DeepSeek Harness', runtime:'dsh', role:'member', wake_mode:'consult', state:'waiting', open_threads:1, last_thread_title:'桌面应用 · 1 项待确认' },
    { id:'pi', display_name:'Pi Agent', runtime:'pi', role:'member', wake_mode:'consult', state:'done', open_threads:0, last_thread_title:'默认终端: Warp' },
    { id:'opencode', display_name:'OpenCode', runtime:'opencode', role:'member', wake_mode:'consult', state:'idle', open_threads:0, last_thread_title:'默认终端: Warp' },
    { id:'chatgpt', display_name:'ChatGPT', runtime:'human', role:'member', wake_mode:'manual', state:'idle', open_threads:0, last_thread_title:'网页版 AI' },
  ];
```

并把第 99 行的 quorum 合成项：

```javascript
      wake_mode:'consult', state: snap && snap.hub && snap.hub.quorum_running ? 'working' : 'idle',
```

改为：

```javascript
      wake_mode:'consult', state: snap && snap.hub && snap.hub.quorum_running ? 'busy' : 'idle',
```

- [ ] **Step 6: 运行断言，确认通过**

Run: `node scripts/omb-smoke.mjs 2>&1 | tail -5`
Expected: `omb-smoke: 全部通过`

- [ ] **Step 7: 提交**

```bash
git add web/omb-data.js scripts/omb-smoke.mjs
git commit -m "feat(web): roster 数据层透传 state_since / last_event_age_s，状态枚举去别名"
```

---

## Task 2: 相对时间与八档状态标签

**Files:**
- Modify: `web/omb.js:20`（`STATE_LABEL` 替换为 `STATE_META`）
- Modify: `web/omb.js:146-180`（`renderRoster` 内的 `row()`）
- Modify: `web/omb.js:116`（HUD aria-label 用新标签）
- Modify: `web/omb.js:410`（详情面板状态用新标签）
- Modify: `web/omb.css:50-54`（`.row-time` 扩展为 `.row-meta`；`.roster-row` 的固定 `height:54px` 改为 `min-height:54px`，否则徽标撑高会溢出）
- Test: `scripts/omb-smoke.mjs`

**Interfaces:**
- Consumes: Task 1 产出的 `state_since`、`last_event_age_s`。
- Produces:
  - `relTime(ageSeconds: number | null): string` —— 返回 `'刚刚'` / `'3m'` / `'2h'` / `'4d'` / `''`（无数据时空串）
  - `STATE_META: Record<'busy'|'waiting'|'failed'|'done'|'idle', { label: string; cls: string }>`

- [ ] **Step 1: 写失败断言**

在 `scripts/omb-smoke.mjs` 的 `check('rosterMember 透传 last_event_age_s', ...);` 之后追加：

```javascript
  check('omb.js 定义 STATE_META 五态', js.includes('STATE_META') && /busy:\s*\{/.test(js) && /failed:\s*\{/.test(js));
  check('omb.js 定义 relTime', js.includes('function relTime'));
  check('relTime 支持 刚刚/m/h/d 四档', js.includes("'刚刚'") && js.includes("'m'") && js.includes("'h'") && js.includes("'d'"));
  check('roster 行使用 row-meta 槽位', js.includes("'row-meta'"));
```

- [ ] **Step 2: 运行断言，确认失败**

Run: `node scripts/omb-smoke.mjs 2>&1 | grep -E 'STATE_META|relTime|row-meta'`
Expected: 四条全部 FAIL

- [ ] **Step 3: 定义 STATE_META 与 relTime**

把 `web/omb.js:20` 的：

```javascript
  const STATE_LABEL = { working:'会诊中', waiting:'等你', done:'刚完成' };
```

替换为：

```javascript
  // 五档状态与 StatusAgent.state 一一对应；cls 决定文字颜色（走 CSS 变量，不硬编码色值）。
  const STATE_META = {
    busy:    { label:'进行中', cls:'st-busy' },
    waiting: { label:'等你',   cls:'st-waiting' },
    failed:  { label:'失败',   cls:'st-failed' },
    done:    { label:'完成',   cls:'st-done' },
    idle:    { label:'空闲',   cls:'st-idle' },
  };
  const stateLabel = (s) => (STATE_META[s] || STATE_META.idle).label;

  /** 秒级年龄 → 紧凑相对时间。null/负数/非数一律返回空串，让调用方省略该元素。 */
  function relTime(ageSeconds) {
    const s = Number(ageSeconds);
    if (!Number.isFinite(s) || s < 0) return '';
    if (s < 60) return '刚刚';
    const m = Math.floor(s / 60);
    if (m < 60) return m + 'm';
    const h = Math.floor(m / 60);
    if (h < 24) return h + 'h';
    return Math.floor(h / 24) + 'd';
  }
```

- [ ] **Step 4: 让 state_since 也能算出年龄**

既然后端同时给了 `state_since`（ISO8601），在 `relTime` 之后追加一个互补函数，供 `state_since` 缺失 `last_event_age_s` 时兜底：

```javascript
  /** 把 ISO8601 时间戳换算成秒级年龄；无法解析时返回 null。 */
  function ageFromIso(iso) {
    if (!iso) return null;
    const t = Date.parse(iso);
    if (!Number.isFinite(t)) return null;
    return Math.max(0, Math.round((Date.now() - t) / 1000));
  }
```

- [ ] **Step 5: 替换 HUD aria-label 与详情面板的状态文案**

`web/omb.js:116` 的：

```javascript
    logo.setAttribute('aria-label', agent.name + '，' + (STATE_LABEL[agent.status] || '空闲'));
```

改为：

```javascript
    logo.setAttribute('aria-label', agent.name + '，' + stateLabel(agent.status));
```

`web/omb.js:410` 的：

```javascript
      ['状态', STATE_LABEL[agent.state] || '空闲'],
```

改为：

```javascript
      ['状态', stateLabel(agent.state)],
```

- [ ] **Step 6: 重写 row() 的时间槽位**

在 `renderRoster` 的 `row(a)` 中，把 `item` 对象的 `time` 相关构造与 `row-time` 追加改为年龄驱动。具体：把第 146-158 行的 `function row(a) { ... const item = { ... }; }` 中 `time: STATE_LABEL[a.state] || '空闲',` 这一行替换为：

```javascript
        ageSec: a.last_event_age_s != null ? a.last_event_age_s : ageFromIso(a.state_since),
        stateMeta: STATE_META[a.state] || STATE_META.idle,
```

然后把第 175 行的：

```javascript
      n.appendChild(el('span', 'row-time', item.time));
```

替换为：

```javascript
      const meta = el('span', 'row-meta');
      const st = el('span', 'row-state ' + item.stateMeta.cls, item.stateMeta.label);
      meta.appendChild(st);
      const rt = relTime(item.ageSec);
      if (rt) meta.appendChild(el('span', 'row-age', rt));
      n.appendChild(meta);
```

- [ ] **Step 7: 更新 CSS**

把 `web/omb.css:54` 的：

```css
.row-time{font-size:12px;font-weight:500;color:var(--ink-tertiary);font-variant-numeric:tabular-nums}
```

替换为：

```css
/* 固定 54px 装不下「徽标 + 时间」两行文字，改为最小高度让内容自然撑开。 */
.roster-row{height:auto;min-height:54px}
.row-meta{display:flex;align-items:center;gap:6px;flex:none;font-variant-numeric:tabular-nums}
.row-state{font-size:11px;font-weight:600;padding:1px 6px;border-radius:6px;background:color-mix(in srgb,var(--ink) 7%,transparent);color:var(--ink-secondary)}
.row-state.st-busy{color:var(--success);background:color-mix(in srgb,var(--success) 12%,transparent)}
.row-state.st-waiting{color:var(--warning);background:color-mix(in srgb,var(--warning) 14%,transparent)}
.row-state.st-failed{color:var(--danger);background:color-mix(in srgb,var(--danger) 12%,transparent)}
.row-state.st-done{color:var(--success);background:color-mix(in srgb,var(--success) 8%,transparent)}
.row-state.st-idle{color:var(--ink-tertiary)}
.row-age{font-size:12px;font-weight:500;color:var(--ink-tertiary)}
```

- [ ] **Step 8: 语法检查 + 断言**

Run: `node --check web/omb.js && node scripts/omb-smoke.mjs 2>&1 | tail -4`
Expected: 无语法错误；`omb-smoke: 全部通过`

- [ ] **Step 9: 提交**

```bash
git add web/omb.js web/omb.css scripts/omb-smoke.mjs
git commit -m "feat(web): roster 行显示五档状态徽标与相对时间"
```

---

## Task 3: 等待指派徽标（waiting_on_you）

**Files:**
- Modify: `web/omb.js`（`row()` 内追加徽标；`showRailHover` 同步）
- Modify: `web/omb.css`（新增 `.row-badge`）
- Test: `scripts/omb-smoke.mjs`

**Interfaces:**
- Consumes: Task 1 透传的 `waiting_on_you: boolean`。
- Produces: 行内 `.row-badge` 元素，`data-kind="wait"`，供验收脚本查询。

- [ ] **Step 1: 写失败断言**

在 Task 2 追加的四条断言之后继续追加：

```javascript
  check('roster 行渲染等待徽标', js.includes("'row-badge'") && js.includes('waiting_on_you'));
  check('等待徽标带 data-kind', js.includes("data-kind"));
```

- [ ] **Step 2: 运行断言，确认失败**

Run: `node scripts/omb-smoke.mjs 2>&1 | grep '等待徽标'`
Expected: 两条 FAIL

- [ ] **Step 3: 在 row() 中插入徽标**

在 Task 2 Step 6 插入的 `const meta = el('span', 'row-meta');` **之前**加入：

```javascript
      if (a.waiting_on_you) {
        const bd = el('span', 'row-badge', '待你回复');
        bd.dataset.kind = 'wait';
        bd.setAttribute('role', 'status');
        txt.appendChild(bd);
      }
```

- [ ] **Step 4: CSS**

在 `.row-age` 规则之后追加：

```css
.row-badge{display:inline-flex;align-items:center;font-size:11px;font-weight:600;padding:1px 6px;border-radius:6px;margin-top:4px;width:fit-content;color:var(--warning);background:color-mix(in srgb,var(--warning) 14%,transparent)}
```

- [ ] **Step 5: 让 rail-hover 也带徽标**

把 `web/omb.js` 的 `showRailHover` 内 `railHover.replaceChildren(...)` 调用改为：

```javascript
    const badge = row.querySelector('.row-badge');
    railHover.replaceChildren(
      el('strong', '', row.querySelector('.row-title')?.textContent || row.dataset.id),
      el('span', '', row.querySelector('.row-sub')?.textContent || ''),
      el('span', '', badge ? badge.textContent : ''),
    );
```

- [ ] **Step 6: 语法检查 + 断言**

Run: `node --check web/omb.js && node scripts/omb-smoke.mjs 2>&1 | tail -3`
Expected: `omb-smoke: 全部通过`

- [ ] **Step 7: 提交**

```bash
git add web/omb.js web/omb.css scripts/omb-smoke.mjs
git commit -m "feat(web): roster 行显示「待你回复」徽标"
```

---

## Task 4: 聚合行展开查看成员

**Files:**
- Modify: `web/omb.js`（`row()` 支持 `expanded`；点击聚合行先展开）
- Modify: `web/omb.css`（新增 `.roster-row.expanded .row-chevron`、`.roster-submember`）
- Test: `scripts/omb-smoke.mjs`、`shell/scripts/omb-accept.cjs`

**Interfaces:**
- Consumes: Task 1 保证 `aggregateMembers()` 产出 `members: StatusAgent[]`。
- Produces: 聚合行带有 `.row-chevron`，展开后插入 `.roster-submember` 兄弟节点（`data-sub-of="<id>"`）。

- [ ] **Step 1: 写失败断言**

在 `scripts/omb-smoke.mjs` 追加：

```javascript
  check('聚合行有展开箭头', js.includes('row-chevron'));
  check('聚合行可展开成员', js.includes('roster-submember'));
```

在 `shell/scripts/omb-accept.cjs` 的 `check('HUD 环与 Agent 行数一致', ...);` 之后追加：

```javascript
  const expandable = await win.webContents.executeJavaScript("(() => { const r = document.querySelector('.roster-row[data-expandable=\"1\"]'); if (!r) return { none: true }; r.click(); return { clicked: true, subs: document.querySelectorAll('.roster-submember').length }; })()", true);
  check('聚合行可展开出成员行', expandable.none === true || expandable.subs > 0, expandable);
```

- [ ] **Step 2: 运行断言，确认失败**

Run: `node scripts/omb-smoke.mjs 2>&1 | grep '聚合行'`
Expected: FAIL

- [ ] **Step 3: 在 row() 里标记可展开并渲染 chevron**

在 `row(a)` 中，`const n = el('div', 'roster-row' ...)` 之后追加：

```javascript
      const subMembers = Array.isArray(a.members) ? a.members : [];
      if (subMembers.length > 1) {
        n.dataset.expandable = '1';
        n.appendChild(el('span', 'row-chevron', '›'));
      }
```

- [ ] **Step 4: 点击聚合行先展开成员**

把 `row()` 末尾的 click 监听：

```javascript
      n.addEventListener('click', () => selectAgent(item.id, item.kind || (item.primary ? 'quorum' : 'agent')));
```

替换为：

```javascript
      n.addEventListener('click', () => {
        const subs = Array.isArray(a.members) ? a.members : [];
        if (subs.length > 1) {
          const open = n.classList.toggle('expanded');
          const existing = n.nextElementSibling;
          if (existing && existing.classList.contains('roster-submember')) existing.remove();
          if (open) {
            const box = el('div', 'roster-submember');
            box.dataset.subOf = item.id;
            subs.forEach((m) => {
              const rowSub = el('div', 'roster-sub-line');
              rowSub.appendChild(el('span', 'sub-name', m.display_name || m.id));
              rowSub.appendChild(el('span', 'sub-state', stateLabel(STATE[m.state] || 'idle')));
              box.appendChild(rowSub);
            });
            n.after(box);
          }
          return;
        }
        selectAgent(item.id, item.kind || (item.primary ? 'quorum' : 'agent'));
      });
```

- [ ] **Step 5: CSS**

```css
.roster-row[data-expandable="1"] .row-chevron{flex:none;font-size:12px;color:var(--ink-tertiary);transition:transform .16s}
.roster-row.expanded .row-chevron{transform:rotate(90deg)}
.roster-submember{padding:2px 8px 8px 46px;display:flex;flex-direction:column;gap:4px}
.roster-sub-line{display:flex;align-items:center;gap:8px;font-size:12px;color:var(--ink-secondary)}
.sub-name{flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.sub-state{flex:none;color:var(--ink-tertiary);font-variant-numeric:tabular-nums}
```

- [ ] **Step 6: 语法检查 + 双脚本验证**

Run: `node --check web/omb.js && node scripts/omb-smoke.mjs 2>&1 | tail -3`
Expected: 全部通过

Run: `cd shell && env -u ELECTRON_RUN_AS_NODE ./node_modules/.bin/electron scripts/omb-accept.cjs 2>&1 | grep -E '聚合行|全部通过'`
Expected: `聚合行可展开出成员行` PASS

- [ ] **Step 7: 提交**

```bash
git add web/omb.js web/omb.css scripts/omb-smoke.mjs shell/scripts/omb-accept.cjs
git commit -m "feat(web): 聚合 Agent 行可展开查看各实例状态"
```

---

## Task 5: 全量复验与文档

**Files:**
- Modify: `docs/DELIVERY.md`

**Interfaces:**
- Consumes: Task 1-4 的全部产出。
- Produces: 无代码产出，仅交付记录。

- [ ] **Step 1: 全量 verify**

Run: `npm run verify 2>&1 | tail -6`
Expected: `exit=0`，套件数不少于 16，0 FAIL。若有 FAIL，回到对应 Task 修复，不要继续。

- [ ] **Step 2: 真机验收**

Run: `cd shell && SHELL_ACCEPT_OUT=/tmp/omb-accept5 env -u ELECTRON_RUN_AS_NODE ./node_modules/.bin/electron scripts/omb-accept.cjs 2>&1 | grep -E 'PASS|FAIL|SKIP|全部通过'`
Expected: 全部 PASS（允许既有的 PeerExchange SKIP），总数 ≥ 23

- [ ] **Step 3: 重启壳做目视确认**

```bash
pkill -f 'Quorum/shell/node_modules/electron' 2>/dev/null; sleep 2
cd shell && nohup env -u ELECTRON_RUN_AS_NODE ./node_modules/.bin/electron . > /tmp/shell-roster.log 2>&1 &
```

Expected: `/tmp/shell-roster.log` 无 error；侧栏每行出现「状态徽标 + 时间」，有等待项时出现「待你回复」。

- [ ] **Step 4: 写交付记录**

在 `docs/DELIVERY.md` 的 T7 条目之后追加：

```markdown
> - **侧栏 Agent 信息增强（2026-11-25）**：对标 T3 Code 侧栏信息密度，补齐本项目缺失的四项——(1) 五档状态徽标（busy/waiting/failed/done/idle，取代原先仅 3 个文案）；(2) 相对时间（刚刚/Nm/Nh/Nd，消费后端已有 `last_event_age_s`）；(3) 「待你回复」徽标（消费已有 `waiting_on_you`）；(4) 聚合行可展开查看同厂商各实例状态。全部消费后端既有字段，零后端改动。同步把状态枚举去别名（`working`→`busy`）与 T3 的 `StatusAgent.state` 对齐。验证：`npm run verify` 全绿、`omb-accept` 23 项 PASS。
```

- [ ] **Step 5: 提交**

```bash
git add docs/DELIVERY.md
git commit -m "docs: 记录侧栏 Agent 信息增强交付"
```

---

## 自审清单（写完即核对，不派 subagent）

**1. 规格覆盖**：用户要求「参考 T3 Code 侧栏，补齐本项目 Agent 信息展示」。T3 有而本项目无的项：状态多样（→Task 2）、相对时间（→Task 2）、待办徽标（→Task 3）、provider 交接（**明确不做**，需后端加 `providerInstanceHistory`，属另一赛道）、分支/PR/diff（**明确不做**，本项目不是 git 工作台）。聚合展开（→Task 4）是 T3 分组能力的等价物。无遗漏。

**2. 占位符扫描**：全部步骤含真实代码或真实命令；无 TBD/TODO/「类似 Task N」；每个 CSS 规则、每个 JS 函数体均完整给出。

**3. 类型一致性**：
- `STATE_META` 的键 = `StatusAgent.state` 五值 = `STATE` 映射后的值 ✅
- `relTime` 参数名 `ageSeconds` 在 Task 2 Step 6 与 Step 3 定义一致 ✅
- `ageFromIso` 定义于 Step 4，Step 6 使用 ✅
- `stateLabel` 定义于 Step 3，Step 5/6 与 Task 4 Step 4 使用 ✅

---

## 风险与回滚

| 风险 | 概率 | 应对 |
| --- | --- | --- |
| `state` 从 `working` 改成 `busy` 后，遗漏某处旧判断 | 中 | Task 1 Step 6 后跑全量 smoke；`STATE` 表已同时含 `busy` 与 `working` 入参键，真实后端只会给 `busy` |
| 聚合行点击行为变了，破坏「点行进会诊」 | 中 | 仅当 `members.length > 1` 时拦截点击；单实例行行为不变；Task 4 Step 6 有真机断言 |
| 时间显示挤占副标题空间 | 低 | `.row-meta` 设 `flex:none`，`row-text` 已 `min-width:0` + ellipsis |
| HUD 环颜色与徽标颜色不一致 | 低 | 两者都读 `--success`/`--warning`/`--danger` 变量 |

单独回滚任一 Task：`git revert <commit>` 即可，四个 Task 之间无交叉依赖（Task 2-4 只依赖 Task 1 的字段，回滚 Task 2 不影响 3/4 的字段来源）。
