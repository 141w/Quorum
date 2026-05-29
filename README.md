# Quorum

> 输入一个需求，一组具有不同角色的 AI Agent 自动协作、互相质疑、投票决策，**讨论达成共识后自动进入执行阶段，实际编写代码、运行测试、交付文件**——全过程实时可视化、可介入、可追溯。
>
> Enter a requirement, and a team of AI agents with different roles automatically collaborate, challenge each other, vote on decisions, and **after reaching consensus, enter the execution phase—writing code, running tests, and delivering files**. The entire process is real-time visual, interruptible, and traceable.

[English](#quick-start) · [中文](#快速开始)

---

## 核心价值 / Core Value

| 原则 / Principle | 说明 / Description |
|---|---|
| **不是黑盒 / Not a black box** | 每一个决策步骤都透明可追溯 / Every decision step is transparent and traceable |
| **不是单打独斗 / Not solo** | 多 Agent 互相 review，模拟真实团队 / Multi-agent review, simulating a real team |
| **不是纯自动 / Not fully automatic** | 用户可随时介入、仲裁、强制推进 / Users can intervene, arbitrate, force advance at any time |
| **不是空谈 / Not just talk** | 讨论后自动执行代码、测试、交付文件 / Auto-execute code, tests, deliver files after discussion |

## 快速开始 / Quick Start

### 前置要求 / Prerequisites

- Python 3.10+
- Node.js 18+
- Conda (recommended)

### 1. 安装 / Install

```bash
# 后端 / Backend
cd backend
pip install -e .

# 前端 / Frontend
cd frontend
npm install
npm run build
```

### 2. 配置 / Configure

```bash
cp backend/.env.example backend/.env
# 编辑 .env，填入 LLM_API_KEY / Edit .env, fill in LLM_API_KEY
```

支持所有 OpenAI 兼容 API（OpenAI / Anthropic / DeepSeek / OpenRouter / SiliconFlow / Groq / Ollama 等）。
Supports all OpenAI-compatible APIs.

### 3. 启动 / Launch

**一键启动（Windows）/ One-click (Windows)**：

```powershell
.\start.bat
```

自动激活 conda 环境、启动后端、打开浏览器。
Auto-activates conda env, starts backend, opens browser.

**手动启动 / Manual**：

```bash
# 后端 / Backend
cd backend
uvicorn main:app --host 127.0.0.1 --port 18473

# 访问 / Visit http://127.0.0.1:18473
```

**TUI 模式 / TUI Mode**：

```bash
quorum                          # 默认 TUI / Default TUI
quorum "设计一个登录系统"         # 指定需求 / With requirement
quorum -p /path/to/project      # 绑定项目 / Bind project
```

## 功能特性 / Features

### 多 Agent 协作 / Multi-Agent Collaboration

- **架构师 (architect)** — 技术方案设计 / Technical design
- **安全专家 (security_expert)** — 安全审查 / Security review
- **前端专家 (frontend_dev)** — 前端实现 / Frontend implementation
- **性能专家 (performance_expert)** — 性能优化 / Performance optimization
- **代码审查员 (code_reviewer)** — 代码审查 / Code review
- **总结员 (summarizer)** — 总结归纳 / Summarization

### 三种决策模式 / Decision Modes

| 模式 / Mode | 说明 / Description |
|---|---|
| **threshold** | 置信度 > 85 自动推进，< 40 召集专家 / Confidence > 85 auto-advance, < 40 escalate |
| **weighted_vote** | 加权投票，赞成率 ≥ 60% 通过 / Weighted vote, ≥ 60% approval passes |
| **debate** | HIGH/CRITICAL 触发辩论后投票 / HIGH/CRITICAL triggers debate then vote |

### 执行阶段 / Execution Phase

讨论达成共识后，绑定了工作区的 Agent 自动切换为"执行者"：
After consensus, agents with workspace bound switch to "executors":

```
讨论 / Discussion              执行 / Execution
agent_response ⇄ review  →  decompose → execute ⇄ verify → conclude
```

Agent 实际编写代码、运行命令、创建文件。
Agents actually write code, run commands, create files.

### 工作区绑定 / Workspace Binding

首页选择项目目录 → Agent 可读写项目文件、执行命令、追踪变更。
Select project directory on home page → Agents can read/write files, run commands, track changes.

### 实时可视化 / Real-time Visualization

- Agent 对话流 + 消息类型标记（PROPOSE / CHALLENGE / SUPPORT）/ Agent conversation flow with message type badges
- 置信度实时变化 / Real-time confidence changes
- 工具调用面板（文件读写、命令执行）/ Tool execution panel
- 决策树可视化 / Decision tree visualization
- 文件 Diff 编辑器（Monaco）/ File diff editor (Monaco)
- Git 状态面板 / Git status panel

### 国际化 / i18n

支持中文 / English 切换，导航栏右上角按钮一键切换。
Supports Chinese / English toggle via nav bar button.

## 项目结构 / Project Structure

```
Quorum/
├── .claude/                    # 设计文档 / Design docs
├── backend/
│   ├── main.py                 # FastAPI 入口 / Entry point
│   ├── core/
│   │   ├── agent_runtime.py    # pi 风格 Agent 运行时 / pi-style agent runtime
│   │   ├── tools/              # 7 个内置工具 / 7 built-in tools
│   │   ├── session_store.py    # JSONL 会话存储 / Session store
│   │   ├── compaction.py       # 上下文压缩 / Context compaction
│   │   └── config.py           # 配置管理 / Configuration
│   ├── agents/                 # Agent 定义 + 工具配置 / Agent definitions
│   ├── graph/                  # LangGraph 状态机 / State machine
│   │   ├── nodes.py            # 核心节点 / Core nodes
│   │   ├── edges.py            # 条件路由 / Conditional routing
│   │   └── runner.py           # 后台执行器 / Background runner
│   ├── services/               # 业务逻辑 / Business logic
│   ├── api/                    # REST + WebSocket / API routes
│   ├── models/                 # SQLModel ORM
│   ├── schemas/                # Pydantic schemas
│   └── tools/                  # LangChain 工具 / LangChain tools
│
├── frontend/                   # Vue 3 + TypeScript + Vite
│   └── src/
│       ├── views/              # 7 个页面（全部支持 i18n）/ 7 pages (all i18n)
│       ├── components/         # UI 组件 / Components
│       ├── stores/             # Pinia 状态管理 / State management
│       ├── api/                # HTTP 层 / API layer
│       ├── i18n/               # 中英文翻译 / Translations
│       └── composables/        # 组合式函数 / Composables
│
├── desktop/                    # Electron 桌面壳 / Desktop shell
├── desktop-app/                # 桌面端 UI / Desktop UI
├── start.bat                   # 一键启动脚本 / One-click launcher
├── build.bat                   # 构建脚本 / Build script
├── AGENTS.md                   # 编码规范 / Coding guidelines
└── README.md
```

## CLI 用法 / CLI Usage

```
quorum                          # TUI 模式 / TUI mode
quorum "需求"                    # 一次性运行 / One-shot
quorum run "需求"               # 同上 / Same
quorum repl                     # 交互式 REPL
quorum tui -p /path/to/project  # TUI + 绑定项目 / TUI + bind project
quorum agents                   # 列出 Agent / List agents
quorum history                  # 历史会话 / Session history
quorum tokens                   # Token 用量 / Token stats
```

| 选项 / Option | 说明 / Description |
|---|---|
| `-p, --project` | 项目目录 / Project directory |
| `-a, --agents` | 指定 Agent / Specify agents |
| `-h, --host` | 后端地址 / Backend host |
| `-P, --port` | 后端端口 / Backend port |

TUI 热键 / Hotkeys：`i` 介入 · `space` 暂停 · `f` 推进 · `d` Diff · `g` Git · `q` 退出

## 环境变量 / Environment Variables

| 变量 / Variable | 默认 / Default | 说明 / Description |
|---|---|---|
| `LLM_API_KEY` | — | API Key（必填 / required） |
| `LLM_BASE_URL` | 自动 / auto | API 基础 URL |
| `LLM_MODEL` | `gpt-4o` | 主模型 / Primary model |
| `LLM_MODEL_FAST` | `gpt-4o-mini` | 快速模型 / Fast model |
| `DATABASE_URL` | `sqlite:///./quorum.db` | 数据库 / Database |
| `BACKEND_PORT` | `18473` | 后端端口 / Backend port |
| `CONFIDENCE_AUTO_APPROVE` | `85` | 自动推进阈值 / Auto-advance threshold |
| `ENABLE_AGENT_TOOLS` | `true` | Agent 工具开关 / Agent tools toggle |
| `ENABLE_EXECUTION_PHASE` | `true` | 执行阶段开关 / Execution phase toggle |

## 测试 / Testing

```bash
# 后端 / Backend
cd backend && pytest

# 前端 / Frontend
cd frontend && npx vitest run
```

## 技术栈 / Tech Stack

- **后端 / Backend**：Python · FastAPI · SQLModel · LangGraph · httpx
- **前端 / Frontend**：Vue 3 · TypeScript · Vite · Pinia · Monaco Editor
- **桌面端 / Desktop**：Electron
- **Agent 运行时 / Runtime**：pi 风格事件驱动循环 / pi-style event-driven loop
- **工具 / Tools**：read_file · write_file · edit_file · list_directory · search_in_files · find_files · run_command

## 许可证 / License

MIT