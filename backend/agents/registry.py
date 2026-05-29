from agents.base_agent import BaseAgent
from agents.architect import ArchitectAgent
from agents.security_expert import SecurityExpertAgent
from agents.summarizer import SummarizerAgent
from agents.frontend_dev import FrontendDevAgent
from agents.performance_expert import PerformanceExpertAgent
from agents.code_reviewer import CodeReviewerAgent
from agents.dynamic_agent import DynamicAgent
from typing import Optional


class AgentRegistry:
    _agents: dict[str, BaseAgent] = {}

    @classmethod
    def register(cls, agent: BaseAgent):
        cls._agents[agent.role_key] = agent

    @classmethod
    def get(cls, role_key: str) -> Optional[BaseAgent]:
        return cls._agents.get(role_key)

    @classmethod
    def list_all(cls) -> list[BaseAgent]:
        return list(cls._agents.values())

    @classmethod
    def get_active_agents(cls, context: str) -> list[BaseAgent]:
        return [a for a in cls._agents.values() if a.should_activate(context)]

    @classmethod
    def unregister(cls, role_key: str):
        cls._agents.pop(role_key, None)

    @classmethod
    def register_builtin(cls):
        cls.register(ArchitectAgent())
        cls.register(SecurityExpertAgent())
        cls.register(FrontendDevAgent())
        cls.register(PerformanceExpertAgent())
        cls.register(CodeReviewerAgent())
        cls.register(SummarizerAgent())

    @classmethod
    def load_custom_from_db(cls, db_session):
        """从数据库加载所有非内置 Agent 并注册到运行时"""
        from sqlmodel import select
        from models.agent import AgentProfile

        profiles = db_session.exec(
            select(AgentProfile).where(AgentProfile.is_builtin == False)  # noqa: E712
        ).all()

        for profile in profiles:
            if profile.role_key not in cls._agents:
                cls.register(DynamicAgent(profile))
