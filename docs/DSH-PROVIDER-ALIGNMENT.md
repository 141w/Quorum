# DSH 提供商体系对齐方案

> 目标：让 Quorum 的模型提供商配置对齐 DSH 的表达能力。
> 现状差距已逐项核实，方案按「改动量 / 收益」排序。

## 1. DSH 实际的数据模型

从 `~/.dsh/settings.yaml` 读到的真实结构：

```yaml
providers:
  magpie:
    displayName: Magpie
    apiKeyEnv: MAGPIE_GATEWAY_KEY      # 密钥来自环境变量，不是明文
    api: openai-completions            # 协议
    baseURL: http://127.0.0.1:3425/v1
    models:
      - id: group/free
        name: free · routing group     # 人读名字
        contextWindow: 1000000
        maxTokens: 64000
        input: [text, image]           # 模态
        reasoningEfforts:              # 推理档位
          high: high
      - id: step/step-5
        name: Step 5 · Step
        reasoningEfforts:
          low: low
          medium: medium
          high: high
          xhigh: xhigh
          max: max
```

关键设计：

1. **provider 是一个容器**，含多个 model
2. **每个 model 有丰富元数据**：`name`、`contextWindow`、`maxTokens`、`input` 模态、`reasoningEfforts`
3. **密钥可用 `apiKeyEnv` 引用环境变量**，不必明文落盘
4. **同一个 provider 可以有多个协议变体**（`magpie` 与 `magpie-anthropic` 共用一把 Key，只是 `api` 不同）

## 2. Quorum 现状

数据层（`src/quorum.ts:1081`）：

```ts
{
  id, displayName, baseUrl, api,
  models: string[],        // 只有 id，没有元数据
  apiKeyMask, configured, active,
}
```

差距：

| 维度 | DSH | Quorum 现状 |
|---|---|---|
| 模型元数据 | name/contextWindow/maxTokens/input/reasoningEfforts | 只有 `id` 字符串 |
| 密钥来源 | `apiKeyEnv` 或明文 | 只有明文 |
| 协议变体 | 同 Key 多协议 | 每个 provider 一套 |
| UI 分类 | 有（第三方/自定义） | 硬编码「自定义」标签 |

UI（`SettingsView.jsx:464`）：

```jsx
<span className="settings-badge">自定义</span>   // 所有 provider 都这一个标签
```

## 3. 方案：分三步，每步独立可用

### 第一步：模型元数据（收益最高，改动可控）

**改动点**

1. `PiModelsFile` 的 model 从 `string` 扩成对象：

```ts
interface PiModel {
  id: string;
  name?: string;
  contextWindow?: number;
  maxTokens?: number;
  input?: ('text' | 'image')[];
  reasoningEfforts?: Record<string, string>;
}
```

2. `listQuorumProviders` 返回完整对象而非 `string[]`
3. `writeQuorumModelSetup` 接受并持久化这些字段（现有代码已接受 `contextWindow`/`maxTokens`，只是没存进 model 对象）
4. UI 模型下拉显示 `name`，并在下方展示 contextWindow / 模态

**验收**：添加一个带 `contextWindow: 200000`、`input: [text, image]` 的模型，保存后重新读取，元数据完整。

### 第二步：密钥可用环境变量（安全性）

**改动点**

1. `PiProvider` 增加 `apiKeyEnv?: string`
2. `writeQuorumModelSetup`：若传入 `apiKeyEnv`，写环境变量名而非明文
3. UI 密钥输入框增加切换：「直接填写」/「引用环境变量」
4. `configured` 判定：`apiKey || apiKeyEnv` 都算已配置

**验收**：填 `MAGPIE_GATEWAY_KEY`，`models.json` 里不出现明文密钥。

### 第三步：UI 分类标签（视觉，最轻）

**改动点**

1. `QuorumProviderSummary` 增加 `kind: 'builtin' | 'third-party' | 'custom'`
2. 判定规则：
   - `builtin`：provider id 在已知列表（如 `magpie`、`deepseek`）
   - `third-party`：有 `baseUrl` 且 `apiKeyEnv`（走网关）
   - `custom`：其余
3. UI 按 `kind` 渲染不同标签

**验收**：三个不同类型的 provider 显示三种标签。

## 4. 不做的事

- **不照搬 DSH 的 `reasoningEfforts` 映射**：pi 不消费这个字段，存了也是死数据。只存 `id/name/contextWindow/maxTokens/input` 这些 pi 真会用的。
- **不做「账号登录态」**：DSH 的订阅型 provider（chatgpt-sub 等）依赖它的登录体系，Quorum 没有，强行做会是空壳。
- **不改 `pi/models.json` 的顶层结构**：只扩展 model 对象，保持向后兼容（旧格式 `models: ["id"]` 读时归一化）。

## 5. 建议顺序

先做**第一步**（元数据），因为它直接影响「模型选得对不对」；第二步（密钥）和第三步（标签）可以后续。

如果一次做完三步，工作量约 2-3 小时，主要时间在 UI 表单扩展和测试。
