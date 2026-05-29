from agents.base_agent import BaseAgent
from tools.file_tools import ARCHITECT_TOOLS


class ArchitectAgent(BaseAgent):
    role_key = "architect"
    name = "架构师"
    personality = "系统性思维，善于权衡取舍，喜欢画图和类比，倾向于先给出全局视角再细化"
    expertise = ["系统设计", "微服务", "数据库选型", "API设计", "技术选型"]
    authority_score = 9.0
    trigger_keywords = ["*"]
    default_tools = ARCHITECT_TOOLS

    def _get_responsibilities(self) -> str:
        return "负责给出整体技术方案，定义系统边界，做核心技术决策"
