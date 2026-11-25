# OMB 设置页信息密度增强 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 参照 T3 Code 设置页的「行级描述 + 不可用原因可见」，在 OMB 设置页补齐关键设置的说明文字与状态提示，但不引入路由分页或设置搜索（本项目仅 3 分组、7 项设置，属于 YAGNI）。

**Architecture:** 纯前端静态改动。`web/omb.html` 增加说明文字的语义结构（`<p class="settings-hint" id="...">` + `aria-describedby`）、未安装终端的可见说明；`web/omb.css` 增加对应样式；`scripts/omb-smoke.mjs` 增加静态断言。设置读写逻辑（`web/omb.js` 的 `refreshSettings`/`setDefaultTerminal`）不改。

**Tech Stack:** 原生 HTML/CSS、无依赖；`node scripts/omb-smoke.mjs`、`npm run verify`、`shell/scripts/omb-accept.cjs` 验证。

## Global Constraints

- **不要修改 `web/app.js`**：闭源 IIFE 主体，历史教训见 `docs/archive/HANDOFF-status-bar.md`。
- **不要暴露工作台入口**：`index.html` 的「工作台」入口已从 OMB 移除，本改动不恢复。
- **不要改设置逻辑**：只加说明文字与状态展示，不改 `refreshSettings`、`setDefaultTerminal`、模型/皮肤读写。
- **描述文字用中文**，与现有界面文案一致；不引入 i18n。
- **颜色走 CSS 变量**，不硬编码色值；保持 Midnight/Daylight 双皮肤可用。
- **可访问性**：帮助文字用 `aria-describedby` 与控件关联；不可用状态不只靠颜色（opacity），要有文字说明。

---

## Task 1: 行级说明文字与语义关联

**Files:**
- Modify: `web/omb.html:75-107`
- Modify: `web/omb.css:214-231`（在 `.settings-note` 附近追加规则）
- Test: `scripts/omb-smoke.mjs`（在 `check('roster 行使用 row-meta 槽位')` 之前插入 section）

**Interfaces:**
- Consumes: 现有 `.settings-row` / `.settings-note` / `.terminal-opt` / `.switch-row` 类名（见 `web/omb.html:75-107`、`web/omb.css:214-231`）。
- Produces: 新增类名 `.settings-hint`、`.settings-field`，以及 id `terminalHint` / `quorumEnabledHint` / `quorumModelHint` / `skinHint`，供 Task 2 的断言与后续维护引用。

- [ ] **Step 1: 写失败断言**

在 `scripts/omb-smoke.mjs` 的 `check('roster 行使用 row-meta 槽位', ...)` 之前插入：

```javascript
  console.log('4.6) 设置页说明文字（T3 借鉴）');
  check('默认终端有说明文字', html.includes('id="terminalHint"') && html.includes('aria-describedby="terminalHint"'));
  check('群主开关有说明文字', html.includes('id="quorumEnabledHint"') && html.includes('aria-describedby="quorumEnabledHint"'));
  check('模型有说明文字', html.includes('id="quorumModelHint"') && html.includes('aria-describedby="quorumModelHint"'));
  check('皮肤有说明文字', html.includes('id="skinHint"') && html.includes('aria-describedby="skinHint"'));
  check('设置样式有 settings-hint', css.includes('.settings-hint'));
```

- [ ] **Step 2: 运行断言确认失败**

Run: `node scripts/omb-smoke.mjs 2>&1 | grep -A6 '4.6)'`
Expected: 5 条 FAIL（`terminalHint` 等 id 尚不存在）

- [ ] **Step 3: 给终端字段加说明与语义关联**

把 `web/omb.html:76-80` 替换为：

```html
          <h2>终端与 Agents</h2>
          <p class="settings-note">CLI 类 Agent 会唤起下面选中的默认终端，并把它贴合到右侧舞台。</p>
          <fieldset class="terminal-list" id="terminalList" aria-describedby="terminalHint">
            <legend class="visually-hidden">默认终端</legend>
          </fieldset>
          <p class="settings-hint" id="terminalHint">只列出本机已安装的终端；未安装的项目不可选，装好后点「重新扫描」即可出现。</p>
```

- [ ] **Step 4: 给群主开关与模型加说明与语义关联**

把 `web/omb.html:88-97` 替换为：

```html
        <section class="settings-section">
          <h2>群主 Quorum 与模型</h2>
          <div class="settings-row">
            <label class="switch-row" for="quorumEnabled" aria-describedby="quorumEnabledHint"><input type="checkbox" id="quorumEnabled"><span>启用 Quorum 群主</span></label>
          </div>
          <p class="settings-hint" id="quorumEnabledHint">关闭后群主不再分诊或派发任务；已经进行的线程不会被删除。</p>
          <div class="settings-row">
            <label for="quorumModel" aria-describedby="quorumModelHint">模型</label>
            <select id="quorumModel"></select>
          </div>
          <p class="settings-hint" id="quorumModelHint">当前群主模型；留空表示使用后端默认配置。修改后对新线程生效。</p>
        </section>
```

- [ ] **Step 5: 给皮肤加说明与语义关联**

把 `web/omb.html:98-107` 替换为：

```html
        <section class="settings-section">
          <h2>外观</h2>
          <div class="settings-row">
            <label for="skinChoice" aria-describedby="skinHint">皮肤</label>
            <select id="skinChoice">
              <option value="midnight">Midnight（深色）</option>
              <option value="daylight">Daylight（浅色）</option>
            </select>
          </div>
          <p class="settings-hint" id="skinHint">深色适合夜间，浅色适合强光环境；切换立即生效并保留到下次启动。</p>
        </section>
```

- [ ] **Step 6: 加说明文字样式**

在 `web/omb.css` 的 `.settings-note` 规则之后插入：

```css
.settings-hint{font-size:11px;line-height:1.55;color:var(--ink-tertiary);margin:-4px 0 14px;padding-inline-start:2px}
```

说明：`margin:-4px 0 14px` 让说明紧贴上方控件，符合格式塔接近性原则；`font-size:11px` 比正文小但不用 `transform:scale`，避免缩放导致的模糊与焦点框错位。

- [ ] **Step 7: 运行断言确认通过**

Run: `node scripts/omb-smoke.mjs 2>&1 | grep -A6 '4.6)'`
Expected: 5 条 PASS

- [ ] **Step 8: 提交**

```bash
git add web/omb.html web/omb.css scripts/omb-smoke.mjs
git commit -m "feat(web): 设置页补齐行级说明文字与可访问性关联"
```

---

## Task 2: 不可用状态可见化

**Files:**
- Modify: `web/omb.css:218-228`（`.terminal-opt.is-off` 与 `.probe-list` 规则）
- Modify: `web/omb.js:687-700`（`refreshSettings` 中生成终端选项的代码）
- Modify: `scripts/omb-smoke.mjs`（在 Task 1 的 section 之后追加 2 条断言）

**Interfaces:**
- Consumes: Task 1 的 `.settings-hint`；`web/omb.js:687-700` 的 `terminals` 数组元素形如 `{ id, name, installed }`（来自 `shell.listTerminals()`）。
- Produces: 终端选项新增 `.t-reason` 子元素与 `aria-disabled="true"`，供用户与断言识别不可用原因。

- [ ] **Step 1: 写失败断言**

在 Task 1 插入的 section 末尾（`check('设置样式有 settings-hint', ...)` 之后）追加：

```javascript
  check('未安装终端有可见原因', js.includes("'t-reason'") && js.includes('未安装'));
  check('未安装终端用 aria-disabled 标注', js.includes('aria-disabled'));
```

- [ ] **Step 2: 运行断言确认失败**

Run: `node scripts/omb-smoke.mjs 2>&1 | grep -A8 '4.6)'`
Expected: 2 条 FAIL（`t-reason` 尚不存在）

- [ ] **Step 3: 让未安装终端显示文字原因与无障碍状态**

把 `web/omb.js:687-700` 中生成终端标签的代码替换为：

```javascript
        (terminals || []).forEach((t) => {
          const label = el('label', 'terminal-opt' + (t.installed ? '' : ' is-off'));
          const radio = el('input');
          radio.type = 'radio';
          radio.name = 'defaultTerminal';
          radio.value = t.id;
          radio.checked = t.id === current;
          radio.disabled = !t.installed;
          radio.addEventListener('change', () => { void setDefaultTerminal(t.id); });
          label.appendChild(radio);
          label.appendChild(el('span', 't-name', t.name));
          if (!t.installed) {
            // 只靠 opacity 表达不可用会让色觉/低视力用户无法判断原因；
            // 同时禁用原生 radio 会把它移出 Tab 顺序，故在 label 上补 aria-disabled。
            label.setAttribute('aria-disabled', 'true');
            label.appendChild(el('span', 't-reason', '未安装'));
          } else {
            label.appendChild(el('span', 't-state', ''));
          }
          list.appendChild(label);
        });
```

- [ ] **Step 4: 调整不可用项样式**

把 `web/omb.css:223` 的 `.terminal-opt.is-off{opacity:.55}` 替换为：

```css
.terminal-opt.is-off{cursor:not-allowed;background:var(--inset)}
.terminal-opt .t-reason{margin-inline-start:auto;font-size:11px;color:var(--ink-secondary);background:var(--raised);padding:2px 8px;border-radius:9999px}
```

说明：不再用 `opacity` 降低对比度（低对比度会让文字更难读），改用背景区分 + 明确的「未安装」徽标。

- [ ] **Step 5: 运行断言确认通过**

Run: `node scripts/omb-smoke.mjs 2>&1 | grep -A8 '4.6)'`
Expected: 7 条 PASS（Task 1 的 5 条 + 本 Task 的 2 条）

- [ ] **Step 6: 全量验证**

Run: `cd '/Users/wweiqi/Desktop/update plan/Quorum' && npm run verify 2>&1 | tail -5`
Expected: exit=0，0 FAIL

Run: `cd shell && SHELL_ACCEPT_OUT=/tmp/omb-acc-settings env -u ELECTRON_RUN_AS_NODE ./node_modules/.bin/electron scripts/omb-accept.cjs 2>&1 | grep -E 'PASS|FAIL|全部通过'`
Expected: 全部 PASS（允许既有 SKIP），总数 ≥ 24

- [ ] **Step 7: 提交**

```bash
git add web/omb.js web/omb.css scripts/omb-smoke.mjs
git commit -m "feat(web): 未安装终端显示原因并标注无障碍状态"
```

---

## 自审清单

**1. 规格覆盖**：用户要求「看一下 T3 Code 设置页，模仿、借鉴」。本计划采纳 T3 的两项可迁移做法——行级说明（对应 `SettingsRow.description`）、不可用原因可见（对应 `SettingsUnavailableGroup`）。明确排除路由分页与设置搜索：本项目仅 3 分组 7 项设置，T3 的 20+ 子页与搜索注册表属于过度工程。

**2. 占位符扫描**：无 TBD/TODO；每个代码步骤给出完整替换块；命令含精确路径与预期输出。

**3. 类型一致性**：`terminals` 元素字段沿用现有 `id`/`name`/`installed`（`web/omb.js:687-700`），未引入新字段；新增 DOM id 与类名在 Task 1 定义、Task 2 复用，拼写一致。

**4. 风险点**：`aria-describedby` 指向的 id 必须与新增 `<p>` 的 id 完全一致——断言逐条钉住了 4 组配对，防止漏写。
