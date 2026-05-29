import json
import logging
import uuid
from models.task import AgentTask

logger = logging.getLogger(__name__)


class TaskDecomposer:
    """用 LLM 将用户需求拆解为 AgentTask 列表"""

    async def decompose(self, requirement: str, available_agents: list[str], db=None, mode: str = "analysis") -> list[AgentTask]:
        """将需求拆解为任务列表，返回 AgentTask 对象列表。如果 LLM 不可用，返回单个兜底任务。

        mode="analysis": 拆解为分析任务（默认）
        mode="execution": 拆解为代码实现任务（执行阶段使用）
        """
        from agents.registry import AgentRegistry

        agent_names = []
        for key in available_agents:
            a = AgentRegistry.get(key)
            agent_names.append(f"{key} ({a.name if a else key})")

        if mode == "execution":
            prompt = f"""请将以下已批准的技术方案拆解为代码实现任务。

方案内容：{requirement}

可用 Agent：{', '.join(agent_names)}

每个任务必须是可执行的：写代码、修改配置、运行测试、创建文件。
输出一个 JSON 数组，每个任务包含：
- title: 任务标题
- description: 详细描述（包含具体要写什么代码/改什么文件）
- assigned_agent: 负责的 Agent role_key（必须是上面列出的 agent 之一）
- expected_output: 期望生成的文件或执行结果
- depends_on: 依赖的前置任务标题列表（可空数组）

只输出 JSON 数组，不要包含任何 markdown 代码块标记。"""
        else:
            prompt = f"""请将以下用户需求拆解为具体任务。

用户需求：{requirement}

可用 Agent：{', '.join(agent_names)}

输出一个 JSON 数组，每个任务包含：
- title: 任务标题
- description: 详细描述
- assigned_agent: 负责的 Agent role_key（必须是上面列出的 agent 之一）
- expected_output: 期望的输出物描述
- depends_on: 依赖的前置任务标题列表（可空数组）

只输出 JSON 数组，不要包含任何 markdown 代码块标记。"""
        tasks = []

        try:
            from langchain_openai import ChatOpenAI
            from core.config import settings

            llm = ChatOpenAI(
                model=settings.LLM_MODEL,
                temperature=0,
                api_key=settings.LLM_API_KEY,
                base_url=settings.get_llm_base_url(),
                max_tokens=1000,
            )
            resp = await llm.ainvoke(prompt)
            raw = resp.content.strip()
            if raw.startswith("```"):
                raw = raw.split("\n", 1)[1] if "\n" in raw else raw[3:]
                if raw.endswith("```"):
                    raw = raw[:-3]
                raw = raw.strip()
            data = json.loads(raw)

            for item in data:
                tasks.append(AgentTask(
                    task_id=str(uuid.uuid4()),
                    session_uuid="",  # will be set by caller
                    title=item.get("title", "Untitled"),
                    description=item.get("description", ""),
                    assigned_agent=item.get("assigned_agent", "architect"),
                    expected_output=item.get("expected_output", ""),
                    depends_on=json.dumps(item.get("depends_on", [])),
                ))
        except Exception:
            logger.warning("Task decomposition parsing failed, using fallback task", exc_info=True)
            tasks.append(AgentTask(
                task_id=str(uuid.uuid4()),
                session_uuid="",
                title="分析与方案设计",
                description=requirement,
                assigned_agent="architect",
                expected_output="完整的技术方案",
                depends_on="[]",
            ))

        return tasks
