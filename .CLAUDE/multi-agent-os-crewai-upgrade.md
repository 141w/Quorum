# Multi-Agent OS × CrewAI 升级开发文档

> 版本：v1.0  
> 日期：2026-05-21  
> 状态：规划中

---

## 目录

1. [背景与目标](#1-背景与目标)
2. [现状分析](#2-现状分析)
3. [CrewAI 核心概念速查](#3-crewai-核心概念速查)
4. [整体架构设计](#4-整体架构设计)
5. [Phase 1 · 工具层接入](#5-phase-1--工具层接入)
6. [Phase 2 · Task 分解引擎](#6-phase-2--task-分解引擎)
7. [Phase 3 · Memory + RAG](#7-phase-3--memory--rag)
8. [Phase 4 · 真实交付物 + Flows](#8-phase-4--真实交付物--flows)
9. [数据模型变更](#9-数据模型变更)
10. [API 变更](#10-api-变更)
11. [前端适配](#11-前端适配)
12. [测试策略](#12-测试策略)
13. [依赖与环境](#13-依赖与环境)
14. [风险与注意事项](#14-风险与注意事项)

---

## 1 背景与目标

### 1.1 现状问题

当前 Multi-Agent OS 已具备完整的工程框架（FastAPI + LangGraph + Vue3），但 Agent 的"智能"完全依赖于静态 system prompt 和规则化路由，属于**提示词工程**而非真正的 Agent：

- Agent 之间的 `CHALLENGE` / `SUPPORT` 消息是 LLM 生成的**文字**，没有实际行动
- 无工具调用：Agent 不能搜索、不能执行代码、不能读写文件
- 无持久记忆：每次会话从零开始，无法积累知识
- 无真实规划：发言顺序由 `authority_score` 决定，不基于任务依赖
- 交付物是纯文本讨论，用户拿不到可用的代码或文档

### 1.2 升级目标

引入 **CrewAI** 框架，在保留现有 UI 和 API 兼容性的前提下，逐步为系统注入真正的 Agent 能力：

| 能力 | 升级前 | 升级后 |
|------|--------|--------|
| 工具使用 | ❌ 无 | ✅ 搜索 / 代码执行 / 文件读写 |
| 任务规划 | ❌ 关键词触发 | ✅ CrewAI Task 分解 + 委派 |
| 记忆 | ❌ 无跨会话记忆 | ✅ 短期 / 长期 / 实体三层记忆 |
| 知识库 | ❌ 无 | ✅ RAG 私有文档检索 |
| 交付物 | ❌ 纯文本 | ✅ 代码文件 / 文档 / 测试用例 |

### 1.3 设计原则

- **渐进式**：四个阶段独立可上线，不破坏现有功能
- **兼容性**：保持所有现有 API 端点和 WebSocket 事件格式
- **可观测**：每个 Tool 调用、Task 状态变化都通过 WebSocket 推送前端
- **不替换**：LangGraph 图结构保留，CrewAI 作为能力层叠加

---

## 2 现状分析

### 2.1 现有 Agent 执行路径

```
用户需求
  → AgentRegistry.get_activated_agents()   # 关键词匹配
  → 按 authority_score 降序排列
  → LangGraph graph: run_agent_response()  # 逐个调用 LLM
  → 生成 MessageType 类型文本
  → 置信度计算 → 路由判断
  → Summarizer 总结文字
```

**核心问题**：`run_agent_response()` 只做了一件事——把 prompt 发给 LLM，把回复存入数据库。Agent 没有任何"行动"能力。

### 2.2 现有代码结构中的改造锚点

| 文件 | 改造点 |
|------|--------|
| `backend/agents/base_agent.py` | 增加 `crew_agent` 属性，挂载 Tool |
| `backend/graph/nodes.py` | `run_agent_response()` 中注入 Tool 执行结果 |
| `backend/graph/runner.py` | 在启动 Graph 前先做 Task 分解 |
| `backend/models/message.py` | 新增 `tool_calls` 字段记录工具调用 |
| `backend/schemas/websocket.py` | 新增 `tool_call`、`task_progress` 事件类型 |
| `backend/api/sessions.py` | 新增文件下载端点 |

---

## 3 CrewAI 核心概念速查

### 3.1 四大核心抽象

```python
from crewai import Agent, Task, Crew, Process

# Agent：有角色、目标、工具的执行单元
agent = Agent(
    role="安全专家",
    goal="审查代码安全漏洞",
    backstory="10年安全经验，熟悉OWASP Top 10",
    tools=[SerperDevTool()],
    memory=True,
    llm=llm
)

# Task：明确输入输出的任务单元
task = Task(
    description="审查以下代码的 SQL 注入风险：{code}",
    expected_output="Markdown 格式的安全审查报告，列出所有风险点和修复建议",
    agent=agent,
    output_file="security_review.md"  # 可选，直接写文件
)

# Crew：协作团队
crew = Crew(
    agents=[architect, security_expert, frontend_dev],
    tasks=[task1, task2, task3],
    process=Process.hierarchical,  # 或 Process.sequential
    manager_agent=architect,
    memory=True,
    verbose=True
)

# 执行
result = crew.kickoff(inputs={"requirement": "用户登录系统"})
```

### 3.2 进程模式对比

| 模式 | 说明 | 适用场景 |
|------|------|----------|
| `Process.sequential` | 任务按顺序逐一执行 | 有明确前后依赖的流程 |
| `Process.hierarchical` | Manager Agent 动态分配任务给 Worker | 需要智能委派的复杂需求 |

### 3.3 内置工具（开箱即用）

```python
from crewai_tools import (
    SerperDevTool,          # Google 搜索
    CodeInterpreterTool,    # Python 代码执行
    FileWriterTool,         # 写文件
    FileReadTool,           # 读文件
    DirectoryReadTool,      # 读目录
    RagTool,                # RAG 知识库检索
    GithubSearchTool,       # GitHub 搜索
    WebsiteSearchTool,      # 网页内容检索
)
```

### 3.4 三层记忆系统

```
Short-term Memory  → ChromaDB（向量）  → 当前会话上下文
Long-term Memory   → SQLite            → 跨会话历史决策
Entity Memory      → ChromaDB（向量）  → 实体知识（项目名/技术栈等）
```

---

## 4 整体架构设计

### 4.1 升级后的系统分层

```
┌─────────────────────────────────────────────────┐
│                   Vue 3 Frontend                 │
│  现有 6 个页面 + 新增：任务进度树 / 文件下载列表  │
└──────────────────────┬──────────────────────────┘
                       │ WebSocket + REST
┌──────────────────────▼──────────────────────────┐
│                  FastAPI Backend                  │
│                                                   │
│  ┌─────────────────────────────────────────┐     │
│  │           LangGraph (保留)               │     │
│  │  graph/state → nodes → edges → runner   │     │
│  │         ↕ 注入 CrewAI 执行结果           │     │
│  └─────────────────────────────────────────┘     │
│                                                   │
│  ┌─────────────────────────────────────────┐     │
│  │           CrewAI Layer (新增)            │     │
│  │  Agent(+Tools) → Task → Crew → Flows    │     │
│  │  Memory: Short / Long / Entity           │     │
│  │  Knowledge: RagTool + 用户文档           │     │
│  └─────────────────────────────────────────┘     │
│                                                   │
│  ┌─────────────────────────────────────────┐     │
│  │           Services (扩展)                │     │
│  │  artifact_service  ← 新增，管理输出文件  │     │
│  │  task_service      ← 新增，管理 Task 状态│     │
│  └─────────────────────────────────────────┘     │
└──────────────────────┬──────────────────────────┘
                       │
┌──────────────────────▼──────────────────────────┐
│  SQLite / PostgreSQL  +  ChromaDB（向量库）       │
│  现有 5 张表 + 新增：tasks / artifacts / memories │
└─────────────────────────────────────────────────┘
```

### 4.2 LangGraph 与 CrewAI 的协作关系

两者**不替换，而是分工**：

- **LangGraph**：负责宏观的会话状态机（pause / resume / force-advance / 置信度路由）
- **CrewAI**：负责每个 Agent 节点内部的"如何干活"（Tool 调用、Task 执行、记忆读写）

```python
# graph/nodes.py 改造示意
async def run_agent_response(state: AgentState) -> AgentState:
    agent = registry.get(state["current_agent"])
    
    # Phase 1 之前：直接调用 LLM
    # response = await agent.call_llm(prompt)
    
    # Phase 1 之后：通过 CrewAI Agent 执行，可使用 Tools
    crew_task = Task(
        description=agent.build_prompt(state),
        expected_output="结构化的分析结论",
        agent=agent.crew_agent
    )
    mini_crew = Crew(agents=[agent.crew_agent], tasks=[crew_task])
    result = mini_crew.kickoff()
    
    # 结果回写 LangGraph 状态（格式不变，兼容现有逻辑）
    return {**state, "last_response": result.raw}
```

---

## 5 Phase 1 · 工具层接入

**工期**：1-2 周  
**风险**：低（不改变 LangGraph 图结构）  
**收益**：Agent 可以真正搜索资料、执行代码

### 5.1 安装依赖

```bash
pip install crewai crewai-tools chromadb
```

在 `backend/requirements.txt` 追加：

```
crewai>=0.80.0
crewai-tools>=0.14.0
chromadb>=0.5.0
```

### 5.2 工具分配策略

```python
# backend/agents/tool_config.py（新建）

from crewai_tools import (
    SerperDevTool,
    CodeInterpreterTool,
    FileWriterTool,
    FileReadTool,
    WebsiteSearchTool,
)

AGENT_TOOLS: dict[str, list] = {
    "architect": [
        SerperDevTool(),          # 搜索技术方案、架构模式
        FileWriterTool(),         # 输出架构文档
    ],
    "security_expert": [
        SerperDevTool(),          # 搜索 CVE、OWASP 最新漏洞
        WebsiteSearchTool(),      # 访问 OWASP 官网核查标准
    ],
    "frontend_dev": [
        SerperDevTool(),          # 搜索组件库用法
        FileWriterTool(),         # 生成 .vue 组件文件
        CodeInterpreterTool(),    # 验证 JS 逻辑
    ],
    "performance_expert": [
        SerperDevTool(),          # 搜索性能基准测试数据
        CodeInterpreterTool(),    # 运行简单性能估算脚本
    ],
    "code_reviewer": [
        CodeInterpreterTool(),    # 真正执行代码，捕获运行时错误
        FileReadTool(),           # 读取已生成的代码文件
    ],
    "summarizer": [
        FileWriterTool(),         # 输出最终交付物到文件
        FileReadTool(),           # 汇总各 Agent 生成的文件
    ],
}
```

### 5.3 改造 BaseAgent

```python
# backend/agents/base_agent.py

from crewai import Agent as CrewAgent
from crewai_tools import SerperDevTool
from .tool_config import AGENT_TOOLS

class BaseAgent:
    def __init__(self, profile: AgentProfile):
        self.profile = profile
        self._crew_agent: CrewAgent | None = None

    @property
    def crew_agent(self) -> CrewAgent:
        """懒加载 CrewAI Agent 实例"""
        if self._crew_agent is None:
            self._crew_agent = CrewAgent(
                role=self.profile.name,
                goal=self.profile.description,
                backstory=self.profile.personality,
                tools=AGENT_TOOLS.get(self.profile.role_key, []),
                llm=self._get_crew_llm(),
                memory=True,
                verbose=False,  # 生产环境关闭，由 WebSocket 替代输出
                max_iter=5,     # 限制工具调用循环次数，防止失控
            )
        return self._crew_agent

    def _get_crew_llm(self):
        """复用现有 LangChain LLM 配置，转为 CrewAI 兼容格式"""
        from langchain_openai import ChatOpenAI
        from crewai import LLM
        cfg = get_config()
        return LLM(
            model=cfg.llm_model,
            base_url=cfg.llm_base_url,
            api_key=cfg.llm_api_key,
        )
```

### 5.4 改造 graph/nodes.py

```python
# backend/graph/nodes.py（关键函数改造）

from crewai import Task, Crew

async def run_agent_response(state: AgentState, db: Session) -> AgentState:
    agent_role = state["current_agent"]
    agent = registry.get(agent_role)
    
    # 广播 thinking 事件（保持原有行为）
    await ws_manager.send_to_session(state["session_uuid"], {
        "type": "agent.thinking",
        "agent": agent_role
    })

    # 构建任务描述（复用现有 prompt 逻辑）
    prompt = agent.build_prompt(state)
    
    # 通过 CrewAI 执行（自动决策是否调用 Tool）
    task = Task(
        description=prompt,
        expected_output="针对当前议题的专业分析结论，包含消息类型标签",
        agent=agent.crew_agent,
    )
    
    # 捕获工具调用事件并推送 WebSocket
    tool_calls_log = []
    
    def on_tool_start(tool_name: str, tool_input: str):
        tool_calls_log.append({"tool": tool_name, "input": tool_input})
        asyncio.create_task(ws_manager.send_to_session(state["session_uuid"], {
            "type": "agent.tool_call",
            "agent": agent_role,
            "tool": tool_name,
            "input": tool_input[:200],  # 截断防止过长
        }))

    mini_crew = Crew(
        agents=[agent.crew_agent],
        tasks=[task],
        verbose=False,
    )
    result = mini_crew.kickoff()
    
    # 将工具调用记录写入 Message（需扩展模型，见 Section 9）
    response_text = result.raw
    
    # 后续逻辑不变（解析 MessageType、存库、广播消息）
    return _process_response(state, response_text, tool_calls_log, db)
```

### 5.5 新增 WebSocket 事件类型

在 `backend/schemas/websocket.py` 新增：

```python
class WsEventType(str, Enum):
    # ... 现有 14 种事件 ...
    
    # Phase 1 新增
    AGENT_TOOL_CALL   = "agent.tool_call"    # Agent 调用工具
    AGENT_TOOL_RESULT = "agent.tool_result"  # 工具返回结果
```

事件结构：

```json
{
    "type": "agent.tool_call",
    "agent": "security_expert",
    "tool": "SerperDevTool",
    "input": "OWASP JWT security best practices 2025",
    "timestamp": "2026-05-21T10:30:00Z"
}
```

---

## 6 Phase 2 · Task 分解引擎

**工期**：2-3 周  
**风险**：中（改变会话启动流程）  
**收益**：从"讨论会"升级为"真实工作流"

### 6.1 需求分解服务

```python
# backend/services/task_decomposer.py（新建）

from crewai import Agent, Task, Crew, LLM
from ..models.task import AgentTask  # 新增数据模型

class TaskDecomposer:
    """将用户需求拆解为具体的 AgentTask 列表"""
    
    def __init__(self):
        self.analyzer = Agent(
            role="需求分析师",
            goal="将用户需求准确拆解为可执行的工程任务",
            backstory="擅长系统分析，能识别任务间的依赖关系",
            llm=get_crew_llm(),
        )
    
    async def decompose(
        self, 
        requirement: str, 
        available_agents: list[str]
    ) -> list[AgentTask]:
        
        task = Task(
            description=f"""
            用户需求：{requirement}
            
            可用 Agent：{', '.join(available_agents)}
            
            请将需求拆解为具体任务，输出 JSON 数组，每个任务包含：
            - title: 任务标题
            - description: 详细描述
            - assigned_agent: 负责的 Agent role_key
            - expected_output: 明确的交付物描述
            - depends_on: 依赖的前置任务索引列表
            - output_file: 输出文件名（可选）
            """,
            expected_output="合法的 JSON 数组字符串，不含 markdown 代码块",
            agent=self.analyzer,
        )
        
        crew = Crew(agents=[self.analyzer], tasks=[task])
        result = crew.kickoff()
        
        tasks_data = json.loads(result.raw)
        return [AgentTask(**t, session_uuid=session_uuid) for t in tasks_data]
```

### 6.2 层级执行模式

```python
# backend/graph/runner.py（改造 run_session_graph）

async def run_session_graph(session_uuid: str, requirement: str, ...):
    
    # Step 1：任务分解（新增）
    decomposer = TaskDecomposer()
    tasks = await decomposer.decompose(requirement, selected_agents)
    
    # 广播任务分解结果
    await ws_manager.send_to_session(session_uuid, {
        "type": "session.tasks_decomposed",
        "tasks": [t.to_dict() for t in tasks],
    })
    
    # Step 2：保存任务到数据库（新增）
    task_service.create_tasks(session_uuid, tasks)
    
    # Step 3：构建 CrewAI Crew（层级模式）
    crew_agents = [registry.get(role).crew_agent for role in selected_agents]
    crew_tasks  = [task.to_crew_task() for task in tasks]
    
    crew = Crew(
        agents=crew_agents,
        tasks=crew_tasks,
        process=Process.hierarchical,
        manager_agent=registry.get("architect").crew_agent,
        memory=True,
        verbose=False,
    )
    
    # Step 4：执行（CrewAI 内部处理任务委派）
    # LangGraph 保留用于 pause/resume/force-advance 控制
    result = await asyncio.to_thread(crew.kickoff)
    
    # Step 5：回写会话结果
    session_service.update_final_output(session_uuid, result.raw)
```

### 6.3 前端任务树展示

在 `SessionView.vue` 的决策树区域，新增任务进度视图（可切换）：

```typescript
// frontend/src/stores/taskStore.ts（新建）

interface AgentTask {
    id: string
    title: string
    assigned_agent: string
    status: 'pending' | 'running' | 'done' | 'failed'
    expected_output: string
    actual_output?: string
    depends_on: string[]
}

// WebSocket 处理新增事件
case 'session.tasks_decomposed':
    taskStore.setTasks(event.tasks)
    break
case 'task.started':
    taskStore.updateStatus(event.task_id, 'running')
    break
case 'task.completed':
    taskStore.updateStatus(event.task_id, 'done', event.output)
    break
```

---

## 7 Phase 3 · Memory + RAG

**工期**：2-3 周  
**风险**：低（独立能力层，不影响主流程）  
**收益**：Agent 有跨会话记忆，支持私有文档问答

### 7.1 三层记忆配置

```python
# backend/core/memory_config.py（新建）

from crewai.memory import (
    ShortTermMemory,
    LongTermMemory,
    EntityMemory,
)
from crewai.memory.storage.rag_storage import RAGStorage
from crewai.memory.storage.ltm_sqlite_storage import LTMSQLiteStorage

def get_memory_config(session_uuid: str) -> dict:
    """为每个会话返回记忆配置"""
    return {
        "memory": True,
        "short_term_memory": ShortTermMemory(
            storage=RAGStorage(
                embedder_config={
                    "provider": "openai",
                    "config": {"model": "text-embedding-3-small"}
                },
                type="short_term",
                path=f"./data/memory/{session_uuid}/short_term"
            )
        ),
        "long_term_memory": LongTermMemory(
            storage=LTMSQLiteStorage(
                db_path="./data/memory/long_term.db"
            )
        ),
        "entity_memory": EntityMemory(
            storage=RAGStorage(
                embedder_config={
                    "provider": "openai",
                    "config": {"model": "text-embedding-3-small"}
                },
                type="entities",
                path="./data/memory/entities"
            )
        ),
    }
```

### 7.2 RAG 知识库

```python
# backend/services/knowledge_service.py（新建）

from crewai_tools import RagTool

class KnowledgeService:
    """管理用户上传的私有知识库"""
    
    _rag_tool: RagTool | None = None
    
    @classmethod
    def get_rag_tool(cls) -> RagTool:
        if cls._rag_tool is None:
            cls._rag_tool = RagTool()
        return cls._rag_tool
    
    @classmethod
    def add_document(cls, file_path: str, doc_type: str = "file"):
        """添加文档到知识库"""
        tool = cls.get_rag_tool()
        tool.add(data_type=doc_type, path=file_path)
    
    @classmethod
    def add_url(cls, url: str):
        """添加网页内容到知识库"""
        tool = cls.get_rag_tool()
        tool.add(data_type="web_page", url=url)
```

新增文件上传端点：

```python
# backend/api/knowledge.py（新建）

@router.post("/api/knowledge/upload")
async def upload_document(file: UploadFile = File(...)):
    file_path = f"./data/knowledge/{file.filename}"
    with open(file_path, "wb") as f:
        f.write(await file.read())
    KnowledgeService.add_document(file_path)
    return {"status": "ok", "filename": file.filename}
```

### 7.3 Agent 自动使用 RAG

将 `RagTool` 加入相关 Agent 的工具列表：

```python
# backend/agents/tool_config.py 更新

from crewai_tools import RagTool

rag_tool = KnowledgeService.get_rag_tool()

AGENT_TOOLS: dict[str, list] = {
    "architect": [SerperDevTool(), FileWriterTool(), rag_tool],
    "security_expert": [SerperDevTool(), WebsiteSearchTool(), rag_tool],
    # ... 其他 Agent 同样添加 rag_tool
}
```

---

## 8 Phase 4 · 真实交付物 + Flows

**工期**：2 周  
**风险**：中（涉及输出格式变更）  
**收益**：用户能下载真实可用的代码和文档

### 8.1 结构化交付物

用户提交"设计用户登录系统"，最终交付物目录结构：

```
sessions/{uuid}/artifacts/
├── architecture.md          # 架构师输出
├── auth_service.py          # 后端实现（性能专家 + 架构师）
├── LoginForm.vue            # 前端组件（前端工程师）
├── security_review.md       # 安全审查报告（安全专家）
├── test_auth.py             # 测试用例（代码审查员）
└── summary.md               # 总结员汇总
```

### 8.2 Task 输出文件配置

```python
# 在 TaskDecomposer 的 prompt 中要求指定 output_file

task_configs = {
    "architect": {
        "expected_output": "完整的系统架构设计文档",
        "output_file": "artifacts/architecture.md"
    },
    "frontend_dev": {
        "expected_output": "可运行的 Vue3 组件代码",
        "output_file": "artifacts/LoginForm.vue"
    },
    "security_expert": {
        "expected_output": "安全审查报告，含风险评级和修复建议",
        "output_file": "artifacts/security_review.md"
    },
    "code_reviewer": {
        "expected_output": "完整的测试用例文件",
        "output_file": "artifacts/test_auth.py"
    },
}
```

### 8.3 文件下载 API

```python
# backend/api/sessions.py 新增端点

@router.get("/api/sessions/{uuid}/artifacts")
async def get_artifacts(uuid: str, db: Session = Depends(get_db)):
    """获取会话所有交付物文件列表"""
    artifacts = artifact_service.get_by_session(uuid, db)
    return {"artifacts": [a.to_response() for a in artifacts]}

@router.get("/api/sessions/{uuid}/artifacts/{filename}")
async def download_artifact(uuid: str, filename: str):
    """下载单个交付物文件"""
    file_path = Path(f"./data/sessions/{uuid}/artifacts/{filename}")
    if not file_path.exists():
        raise HTTPException(status_code=404)
    return FileResponse(file_path, filename=filename)
```

### 8.4 CrewAI Flows（可选增强）

对于需要跨多个 Crew 协作的复杂场景，引入 CrewAI Flows：

```python
# backend/flows/design_flow.py（新建）

from crewai.flow import Flow, listen, start, router

class SoftwareDesignFlow(Flow):
    """软件设计完整工作流"""
    
    @start()
    def analyze_requirement(self):
        """Step 1：需求分析"""
        return TaskDecomposer().decompose(self.state["requirement"])
    
    @listen(analyze_requirement)
    def design_architecture(self, tasks):
        """Step 2：架构设计"""
        architect_crew = build_architect_crew(tasks)
        return architect_crew.kickoff()
    
    @router(design_architecture)
    def route_by_complexity(self, arch_result):
        """根据复杂度决定后续路径"""
        if "微服务" in arch_result.raw:
            return "complex_flow"
        return "simple_flow"
    
    @listen("simple_flow")
    def implement_simple(self, arch_result):
        """简单方案：顺序实现"""
        impl_crew = build_implementation_crew()
        return impl_crew.kickoff(inputs={"architecture": arch_result.raw})
    
    @listen("complex_flow")  
    def implement_complex(self, arch_result):
        """复杂方案：并行实现各模块"""
        # 并行启动多个 Crew
        ...
```

---

## 9 数据模型变更

### 9.1 新增 Message.tool_calls 字段

```python
# backend/models/message.py

class Message(SQLModel, table=True):
    # ... 现有字段 ...
    
    # Phase 1 新增
    tool_calls: str | None = None  
    # JSON 数组，格式：[{"tool": "SerperDevTool", "input": "...", "output": "..."}]
```

### 9.2 新增 AgentTask 表

```python
# backend/models/task.py（新建）

from enum import Enum
from crewai import Task as CrewTask

class TaskStatus(str, Enum):
    PENDING   = "pending"
    RUNNING   = "running"
    COMPLETED = "completed"
    FAILED    = "failed"

class AgentTask(SQLModel, table=True):
    id: int | None = Field(default=None, primary_key=True)
    task_id: str = Field(index=True)       # UUID
    session_uuid: str = Field(index=True)
    title: str
    description: str
    assigned_agent: str                     # role_key
    expected_output: str
    actual_output: str | None = None
    output_file: str | None = None          # 相对路径
    status: TaskStatus = TaskStatus.PENDING
    depends_on: str = "[]"                  # JSON 数组，存依赖 task_id 列表
    created_at: datetime = Field(default_factory=datetime.now)
    completed_at: datetime | None = None
    
    def to_crew_task(self, agent) -> CrewTask:
        return CrewTask(
            description=self.description,
            expected_output=self.expected_output,
            agent=agent,
            output_file=self.output_file,
        )
```

### 9.3 新增 Artifact 表

```python
# backend/models/artifact.py（新建）

class Artifact(SQLModel, table=True):
    id: int | None = Field(default=None, primary_key=True)
    session_uuid: str = Field(index=True)
    filename: str                           # 文件名（含扩展名）
    file_path: str                          # 服务器相对路径
    file_type: str                          # md / py / vue / txt ...
    generated_by: str                       # Agent role_key
    task_id: str | None = None
    file_size: int = 0
    created_at: datetime = Field(default_factory=datetime.now)
```

### 9.4 数据库迁移

```bash
# 使用 Alembic 生成迁移脚本
alembic revision --autogenerate -m "add_tasks_and_artifacts"
alembic upgrade head
```

---

## 10 API 变更

### 10.1 新增端点一览

| 方法 | 路径 | 说明 | 阶段 |
|------|------|------|------|
| `GET` | `/api/sessions/{uuid}/tasks` | 获取任务分解列表 | Phase 2 |
| `GET` | `/api/sessions/{uuid}/tasks/{task_id}` | 获取单个任务详情 | Phase 2 |
| `GET` | `/api/sessions/{uuid}/artifacts` | 获取交付物列表 | Phase 4 |
| `GET` | `/api/sessions/{uuid}/artifacts/{filename}` | 下载交付物文件 | Phase 4 |
| `POST` | `/api/knowledge/upload` | 上传知识库文档 | Phase 3 |
| `DELETE` | `/api/knowledge/{doc_id}` | 删除知识库文档 | Phase 3 |
| `GET` | `/api/knowledge` | 获取知识库文档列表 | Phase 3 |

### 10.2 现有端点变更

`GET /api/sessions/{uuid}/output` 响应体扩展：

```json
// 升级前
{
    "final_output": "这是一段文字总结..."
}

// 升级后（向后兼容，final_output 字段保留）
{
    "final_output": "这是一段文字总结...",
    "artifacts": [
        {
            "filename": "architecture.md",
            "file_type": "md",
            "generated_by": "architect",
            "download_url": "/api/sessions/{uuid}/artifacts/architecture.md",
            "file_size": 4096
        }
    ]
}
```

### 10.3 新增 WebSocket 事件

```typescript
// 完整新增事件列表（在现有 14 种基础上追加）

// Phase 1
{ type: "agent.tool_call",   agent: string, tool: string, input: string }
{ type: "agent.tool_result", agent: string, tool: string, output: string, success: boolean }

// Phase 2
{ type: "session.tasks_decomposed", tasks: AgentTask[] }
{ type: "task.started",   task_id: string, agent: string }
{ type: "task.completed", task_id: string, output: string }
{ type: "task.failed",    task_id: string, error: string }

// Phase 4
{ type: "artifact.created", filename: string, file_type: string, generated_by: string }
```

---

## 11 前端适配

### 11.1 新增 taskStore

```typescript
// frontend/src/stores/taskStore.ts（新建）

import { defineStore } from 'pinia'

export const useTaskStore = defineStore('task', {
    state: () => ({
        tasks: [] as AgentTask[],
        isDecomposing: false,
    }),
    
    actions: {
        setTasks(tasks: AgentTask[]) {
            this.tasks = tasks
        },
        updateTaskStatus(taskId: string, status: AgentTask['status'], output?: string) {
            const task = this.tasks.find(t => t.id === taskId)
            if (task) {
                task.status = status
                if (output) task.actual_output = output
            }
        },
    },
    
    getters: {
        completedCount: (state) => state.tasks.filter(t => t.status === 'completed').length,
        progressPercent: (state) => 
            state.tasks.length ? (state.tasks.filter(t => t.status === 'completed').length / state.tasks.length) * 100 : 0,
    }
})
```

### 11.2 SessionView.vue 改造点

在现有三栏布局基础上，在决策树区域增加"任务视图"切换 Tab：

```
[决策树] [任务进度] ← 新增 Tab 切换
```

任务进度视图展示：

- 任务卡片列表，显示状态（待执行 / 执行中 / 完成 / 失败）
- 每个任务的负责 Agent 徽标
- 完成后可展开查看 actual_output

### 11.3 工具调用实时展示

在 `MessageBubble.vue` 下方，当消息含 `tool_calls` 时展示折叠面板：

```
[安全专家] JWT 令牌建议过期时间...        ← 原有消息气泡
  └ 🔍 搜索了 "OWASP JWT best practices"  ← 工具调用徽标（可展开）
```

### 11.4 交付物下载区（新增页面区块）

在 `SessionView.vue` 会话完成后显示"交付物"区块：

```
📦 本次交付物
  ├ 📄 architecture.md    (架构师)    [下载]
  ├ 🐍 auth_service.py   (多 Agent)  [下载]  
  ├ 🎨 LoginForm.vue     (前端工程师) [下载]
  ├ 🔒 security_review.md (安全专家)  [下载]
  └ 🧪 test_auth.py      (代码审查员) [下载]
```

---

## 12 测试策略

### 12.1 单元测试（新增）

```python
# backend/tests/test_tools/test_tool_config.py

def test_each_agent_has_tools():
    """所有 Agent 都应有至少一个工具"""
    for role_key in ["architect", "security_expert", "frontend_dev", 
                      "performance_expert", "code_reviewer", "summarizer"]:
        assert len(AGENT_TOOLS.get(role_key, [])) > 0

def test_crew_agent_creation():
    """BaseAgent 能正确创建 CrewAI Agent"""
    profile = AgentProfile(role_key="architect", ...)
    agent = ArchitectAgent(profile)
    assert agent.crew_agent is not None
    assert len(agent.crew_agent.tools) > 0
```

```python
# backend/tests/test_agents/test_task_decomposer.py

@pytest.mark.asyncio
async def test_decompose_simple_requirement():
    decomposer = TaskDecomposer()
    tasks = await decomposer.decompose(
        requirement="实现用户注册功能",
        available_agents=["architect", "frontend_dev", "security_expert"]
    )
    assert len(tasks) >= 2
    assert all(t.assigned_agent in ["architect", "frontend_dev", "security_expert"] 
               for t in tasks)
```

### 12.2 集成测试（扩展现有）

```python
# backend/tests/test_api/test_sessions_extended.py

@pytest.mark.asyncio
async def test_session_with_tool_calls(client, mock_crewai):
    """验证工具调用事件能正确推送 WebSocket"""
    # 创建会话并监听 WS
    ...
    
    events = await collect_ws_events(timeout=30)
    tool_events = [e for e in events if e["type"] == "agent.tool_call"]
    assert len(tool_events) > 0

async def test_artifacts_generated(client):
    """验证会话完成后生成交付物"""
    uuid = await start_session("实现登录功能")
    await wait_for_completion(uuid)
    
    resp = client.get(f"/api/sessions/{uuid}/artifacts")
    assert resp.status_code == 200
    assert len(resp.json()["artifacts"]) > 0
```

### 12.3 前端测试（扩展现有 27 个）

```typescript
// frontend/src/tests/taskStore.test.ts

describe('taskStore', () => {
    it('should update task status on WebSocket event', () => {
        const store = useTaskStore()
        store.setTasks([{ id: 't1', status: 'pending', ... }])
        store.updateTaskStatus('t1', 'completed', 'output content')
        expect(store.tasks[0].status).toBe('completed')
        expect(store.progressPercent).toBe(100)
    })
})
```

---

## 13 依赖与环境

### 13.1 新增 Python 依赖

```txt
# backend/requirements.txt 追加

# CrewAI 核心
crewai>=0.80.0
crewai-tools>=0.14.0

# 向量数据库（短期和实体记忆）
chromadb>=0.5.0

# 搜索工具（SerperDevTool 需要）
google-search-results>=2.4.2

# 代码执行（CodeInterpreterTool 需要）
e2b-code-interpreter>=0.0.11

# 文档处理（RAG）
unstructured>=0.16.0
```

### 13.2 新增环境变量

```env
# .env 追加

# CrewAI 搜索工具（SerperDev API Key）
SERPER_API_KEY=your_serper_api_key

# 代码执行沙箱（E2B API Key，用于 CodeInterpreterTool）
E2B_API_KEY=your_e2b_api_key

# 向量嵌入模型（用于 Memory）
EMBEDDING_MODEL=text-embedding-3-small
EMBEDDING_PROVIDER=openai

# 数据存储路径
DATA_DIR=./data
MEMORY_DIR=./data/memory
ARTIFACT_DIR=./data/artifacts
KNOWLEDGE_DIR=./data/knowledge

# CrewAI 行为控制
CREWAI_MAX_ITER=5             # 单个 Agent 最大工具循环次数
CREWAI_VERBOSE=false          # 关闭内部日志（由 WebSocket 替代）
```

### 13.3 目录结构新增

```
backend/
├── agents/
│   ├── tool_config.py        ← 新增，工具分配配置
│   └── ...
├── flows/
│   └── design_flow.py        ← 新增，CrewAI Flows
├── services/
│   ├── task_decomposer.py    ← 新增
│   ├── knowledge_service.py  ← 新增
│   └── artifact_service.py   ← 新增
├── models/
│   ├── task.py               ← 新增
│   └── artifact.py           ← 新增
├── api/
│   ├── knowledge.py          ← 新增
│   └── ...
└── data/                     ← 新增（.gitignore）
    ├── memory/
    ├── artifacts/
    └── knowledge/
```

### 13.4 Docker Compose 更新

```yaml
# docker-compose.yml 更新

services:
  backend:
    environment:
      - SERPER_API_KEY=${SERPER_API_KEY}
      - E2B_API_KEY=${E2B_API_KEY}
    volumes:
      - ./data:/app/data    # 持久化 memory / artifacts / knowledge

  # 可选：本地向量数据库服务
  chromadb:
    image: chromadb/chroma:latest
    ports:
      - "8001:8000"
    volumes:
      - chroma_data:/chroma/chroma

volumes:
  chroma_data:
```

---

## 14 风险与注意事项

### 14.1 已知风险

| 风险 | 等级 | 缓解措施 |
|------|------|----------|
| Tool 调用导致响应时间大幅增加 | 高 | 设置 `max_iter=5` 上限；工具调用异步执行；前端实时展示进度 |
| CodeInterpreterTool 执行用户代码有安全隐患 | 高 | 使用 E2B 沙箱隔离执行；禁止网络访问；设置超时 60s |
| CrewAI Agent 可能陷入工具调用死循环 | 中 | `max_iter` 限制；失败 3 次后降级为无工具模式 |
| ChromaDB 与现有 SQLite 数据目录冲突 | 低 | 分别设置独立目录；`.gitignore` 排除 data/ |
| CrewAI 版本更新导致 API 不兼容 | 中 | 锁定版本号；Phase 1 上线后再考虑升级 |
| 并发会话下内存占用过高（10+ Agent × 多 Crew） | 中 | 限制并发会话数；会话结束后释放 Crew 实例 |

### 14.2 降级策略

每个 Phase 必须实现降级开关，通过环境变量控制：

```env
# 功能开关（全部默认关闭，逐步开启）
ENABLE_AGENT_TOOLS=false       # Phase 1
ENABLE_TASK_DECOMPOSE=false    # Phase 2
ENABLE_MEMORY=false            # Phase 3
ENABLE_ARTIFACTS=false         # Phase 4
```

```python
# backend/graph/nodes.py

async def run_agent_response(state, db):
    if settings.enable_agent_tools:
        # CrewAI 路径
        return await _run_with_crew(state, db)
    else:
        # 原始 LangChain 路径（保持不变）
        return await _run_with_langchain(state, db)
```

### 14.3 成本控制

CrewAI 工具调用会显著增加 Token 消耗：

- SerperDevTool：每次搜索不消耗 LLM Token，但 Serper API 按次收费（$5/1000 次）
- CodeInterpreterTool：E2B 按计算时间收费
- RAG 检索：每次检索消耗少量 embedding Token

建议：生产环境为每个会话设置 **Tool 调用预算**，超出后降级为无工具模式。

### 14.4 逐步验证 Checklist

Phase 1 上线前必须通过：

- [ ] 单个 Agent 的 CrewAI Tool 能正常调用
- [ ] WebSocket `agent.tool_call` 事件能正确推送前端
- [ ] 含工具调用的 Message 能正确存入数据库 `tool_calls` 字段
- [ ] 全部 117 个现有后端测试通过
- [ ] 前端 Session 页面能显示工具调用记录
- [ ] 响应时间在可接受范围内（< 60s/Agent）

Phase 2 上线前必须通过：

- [ ] 需求分解输出合法 JSON
- [ ] 任务状态变更能实时推送
- [ ] 层级模式下架构师能正确委派子任务
- [ ] 任务进度在前端 UI 正确展示

---

*文档维护：随每个 Phase 实施进度同步更新。如有疑问或变更，在 PR 中同步修改本文档对应章节。*
