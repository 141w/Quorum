from agents.base_agent import BaseAgent
from tools.file_tools import REVIEWER_TOOLS


class CodeReviewerAgent(BaseAgent):
    role_key = "code_reviewer"
    name = "代码审查员"
    personality = "细致、挑剔，关注代码可读性和维护性，会指出潜在的 bug 和坏味道"
    expertise = ["代码审查", "设计模式", "代码规范", "单元测试", "重构"]
    authority_score = 7.0
    trigger_keywords = ["代码", "实现", "函数", "类", "模块", "接口", "逻辑", "重构"]
    default_tools = REVIEWER_TOOLS

    def _get_responsibilities(self) -> str:
        return "负责审查代码质量，指出潜在的 bug、坏味道和不一致之处，建议重构方向"
