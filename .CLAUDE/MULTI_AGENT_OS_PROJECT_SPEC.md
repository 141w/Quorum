# Multi-Agent OS — 项目全量规范文档
> **版本**: v1.0 | **面向读者**: AI 辅助开发 (vibe coding) | **语言**: 中文

---

## 目录
1. [项目概览](#1-项目概览)
2. [技术栈与目录结构](#2-技术栈与目录结构)
3. [数据模型 (完整 Schema)](#3-数据模型)
4. [后端 API 规范](#4-后端-api-规范)
5. [Agent 系统设计](#5-agent-系统设计)
6. [前端页面与组件规范](#6-前端规范)
7. [WebSocket 协议](#7-websocket-协议)
8. [开发阶段计划](#8-开发阶段计划)
9. [文件清单 (需创建的所有文件)](#9-文件清单)
10. [环境变量与配置](#10-环境变量与配置)
11. [测试规范](#11-测试规范)
12. [错误处理规范](#12-错误处理规范)

---

## 1. 项目概览

### 1.1 一句话描述
用户输入一个需求，一组具有不同角色的 AI Agent 自动协作、互相质疑、投票决策，最终输出结果 — 全过程实时可视化、可介入。

### 1.2 核心价值主张
- **不是黑盒**：每一个决策步骤都透明可追溯
- **不是单打独斗**：多 Agent 互相 review，模拟真实团队
- **不是纯自动**：用户可随时介入、仲裁、强制推进

### 1.3 主要用户流程
```
用户打开应用
  → 输入需求（如："帮我设计一个用户登录系统"）
  → 选择 Agent 团队（预设或自定义）
  → 点击"启动协作"
  → 实时观看 Agent 对话流 + 决策树更新
  → 在任意节点介入（注入意见 / 强制推进 / 召唤专家）
  → 收到最终交付物（方案文档 / 代码）
  → 查看完整决策历史
```

### 1.4 场景聚焦：AI 软件开发团队
预置场景，开箱即用：

| Agent 角色 | 职责 | 自动触发条件 |
|-----------|------|------------|
| 架构师 | 给出整体技术方案 | 始终激活，第一个发言 |
| 安全专家 | 审查安全漏洞 | 方案涉及用户数据/认证/网络 |
| 前端工程师 | 编写 UI 组件代码 | 方案进入"实现"阶段 |
| 性能专家 | 评估性能影响 | 方案涉及数据库/缓存/并发 |
| 代码审查员 | review 生成的代码 | 有代码输出时 |
| 总结员 | 汇总最终交付物 | 所有 Agent 达成共识后 |

---

## 2. 技术栈与目录结构

### 2.1 技术选型

```
后端框架      FastAPI 0.111+
Agent 编排    LangGraph 0.2+
LLM 调用      LangChain + OpenAI / Anthropic (可配置)
数据库        SQLite (开发) → PostgreSQL (生产)  [使用 SQLModel]
消息队列      asyncio.Queue (进程内) + Redis Pub/Sub (多进程扩展)
实时推送      WebSocket (FastAPI 原生)
前端框架      Vue 3 (Composition API + <script setup>)
前端构建      Vite 5
UI 组件库     自行封装 (不用第三方组件库，保证设计自由度)
图表/可视化   ECharts 5 (决策树) + 自定义 CSS 动画
状态管理      Pinia
HTTP 客户端   Axios
```

### 2.2 目录结构（完整）

```
multi-agent-os/
├── README.md
├── .env.example                    # 环境变量模板
├── .gitignore
├── docker-compose.yml              # 本地开发一键启动
│
├── backend/
│   ├── main.py                     # FastAPI 入口
│   ├── requirements.txt
│   ├── .env
│   │
│   ├── core/
│   │   ├── __init__.py
│   │   ├── config.py               # 配置加载 (从环境变量)
│   │   ├── database.py             # SQLModel 数据库连接
│   │   └── websocket_manager.py   # WebSocket 连接池管理
│   │
│   ├── models/                     # 数据库模型 (SQLModel)
│   │   ├── __init__.py
│   │   ├── session.py              # Session / 会话
│   │   ├── agent.py                # Agent 定义
│   │   ├── message.py              # Agent 消息
│   │   └── decision_node.py       # 决策树节点
│   │
│   ├── schemas/                    # Pydantic 请求/响应 Schema
│   │   ├── __init__.py
│   │   ├── session.py
│   │   ├── agent.py
│   │   ├── message.py
│   │   └── websocket.py            # WebSocket 事件 Schema
│   │
│   ├── agents/                     # Agent 核心逻辑
│   │   ├── __init__.py
│   │   ├── base_agent.py           # Agent 基类
│   │   ├── architect.py            # 架构师 Agent
│   │   ├── security_expert.py      # 安全专家 Agent
│   │   ├── frontend_dev.py         # 前端工程师 Agent
│   │   ├── performance_expert.py   # 性能专家 Agent
│   │   ├── code_reviewer.py        # 代码审查员 Agent
│   │   ├── summarizer.py           # 总结员 Agent
│   │   └── registry.py             # Agent 注册表
│   │
│   ├── graph/                      # LangGraph 编排
│   │   ├── __init__.py
│   │   ├── state.py                # Graph 全局状态定义
│   │   ├── nodes.py                # Graph 节点函数
│   │   ├── edges.py                # Graph 条件边函数
│   │   └── builder.py              # 构建并编译 Graph
│   │
│   ├── services/
│   │   ├── __init__.py
│   │   ├── session_service.py      # 会话 CRUD
│   │   ├── agent_service.py        # Agent 管理
│   │   ├── message_service.py      # 消息持久化
│   │   └── decision_service.py    # 决策树管理
│   │
│   └── api/
│       ├── __init__.py
│       ├── router.py               # 汇总所有路由
│       ├── sessions.py             # /sessions 路由
│       ├── agents.py               # /agents 路由
│       └── ws.py                   # WebSocket 路由
│
└── frontend/
    ├── index.html
    ├── package.json
    ├── vite.config.ts
    ├── tsconfig.json
    │
    ├── public/
    │   └── favicon.svg
    │
    └── src/
        ├── main.ts
        ├── App.vue
        │
        ├── types/                  # TypeScript 类型定义
        │   ├── agent.ts
        │   ├── message.ts
        │   ├── session.ts
        │   └── websocket.ts
        │
        ├── stores/                 # Pinia 状态管理
        │   ├── sessionStore.ts
        │   ├── agentStore.ts
        │   ├── messageStore.ts
        │   └── wsStore.ts          # WebSocket 连接状态
        │
        ├── composables/            # Vue Composition 复用逻辑
        │   ├── useWebSocket.ts     # WebSocket 连接与事件处理
        │   ├── useDecisionTree.ts  # 决策树数据转换 (for ECharts)
        │   └── useAgentColor.ts    # Agent 颜色/图标映射
        │
        ├── api/                    # HTTP 请求封装
        │   ├── http.ts             # Axios 实例
        │   ├── sessions.ts
        │   └── agents.ts
        │
        ├── router/
        │   └── index.ts            # Vue Router 路由定义
        │
        ├── views/                  # 页面级组件
        │   ├── HomeView.vue        # 首页：输入需求，选团队
        │   ├── SessionView.vue     # 协作进行时主界面
        │   └── HistoryView.vue     # 历史会话列表
        │
        └── components/             # 复用组件
            ├── layout/
            │   ├── AppHeader.vue
            │   └── AppSidebar.vue
            │
            ├── session/
            │   ├── RequirementInput.vue    # 需求输入框
            │   ├── AgentTeamSelector.vue   # Agent 团队选择
            │   └── SessionControls.vue     # 启动/暂停/强制推进按钮
            │
            ├── chat/
            │   ├── ChatFeed.vue            # Agent 对话流
            │   ├── MessageBubble.vue       # 单条消息气泡
            │   ├── AgentAvatar.vue         # Agent 头像+角色标签
            │   └── HumanInterventionPanel.vue # 人类介入面板
            │
            ├── decision-tree/
            │   ├── DecisionTreeChart.vue   # ECharts 决策树主组件
            │   ├── NodeDetailPanel.vue     # 点击节点显示详情
            │   └── ConfidenceMeter.vue     # 置信度仪表盘
            │
            └── ui/                         # 通用 UI 基础组件
                ├── BaseButton.vue
                ├── BaseModal.vue
                ├── LoadingSpinner.vue
                └── StatusBadge.vue
```

---

## 3. 数据模型

### 3.1 Session (会话)
```python
# backend/models/session.py
from sqlmodel import SQLModel, Field
from datetime import datetime
from typing import Optional
from enum import Enum

class SessionStatus(str, Enum):
    PENDING = "pending"         # 创建但未启动
    RUNNING = "running"         # 进行中
    PAUSED = "paused"           # 用户暂停
    COMPLETED = "completed"     # 已完成
    FAILED = "failed"           # 出错

class Session(SQLModel, table=True):
    id: Optional[int] = Field(default=None, primary_key=True)
    session_uuid: str = Field(unique=True, index=True)  # 前端用 UUID
    title: str                                           # 需求摘要（前30字）
    requirement: str                                     # 用户完整需求
    status: SessionStatus = SessionStatus.PENDING
    scenario: str = Field(default="software_dev")       # 预设场景
    final_output: Optional[str] = None                  # 最终交付物
    confidence_score: Optional[float] = None            # 最终置信度
    created_at: datetime = Field(default_factory=datetime.utcnow)
    updated_at: datetime = Field(default_factory=datetime.utcnow)
    completed_at: Optional[datetime] = None
```

### 3.2 AgentProfile (Agent 定义)
```python
# backend/models/agent.py
from sqlmodel import SQLModel, Field
from typing import Optional, List
import json

class AgentProfile(SQLModel, table=True):
    id: Optional[int] = Field(default=None, primary_key=True)
    name: str                           # 显示名称，如"安全专家"
    role_key: str = Field(index=True)   # 唯一标识，如"security_expert"
    description: str                    # 职责描述
    personality: str                    # 性格描述，注入 system prompt
    expertise_json: str                 # JSON array，专业领域列表
    authority_score: float              # 0-10，领域权威度
    color_hex: str                      # 前端显示颜色，如 "#FF6B6B"
    icon: str                           # emoji 或图标名
    is_builtin: bool = Field(default=True)   # 是否内置角色
    trigger_keywords_json: str          # JSON array，自动激活关键词

    @property
    def expertise(self) -> List[str]:
        return json.loads(self.expertise_json)

    @property
    def trigger_keywords(self) -> List[str]:
        return json.loads(self.trigger_keywords_json)
```

### 3.3 Message (Agent 消息)
```python
# backend/models/message.py
from sqlmodel import SQLModel, Field
from datetime import datetime
from typing import Optional
from enum import Enum

class MessageType(str, Enum):
    PROPOSE = "PROPOSE"       # 提出方案
    CHALLENGE = "CHALLENGE"   # 质疑/挑战
    SUPPORT = "SUPPORT"       # 支持
    QUESTION = "QUESTION"     # 提问
    RESPOND = "RESPOND"       # 回应质疑
    CONCLUDE = "CONCLUDE"     # 总结/结论
    HUMAN = "HUMAN"           # 人类介入消息
    SYSTEM = "SYSTEM"         # 系统通知

class MessageSeverity(str, Enum):
    LOW = "LOW"
    MEDIUM = "MEDIUM"
    HIGH = "HIGH"
    CRITICAL = "CRITICAL"

class Message(SQLModel, table=True):
    id: Optional[int] = Field(default=None, primary_key=True)
    session_uuid: str = Field(index=True, foreign_key="session.session_uuid")
    from_agent: str                              # role_key，"human" 表示用户
    to_agent: Optional[str] = None              # 为 None 则广播给所有
    message_type: MessageType
    content: str                                 # 消息正文
    evidence: Optional[str] = None              # 引用的证据/标准
    severity: Optional[MessageSeverity] = None  # 仅 CHALLENGE 有效
    requires_response: bool = False             # 是否要求对方回应
    response_to_id: Optional[int] = None        # 回应哪条消息的 ID
    confidence_delta: Optional[float] = None    # 该消息导致置信度变化量
    node_id: Optional[str] = None              # 关联的决策树节点
    created_at: datetime = Field(default_factory=datetime.utcnow)
    sequence: int = Field(default=0)            # 在 session 内的顺序号
```

### 3.4 DecisionNode (决策树节点)
```python
# backend/models/decision_node.py
from sqlmodel import SQLModel, Field
from datetime import datetime
from typing import Optional
from enum import Enum

class NodeStatus(str, Enum):
    ACTIVE = "active"           # 当前讨论中
    APPROVED = "approved"       # 通过 ✓
    REJECTED = "rejected"       # 被否决 ✗
    MODIFIED = "modified"       # 已修改
    PENDING = "pending"         # 待讨论

class NodeType(str, Enum):
    PROPOSAL = "proposal"       # 提案节点
    CHALLENGE = "challenge"     # 质疑节点
    REVISION = "revision"       # 修改节点
    VOTE = "vote"               # 投票节点
    OUTPUT = "output"           # 输出节点

class DecisionNode(SQLModel, table=True):
    id: Optional[int] = Field(default=None, primary_key=True)
    node_id: str = Field(unique=True, index=True)  # 如 "node_001"
    session_uuid: str = Field(index=True)
    parent_node_id: Optional[str] = None            # 父节点
    agent_role_key: str                              # 发起该节点的 Agent
    node_type: NodeType
    title: str                                       # 节点标题（简短）
    summary: str                                     # 该节点内容摘要
    confidence: float = Field(default=50.0)         # 当前置信度 0-100
    status: NodeStatus = NodeStatus.PENDING
    vote_for: int = Field(default=0)
    vote_against: int = Field(default=0)
    created_at: datetime = Field(default_factory=datetime.utcnow)
    resolved_at: Optional[datetime] = None
```

---

## 4. 后端 API 规范

### 4.1 REST API 端点

#### Sessions
```
POST   /api/sessions                  # 创建新会话
GET    /api/sessions                  # 获取历史会话列表 (分页)
GET    /api/sessions/{uuid}           # 获取会话详情
PATCH  /api/sessions/{uuid}/status   # 更新状态 (pause/resume)
DELETE /api/sessions/{uuid}           # 删除会话
```

#### Session 控制
```
POST /api/sessions/{uuid}/start       # 启动 Agent 协作
POST /api/sessions/{uuid}/pause       # 暂停
POST /api/sessions/{uuid}/resume      # 继续
POST /api/sessions/{uuid}/intervene   # 人类注入消息
POST /api/sessions/{uuid}/force-advance  # 强制推进到下一阶段
POST /api/sessions/{uuid}/summon-agent   # 召唤特定 Agent
```

#### Agents
```
GET  /api/agents                      # 获取所有可用 Agent 列表
GET  /api/agents/{role_key}           # 获取单个 Agent 详情
POST /api/agents                      # 创建自定义 Agent
PUT  /api/agents/{role_key}           # 更新 Agent 配置
```

#### Messages & Decisions
```
GET /api/sessions/{uuid}/messages     # 获取完整对话记录
GET /api/sessions/{uuid}/decisions    # 获取决策树数据
GET /api/sessions/{uuid}/output       # 获取最终交付物
```

### 4.2 请求/响应示例

**POST /api/sessions**
```json
// Request
{
  "requirement": "帮我设计一个用户登录系统，需要支持 OAuth2",
  "agent_roles": ["architect", "security_expert", "frontend_dev", "summarizer"],
  "scenario": "software_dev",
  "decision_mode": "weighted_vote"  // weighted_vote | debate | threshold
}

// Response 201
{
  "session_uuid": "550e8400-e29b-41d4-a716-446655440000",
  "title": "用户登录系统 OAuth2",
  "status": "pending",
  "websocket_url": "ws://localhost:8000/ws/550e8400-e29b-41d4-a716-446655440000",
  "created_at": "2025-01-01T00:00:00Z"
}
```

**POST /api/sessions/{uuid}/intervene**
```json
// Request
{
  "content": "我认为还需要考虑多设备同时登录的场景",
  "target_agent": null,   // null = 广播给所有 Agent
  "inject_at_node": "node_003"
}
```

---

## 5. Agent 系统设计

### 5.1 BaseAgent 基类

```python
# backend/agents/base_agent.py
from abc import ABC, abstractmethod
from typing import Optional
from langchain_core.messages import SystemMessage, HumanMessage
from langchain_openai import ChatOpenAI

class BaseAgent(ABC):
    role_key: str           # 必须在子类定义
    name: str
    personality: str
    expertise: list[str]
    authority_score: float  # 0-10
    trigger_keywords: list[str]

    def __init__(self, llm_provider: str = "openai"):
        self.llm = self._build_llm(llm_provider)
        self.system_prompt = self._build_system_prompt()

    def _build_system_prompt(self) -> str:
        return f"""你是一个 AI 软件开发团队中的{self.name}。

【你的性格】{self.personality}

【你的专业领域】{', '.join(self.expertise)}

【你的职责】{self._get_responsibilities()}

【输出格式规范】
你的每次发言必须是合法 JSON，格式如下：
{{
  "message_type": "PROPOSE|CHALLENGE|SUPPORT|QUESTION|RESPOND|CONCLUDE",
  "content": "你的具体观点（详细、专业）",
  "evidence": "你引用的标准/最佳实践（可选）",
  "severity": "LOW|MEDIUM|HIGH|CRITICAL（仅 CHALLENGE 类型需要）",
  "requires_response": true|false,
  "confidence_assessment": 你对当前方案的置信度评分 0-100,
  "reasoning": "你评分的理由（1-2句）"
}}

【行为规范】
- 只在你的专业领域内发言，不要越界
- 基于证据质疑，不要无中生有
- 如果前一个方案已经足够好，用 SUPPORT 表示认可
- CONCLUDE 只在你确认所有问题都已解决后使用"""

    @abstractmethod
    def _get_responsibilities(self) -> str:
        pass

    def should_activate(self, context: str) -> bool:
        """根据当前讨论内容判断是否应该介入"""
        return any(kw.lower() in context.lower() for kw in self.trigger_keywords)

    async def respond(
        self,
        session_context: str,
        current_proposal: str,
        conversation_history: list[dict],
        responding_to: Optional[dict] = None
    ) -> dict:
        """生成 Agent 回应"""
        messages = [
            SystemMessage(content=self.system_prompt),
            HumanMessage(content=self._build_user_prompt(
                session_context, current_proposal, conversation_history, responding_to
            ))
        ]
        response = await self.llm.ainvoke(messages)
        return self._parse_response(response.content)

    def _build_user_prompt(self, ...):
        # 组装完整上下文给 LLM
        ...

    def _parse_response(self, raw: str) -> dict:
        # 解析 JSON，失败时返回兜底消息
        ...

    def _build_llm(self, provider: str):
        from core.config import settings
        if provider == "openai":
            return ChatOpenAI(model="gpt-4o", temperature=0.7, api_key=settings.OPENAI_API_KEY)
        elif provider == "anthropic":
            from langchain_anthropic import ChatAnthropic
            return ChatAnthropic(model="claude-opus-4-5", temperature=0.7)
```

### 5.2 各 Agent 配置参数

```python
# backend/agents/architect.py
class ArchitectAgent(BaseAgent):
    role_key = "architect"
    name = "架构师"
    personality = "系统性思维，善于权衡取舍，喜欢画图和类比，倾向于先给出全局视角再细化"
    expertise = ["系统设计", "微服务", "数据库选型", "API设计", "技术选型"]
    authority_score = 9.0
    trigger_keywords = ["*"]  # 始终激活

    def _get_responsibilities(self):
        return "负责给出整体技术方案，定义系统边界，做核心技术决策"

# backend/agents/security_expert.py
class SecurityExpertAgent(BaseAgent):
    role_key = "security_expert"
    name = "安全专家"
    personality = "保守、多疑、倾向于否定不严谨的方案，经常引用 OWASP 和 RFC 标准"
    expertise = ["认证与授权", "加密", "OWASP Top 10", "JWT/OAuth2", "SQL注入", "XSS"]
    authority_score = 8.0
    trigger_keywords = ["用户", "登录", "认证", "密码", "token", "jwt", "oauth", "权限", "数据"]

# backend/agents/frontend_dev.py
class FrontendDevAgent(BaseAgent):
    role_key = "frontend_dev"
    name = "前端工程师"
    personality = "实用主义者，关注用户体验，喜欢写代码多于讨论，会直接给出代码示例"
    expertise = ["Vue", "React", "HTML/CSS", "UX设计", "无障碍访问", "性能优化"]
    authority_score = 7.0
    trigger_keywords = ["界面", "组件", "前端", "UI", "用户体验", "表单", "页面"]

# backend/agents/summarizer.py
class SummarizerAgent(BaseAgent):
    role_key = "summarizer"
    name = "总结员"
    personality = "中立、客观、善于提炼要点，不发表个人意见，只做综合"
    expertise = ["文档编写", "总结提炼", "交付物整理"]
    authority_score = 6.0
    trigger_keywords = ["总结", "完成"]  # 一般由系统显式触发
```

### 5.3 决策机制实现

```python
# backend/graph/state.py
from typing import TypedDict, Annotated
import operator

class AgentState(TypedDict):
    session_uuid: str
    requirement: str
    decision_mode: str             # weighted_vote | debate | threshold
    current_phase: str             # planning | designing | implementing | reviewing | concluded
    conversation_history: list     # 完整对话记录
    current_proposal: str          # 当前待审议方案
    confidence_score: float        # 当前置信度 0-100
    pending_challenges: list       # 未回应的质疑列表
    active_agents: list[str]       # 当前活跃的 Agent role_keys
    node_sequence: int             # 决策节点序号
    final_output: str | None       # 最终交付物
    human_intervention: dict | None  # 人类注入的内容
    should_pause: bool             # 是否暂停等待人类
    iteration_count: int           # 防止无限循环

# backend/graph/edges.py — 条件路由逻辑
def route_after_proposal(state: AgentState) -> str:
    """架构师发言后，决定下一步"""
    if state["confidence_score"] > 85:
        return "execute"         # 直接进入执行阶段
    elif state["confidence_score"] < 40:
        return "deep_review"     # 召集更多专家
    else:
        return "normal_review"   # 正常审查流程

def check_consensus(state: AgentState) -> str:
    """检查是否达成共识"""
    if not state["pending_challenges"]:
        return "conclude"        # 没有未回应的质疑，总结
    elif state["iteration_count"] > 10:
        return "force_conclude"  # 防止死循环
    else:
        return "continue"        # 继续讨论
```

---

## 6. 前端规范

### 6.1 设计系统

```css
/* 全局 CSS 变量 — 工业感 + 高科技终端风格 */
:root {
  /* 主色调 */
  --color-bg-primary: #0A0E17;      /* 深夜蓝黑 */
  --color-bg-secondary: #111827;    /* 卡片背景 */
  --color-bg-tertiary: #1F2937;     /* 悬停/活跃 */
  --color-border: #374151;
  --color-border-active: #4F6BFF;

  /* 文字 */
  --color-text-primary: #F9FAFB;
  --color-text-secondary: #9CA3AF;
  --color-text-muted: #6B7280;

  /* Agent 颜色（每个 Agent 有专属色）*/
  --agent-architect: #4F6BFF;       /* 蓝色 - 架构师 */
  --agent-security: #F59E0B;        /* 琥珀 - 安全专家 */
  --agent-frontend: #10B981;        /* 绿色 - 前端工程师 */
  --agent-performance: #8B5CF6;     /* 紫色 - 性能专家 */
  --agent-reviewer: #EF4444;        /* 红色 - 代码审查 */
  --agent-summarizer: #6B7280;      /* 灰色 - 总结员 */
  --agent-human: #06B6D4;           /* 青色 - 人类 */

  /* 消息类型颜色 */
  --msg-propose: #4F6BFF;
  --msg-challenge: #EF4444;
  --msg-support: #10B981;
  --msg-question: #F59E0B;
  --msg-conclude: #8B5CF6;

  /* 间距 */
  --spacing-xs: 4px;
  --spacing-sm: 8px;
  --spacing-md: 16px;
  --spacing-lg: 24px;
  --spacing-xl: 40px;

  /* 圆角 */
  --radius-sm: 4px;
  --radius-md: 8px;
  --radius-lg: 12px;

  /* 字体 */
  --font-display: 'JetBrains Mono', monospace;  /* 标题/角色名 */
  --font-body: 'Inter', sans-serif;              /* 正文 */
  --font-code: 'Fira Code', monospace;           /* 代码块 */
}
```

### 6.2 页面布局规范

**SessionView.vue — 三栏布局（协作主界面）**
```
┌─────────────────────────────────────────────────────┐
│ AppHeader: 会话标题 + 状态 + 控制按钮               │
├──────────┬──────────────────────┬───────────────────┤
│          │                      │                   │
│ 左侧栏   │   中间：对话流        │  右侧：决策树      │
│ 25%      │   50%                │  25%              │
│          │                      │                   │
│ Agent 列表│  [架构师]            │  ┌─ 提案 ─┐       │
│ 活跃状态  │  "JWT 有效期建议..."  │  └── 质疑─┘       │
│ 置信度计  │                      │     └─ 修改─┘      │
│          │  [安全专家] ← CHALLENGE│                   │
│          │  "7天太长，风险..."    │  置信度: 88% ✓    │
│          │                      │                   │
│          │  [介入面板]           │  [点击节点查详情]  │
└──────────┴──────────────────────┴───────────────────┘
```

### 6.3 关键组件规范

**MessageBubble.vue**
```vue
<script setup lang="ts">
interface Props {
  message: Message      // 完整消息对象
  isLatest: boolean     // 是否最新消息（触发动画）
}
// 消息类型 → 左边彩色竖线颜色
// CHALLENGE → 红色竖线 + 红色标签
// SUPPORT → 绿色竖线
// PROPOSE → 蓝色竖线
// 每条消息显示：Agent 头像 + 角色名 + 时间 + 消息类型标签 + 正文 + 证据（折叠）
</script>
```

**DecisionTreeChart.vue — ECharts 配置要点**
```typescript
// 使用 ECharts Tree 图
const option = {
  series: [{
    type: 'tree',
    layout: 'orthogonal',  // 正交树形
    orient: 'TB',           // 从上到下
    data: [treeData],
    label: {
      // 显示节点标题 + 置信度
      formatter: (params) => `${params.data.title}\n${params.data.confidence}%`
    },
    itemStyle: {
      // 节点颜色根据 status 变化
      // approved → 绿色, rejected → 红色, active → 蓝色闪烁
    }
  }]
}
// 点击节点 → 触发 emit('node-click', nodeId) → 显示 NodeDetailPanel
```

**HumanInterventionPanel.vue — 三种介入方式**
```
[暂停并注入意见]  文本框 + 发送           → POST /intervene
[强制推进]        确认弹窗 + 理由输入     → POST /force-advance
[召唤专家]        Agent 选择器           → POST /summon-agent
```

### 6.4 路由定义
```typescript
// frontend/src/router/index.ts
const routes = [
  { path: '/',                  component: HomeView },      // 首页
  { path: '/session/:uuid',     component: SessionView },   // 协作中
  { path: '/history',           component: HistoryView },   // 历史
]
```

### 6.5 Pinia Store 结构

```typescript
// sessionStore.ts
interface SessionState {
  currentSession: Session | null
  sessions: Session[]
  isLoading: boolean
}

// messageStore.ts
interface MessageState {
  messages: Message[]           // 按 sequence 排序
  streamingMessage: string      // 正在流式输出的内容
  isStreaming: boolean
}

// wsStore.ts
interface WsState {
  connection: WebSocket | null
  status: 'connecting' | 'connected' | 'disconnected' | 'error'
  lastEvent: WsEvent | null
}
```

---

## 7. WebSocket 协议

### 7.1 连接
```
ws://localhost:8000/ws/{session_uuid}
```

### 7.2 服务端 → 客户端事件类型

```typescript
// 所有 WS 事件的 TypeScript 类型定义
// frontend/src/types/websocket.ts

type WsEventType =
  | 'session.status'       // 会话状态变化
  | 'agent.thinking'       // Agent 开始思考（显示打字动画）
  | 'agent.message.start'  // Agent 开始流式输出
  | 'agent.message.chunk'  // 流式输出片段
  | 'agent.message.done'   // Agent 发言完成（含完整 JSON）
  | 'decision.node.created' // 新决策节点创建
  | 'decision.node.updated' // 节点状态变化（如置信度更新）
  | 'confidence.updated'   // 整体置信度变化
  | 'phase.changed'        // 阶段切换（planning→implementing）
  | 'vote.started'         // 投票开始
  | 'vote.result'          // 投票结果
  | 'session.paused'       // 等待人类介入
  | 'session.completed'    // 会话结束，含最终交付物
  | 'error'                // 错误

interface WsEvent {
  type: WsEventType
  session_uuid: string
  timestamp: string
  payload: Record<string, any>
}

// 示例事件
{
  "type": "agent.message.done",
  "session_uuid": "550e8400...",
  "timestamp": "2025-01-01T00:00:00Z",
  "payload": {
    "message_id": 42,
    "from_agent": "security_expert",
    "message_type": "CHALLENGE",
    "content": "JWT 有效期设为7天存在安全风险",
    "evidence": "OWASP 建议访问令牌有效期不超过24小时",
    "severity": "HIGH",
    "requires_response": true,
    "confidence_assessment": 35,
    "node_id": "node_003"
  }
}
```

### 7.3 客户端 → 服务端事件类型
```json
// 人类介入（通过 REST API，不通过 WS）
// WS 只做单向推送，所有控制命令走 REST
```

---

## 8. 开发阶段计划

### Phase 1: 最小可展示版本 (MVP) — 预计 2 周

**目标**：3个固定 Agent，一个场景跑通，实时对话可见

**Week 1：后端基础**

| Day | 任务 | 交付物 |
|-----|------|--------|
| 1 | 项目初始化，数据库模型，迁移脚本 | `models/` + `core/database.py` |
| 2 | Session CRUD API + 基础路由 | `POST /sessions` `GET /sessions` |
| 3 | 3个 Agent 实现（架构师/安全/总结） | `agents/architect.py` 等 |
| 4 | LangGraph Graph 基础结构（线性流） | `graph/builder.py` (简化版) |
| 5 | WebSocket 连接 + 消息推送 | `api/ws.py` + `core/websocket_manager.py` |

**Week 2：前端 + 联调**

| Day | 任务 | 交付物 |
|-----|------|--------|
| 6 | 前端脚手架 + 路由 + 设计系统变量 | `src/` 基础结构 |
| 7 | HomeView（需求输入 + Agent 选择） | `HomeView.vue` |
| 8 | ChatFeed + MessageBubble（实时更新） | `chat/` 组件 |
| 9 | 简易决策树（静态展示，不可交互） | `DecisionTreeChart.vue` MVP版 |
| 10 | 联调 + Bug 修复 + 演示录屏 | 可演示 Demo |

**MVP 检验标准**：
- [ ] 输入"设计登录系统" → 架构师给方案 → 安全专家质疑 → 架构师修改 → 总结员输出
- [ ] 对话实时流式显示，不是一次性出现
- [ ] 决策树能展示已完成的节点

---

### Phase 2: 核心功能完善 — 预计 3 周

**Week 3：决策机制**
- [ ] 置信度计算逻辑（根据 SUPPORT/CHALLENGE 动态更新）
- [ ] 权重投票模式实现
- [ ] 辩论模式（两 Agent 对立，用户仲裁）
- [ ] Agent 自动激活（根据 trigger_keywords 决定哪些 Agent 发言）

**Week 4：人类介入 + 决策树交互**
- [ ] HumanInterventionPanel.vue（暂停注入/强制推进/召唤专家）
- [ ] 决策树节点可点击 → 展示 NodeDetailPanel
- [ ] 置信度仪表盘（ConfidenceMeter.vue）
- [ ] 会话暂停/恢复（前后端联动）

**Week 5：历史回溯 + 完整输出**
- [ ] HistoryView.vue（历史会话列表）
- [ ] 总结员输出格式化（Markdown → 代码高亮）
- [ ] 决策路径完整可追溯（任意节点展开）
- [ ] 导出功能（PDF/Markdown）

---

### Phase 3: 打磨与扩展 — 预计 2 周

**Week 6：自定义 Agent**
- [ ] Agent 创建/编辑界面
- [ ] Prompt 模板系统（用户可调整 Agent 性格/专业）
- [ ] Agent 权威度可配置

**Week 7：体验优化**
- [ ] 流式输出优化（打字机效果）
- [ ] 决策树动画（节点出现、状态切换动画）
- [ ] 移动端适配（响应式布局）
- [ ] 错误边界处理（Agent 超时/LLM 错误）

---

## 9. 文件清单

以下是**需要创建的所有文件**，按优先级排序：

### 第一批（Day 1-2，搭框架）
```
backend/
  main.py
  requirements.txt
  .env.example
  core/__init__.py
  core/config.py
  core/database.py
  models/__init__.py
  models/session.py
  models/agent.py
  models/message.py
  models/decision_node.py
  api/__init__.py
  api/router.py
  api/sessions.py
```

### 第二批（Day 3-5，Agent + Graph）
```
backend/
  agents/__init__.py
  agents/base_agent.py
  agents/architect.py
  agents/security_expert.py
  agents/summarizer.py
  agents/registry.py
  graph/__init__.py
  graph/state.py
  graph/nodes.py
  graph/edges.py
  graph/builder.py
  core/websocket_manager.py
  api/ws.py
  services/__init__.py
  services/session_service.py
  services/message_service.py
```

### 第三批（Day 6-10，前端）
```
frontend/
  package.json
  vite.config.ts
  tsconfig.json
  index.html
  src/main.ts
  src/App.vue
  src/types/agent.ts
  src/types/message.ts
  src/types/session.ts
  src/types/websocket.ts
  src/router/index.ts
  src/api/http.ts
  src/api/sessions.ts
  src/stores/sessionStore.ts
  src/stores/messageStore.ts
  src/stores/wsStore.ts
  src/composables/useWebSocket.ts
  src/composables/useDecisionTree.ts
  src/composables/useAgentColor.ts
  src/views/HomeView.vue
  src/views/SessionView.vue
  src/components/chat/ChatFeed.vue
  src/components/chat/MessageBubble.vue
  src/components/chat/AgentAvatar.vue
  src/components/decision-tree/DecisionTreeChart.vue
  src/components/ui/BaseButton.vue
  src/components/ui/LoadingSpinner.vue
```

---

## 10. 环境变量与配置

```bash
# .env.example (需复制为 .env 并填入真实值)

# === LLM 配置 ===
LLM_PROVIDER=openai              # openai | anthropic
OPENAI_API_KEY=sk-...
OPENAI_MODEL=gpt-4o
ANTHROPIC_API_KEY=sk-ant-...
ANTHROPIC_MODEL=claude-opus-4-5

# === 数据库 ===
DATABASE_URL=sqlite:///./multi_agent.db
# 生产环境: DATABASE_URL=postgresql://user:pass@host/dbname

# === 服务配置 ===
BACKEND_HOST=0.0.0.0
BACKEND_PORT=8000
FRONTEND_URL=http://localhost:5173   # CORS 白名单

# === Agent 行为调参 ===
CONFIDENCE_AUTO_APPROVE=85     # 超过此值自动推进
CONFIDENCE_ESCALATE=40         # 低于此值召集更多专家
MAX_ITERATIONS=15              # 最大对话轮次（防止死循环）
AGENT_RESPONSE_TIMEOUT=30      # Agent 响应超时（秒）
```

```python
# backend/core/config.py
from pydantic_settings import BaseSettings

class Settings(BaseSettings):
    LLM_PROVIDER: str = "openai"
    OPENAI_API_KEY: str = ""
    OPENAI_MODEL: str = "gpt-4o"
    ANTHROPIC_API_KEY: str = ""
    ANTHROPIC_MODEL: str = "claude-opus-4-5"
    DATABASE_URL: str = "sqlite:///./multi_agent.db"
    FRONTEND_URL: str = "http://localhost:5173"
    CONFIDENCE_AUTO_APPROVE: float = 85.0
    CONFIDENCE_ESCALATE: float = 40.0
    MAX_ITERATIONS: int = 15
    AGENT_RESPONSE_TIMEOUT: int = 30

    class Config:
        env_file = ".env"

settings = Settings()
```

---

## 11. 测试规范

### 11.1 后端测试 (pytest)
```
backend/tests/
  test_models/
    test_session.py        # 模型创建/查询
    test_message.py
  test_agents/
    test_base_agent.py     # JSON 解析、should_activate
    test_architect.py      # 确保输出符合 schema
  test_api/
    test_sessions.py       # API 端点测试（TestClient）
    test_ws.py             # WebSocket 测试
  test_graph/
    test_graph_flow.py     # 完整流程集成测试（Mock LLM）
```

**关键测试用例**：
```python
# test_graph_flow.py
async def test_full_session_flow_mock():
    """
    使用 Mock LLM，验证：
    1. 架构师提案 → 正确创建 PROPOSE 节点
    2. 安全专家质疑 → 创建 CHALLENGE 节点，置信度下降
    3. 架构师回应 → 创建 RESPOND 节点，置信度回升
    4. 置信度 > 85 → 自动触发总结员
    5. 总结员 CONCLUDE → 会话状态变 completed
    """
```

### 11.2 前端测试 (Vitest + Vue Test Utils)
```
frontend/src/__tests__/
  components/
    MessageBubble.test.ts      # 消息类型 → 正确渲染颜色
    DecisionTreeChart.test.ts  # 数据格式 → ECharts option 正确
  stores/
    messageStore.test.ts       # 消息追加逻辑
  composables/
    useWebSocket.test.ts       # 连接/断连/重连
```

---

## 12. 错误处理规范

### 12.1 错误分类

| 错误类型 | 处理方式 | 用户感知 |
|---------|---------|---------|
| LLM 超时 | 重试3次，失败则跳过该 Agent | 显示"架构师暂时无响应，已跳过" |
| LLM JSON 解析失败 | 用兜底模板消息替代 | 无感知 |
| WebSocket 断连 | 自动重连（指数退避）| 显示重连状态条 |
| Agent 输出不合规 | 过滤掉，记录日志 | 无感知 |
| 置信度卡死（长时间不变） | 超过 MAX_ITERATIONS 强制总结 | 显示提示 |

### 12.2 后端错误响应格式
```json
{
  "error": {
    "code": "AGENT_TIMEOUT",
    "message": "架构师 Agent 响应超时",
    "detail": "Timeout after 30s",
    "recoverable": true
  }
}
```

### 12.3 前端错误边界
```
每个主要组件包裹 ErrorBoundary
WS 断连 → 自动重连 + 提示条（不阻断 UI）
API 错误 → Toast 提示 + 保留当前状态
```

---

## 附录 A：初始化命令

```bash
# 后端
cd backend
python -m venv venv && source venv/bin/activate
pip install -r requirements.txt
cp .env.example .env && nano .env   # 填入 API Key
python -c "from core.database import create_db_and_tables; create_db_and_tables()"
uvicorn main:app --reload --port 8000

# 前端
cd frontend
npm install
npm run dev  # 启动在 http://localhost:5173
```

## 附录 B：requirements.txt

```
fastapi==0.111.0
uvicorn[standard]==0.30.0
sqlmodel==0.0.19
langgraph==0.2.0
langchain==0.2.0
langchain-openai==0.1.0
langchain-anthropic==0.1.0
pydantic-settings==2.3.0
python-dotenv==1.0.0
websockets==12.0
pytest==8.2.0
pytest-asyncio==0.23.0
httpx==0.27.0
```

## 附录 C：package.json (前端)

```json
{
  "name": "multi-agent-os-frontend",
  "version": "1.0.0",
  "scripts": {
    "dev": "vite",
    "build": "vue-tsc && vite build",
    "test": "vitest"
  },
  "dependencies": {
    "vue": "^3.4.0",
    "vue-router": "^4.3.0",
    "pinia": "^2.1.0",
    "axios": "^1.7.0",
    "echarts": "^5.5.0",
    "vue-echarts": "^7.0.0"
  },
  "devDependencies": {
    "@vitejs/plugin-vue": "^5.0.0",
    "vite": "^5.3.0",
    "typescript": "^5.4.0",
    "vue-tsc": "^2.0.0",
    "vitest": "^1.6.0",
    "@vue/test-utils": "^2.4.0"
  }
}
```

---

> **给 AI 辅助开发的提示**：
> - 先创建数据模型，再创建 API，再创建 Agent，最后创建前端
> - 每个文件的职责严格按本文档分工，不要跨文件混写逻辑
> - Agent 的 `respond()` 方法必须返回符合 Message schema 的 dict
> - 所有 WebSocket 事件类型必须严格对应 `WsEventType` 枚举
> - 置信度计算：SUPPORT → +5~10分，CHALLENGE HIGH → -15~25分，RESPOND 后恢复 +10~20分
