# 应用内提示弹窗设计规范

> 现状盘点 + 与 OMB 参考实现对比 + 统一方案。落点是「什么情况用什么提示」，
> 不是「把所有提示都换成弹窗」。
>
> **2026-12-08 已全部实施完毕**，提交 `8e553f5`（P0）、`4a073f2`（P1/P2）。
> §1 保留为改造前的历史记录，§6/§9 标注了每项的实际落点。

## 1. 改造前的现状：三套并存，语义不清

> 本节是历史记录，说明为什么要改。改造后的实现见 §6。

| 场景 | 当前实现 | 位置 | 问题 |
|---|---|---|---|
| Agent 完成/失败 | `useToast()` | `App.jsx:134` | 唯一用对的地方 |
| 设置页保存/删除/检测 | `setStatus()` → `.settings-head-note` | `SettingsView.jsx`（25 处） | 灰色 12px 小字，成功失败同色 |
| 聊天区错误 | `.settings-status` | `ChatView.jsx:239` | 复用设置页样式，语义错位 |
| 原生面板错误 | `.agent-native` 内文本 | `NativeView` | 无统一样式 |

具体问题：

1. **成功与失败视觉相同**：`setStatus('已保存…')` 和 `setStatus('保存失败：…')` 都是 `--ink-tertiary` 灰色，用户扫一眼分不出结果。
2. **错误不持久**：设置页的失败提示会被下一次操作覆盖，也不进日志。
3. **聊天区错误借用了设置页类名**：`.settings-status` 本意是设置页脚注。
4. **无 ARIA 语义**：`settings-head-note` 不是 `role="status"`，读屏软件不会播报。
5. **取消/取消失败只打 console**：`ChatView.jsx:221` 的 `catch` 只 `console.error`，用户看不到。

## 2. OMB 参考实现的做法

OMB（`web/omb.js`）没有统一 toast，而是**按位置就地反馈**：

| 场景 | OMB 做法 | 代码 |
|---|---|---|
| 终端切换 | 行内 status 文本 | `omb.js:1149` `status.textContent = '已切换默认终端：…'` |
| 添加 Agent | 按钮文案变化 | `omb.js:545` `btn.textContent = '已添加 · MCP 已装'` |
| 模型检测 | 输入框下方 status | `omb.js:1402` `statusEl.textContent = '正在检测上游模型…'` |
| 发送失败 | 气泡内标注 | `omb.js:1174` `optimistic.textContent = text + '（发送失败）'` |
| 需要人决策 | 审批卡（内联） | `.approval-card` |
| 查看线程往来 | 抽屉（右侧滑出） | `.peer-drawer` + `.drawer-scrim` |

OMB 的设计原则很明确：

- **反馈贴着触发它的控件**（按钮、输入框、气泡）
- **不用浮层打断**（除了需要人决策的审批卡）
- **失败就地可见**（气泡变「（发送失败）」而不是弹窗）

这套做法在**单线程、操作简单**的场景是合理的。

## 3. 差异与取舍

| 维度 | OMB | 改造前 | 已落地 |
|---|---|---|---|
| 反馈位置 | 就地 | 混用 | 就地为主，toast 为辅 |
| 成功提示 | 控件文案变化 | 灰色小字 | 就地 + 短暂 toast |
| 失败提示 | 就地变红/加后缀 | 灰色小字 | **红色 + 持久 + 可关闭** |
| 需要决策 | 内联审批卡 | 内联 Approval | 保持 |
| 全局事件 | 无（无多 Agent） | Toast | 保留 toast |

**关键判断**：OMB 是单 Agent 单线程，不需要跨视图通知；Quorum 是**多 Agent 异步**，Agent 在后台跑完时用户可能正在看别的视图，所以**必须有跨视图通知**（toast），这是 OMB 没有的场景。

## 4. 方案：三档提示，按「是否需要用户决策」划分

### 档位 1：Toast（跨视图、短暂、不打断）

**用于**：用户不在当前视图时发生的事，且不需要决策。

- Agent 后台完成 / 失败
- 群聊新消息（已有 unread banner，toast 可选）
- 复制成功等轻量确认

**规范**：

```text
位置：bottomEnd（右下），maxVisible 3
成功：type=info，autoHide 5000ms
失败：type=error，不自动消失（Astryx 默认行为）
去重：uniqueID 必填（防连点刷屏）
文案：≤ 20 字，句式「<对象> <结果>」，如「Claude Code 已完成」
```

### 档位 2：Inline Status（就地、贴着控件）

**用于**：用户刚操作的控件旁边的结果。

- 设置页保存/删除/检测模型
- 表单校验（「请输入 API Key」）
- 终端切换

**规范**：

```text
位置：紧邻控件下方，不跨区域
成功：--success 色，3 秒后淡出
失败：--danger 色，持久直到下次操作或手动关闭
进行中：显示 spinner + 「保存中…」
ARIA：role="status" aria-live="polite"（失败用 assertive）
```

### 档位 3：Banner / 内联卡片（持久、需注意）

**用于**：阻塞性问题或需要用户确认。

- 聊天区连接错误（`ChatView.jsx:239`）
- 模型未配置导致无法发消息
- 权限缺失（辅助功能未授权）
- 审批卡（已有 Approval 组件）

**规范**：

```text
位置：内容区顶部，跨整行
颜色：danger 底 + 深色文字，或 warning 底
必带：关闭按钮 + 可选行动按钮（「去设置」）
ARIA：role="alert"
```

## 5. 决策树

```text
用户操作产生了结果
  ├─ 结果出现在用户当前视野内？
  │    ├─ 是 → 档位 2（就地 status）
  │    └─ 否 → 档位 1（toast）
  └─ 结果阻塞了后续操作？
       └─ 是 → 档位 3（banner / 内联卡）
```

## 6. 改造清单（全部已完成）

| 位置 | 改造前 | 已改为 | 提交 |
|---|---|---|---|
| `App.jsx:134` Agent 完成/失败 | Toast ✓ | 保留，已带 `uniqueID` 去重 | 原有 |
| `SettingsView` 25 处 `setStatus` | 灰色小字，成功失败同色 | `statusTone()` 自动推断语气 → `.inline-status[data-tone]` + `role`/`aria-live` | `8e553f5` |
| `ChatView` error | `.settings-status` 灰字 | `.app-banner[data-tone="danger"]` + `role="alert"` + 「重连」按钮 | `8e553f5` |
| `ChatView` 取消失败 | 仅 `console.error` | `window.__quorumToast({type:'error'})` | `4a073f2` |
| `NativeView` 错误 | `route.error` 裸文本 | `.app-banner` + `role="alert"` + 「返回会诊」按钮 | `4a073f2` |

### 6.1 实现要点

**设置页语气推断**（`SettingsView.jsx`）：

```js
function statusTone(text) {
  const value = String(text || '');
  if (!value) return 'idle';
  if (/失败|错误|无法|不能|请先|请输入|请选择/.test(value)) return 'error';
  if (/中…|中\.\.\.|正在/.test(value)) return 'busy';
  return 'ok';
}
```

用包装函数而不是逐个改 25 处调用点——以后新增的 `setStatus` 自动获得正确语气。

渲染时按语气切换 ARIA：

```jsx
<p className="inline-status" data-tone={statusTone(status)}
   role={tone === 'error' ? 'alert' : 'status'}
   aria-live={tone === 'error' ? 'assertive' : 'polite'}>
```

**Toast 桥接**（`App.jsx`）：非 React 组件无法调 `useToast()`，通过 `window.__quorumToast` 暴露：

```js
const showToast = useToast();
window.__quorumToast = showToast;
```

**样式落点**：`web/app/styles.css`（不是 `web/omb.css`——React 版只加载前者，冒烟测试会抓错）。

### 6.2 实测结果

| 场景 | tone | 颜色 | ARIA |
|---|---|---|---|
| 保存限制成功 | `ok` | `rgb(0,122,68)` 绿 | `role=status` / `polite` |
| 未选模型就保存 | `error` | `rgb(205,40,52)` 红 | `role=alert` / `assertive` |
| 聊天区错误 | `danger` | 红色文字 + 12% 红底 | `role=alert` |
| 原生视图错误 | `danger` | 同上 | `role=alert` |

## 7. 样式约定

统一用现有 token，不引入新色：

```css
/* 档位 2 */
.inline-status { font-size: 12px; }
.inline-status[data-tone="ok"] { color: var(--success); }
.inline-status[data-tone="error"] { color: var(--danger); }
.inline-status[data-tone="busy"] { color: var(--ink-secondary); }

/* 档位 3 */
.app-banner { display:flex; gap:8px; align-items:center; padding:8px 16px; font-size:13px; }
.app-banner[data-tone="danger"] { background: color-mix(in srgb, var(--danger) 12%, transparent); color: var(--danger); }
.app-banner[data-tone="warning"] { background: color-mix(in srgb, var(--warning) 12%, transparent); }
```

## 8. 不做的事

- **不把表单校验改成 toast**：Astryx 明确说「Don't show form validation errors as toasts」，用户会错过是哪个字段。
- **不把阻塞性错误做成 toast**：会 5 秒消失，用户没看到就卡住了。
- **不追求全站统一成一个组件**：三档语义不同，强行统一会让「就地反馈」变成「满屏弹窗」，反而更差。

## 9. 实施记录

原计划的四项已全部完成：

| 优先级 | 项 | 状态 | 提交 |
|---|---|---|---|
| P0 | `ChatView` 错误改用 banner | 完成 | `8e553f5` |
| P0 | 设置页 `setStatus` 分色 + ARIA | 完成 | `8e553f5` |
| P1 | 取消失败改 toast | 完成 | `4a073f2` |
| P2 | `NativeView` 错误统一 | 完成 | `4a073f2` |

验证：`omb-react-smoke` 80 passed / 0 failed（新增 4 条断言），`npm run verify` 全绿。

### 后续可选项（未做）

- **档位 2 的「3 秒淡出」**：当前成功提示会一直留到下次操作，没有自动淡出。需要的话加 `useEffect` + `setTimeout`。
- **档位 3 的「关闭按钮」**：当前 banner 只有行动按钮（重连/返回），没有纯关闭。阻塞性问题关掉反而危险，所以暂不做。
- **群聊新消息 toast**：已有 unread banner + 侧栏角标，再加 toast 会重复打扰。

