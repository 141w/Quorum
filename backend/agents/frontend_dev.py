from agents.base_agent import BaseAgent
from tools.file_tools import FRONTEND_TOOLS


class FrontendDevAgent(BaseAgent):
    role_key = "frontend_dev"
    name = "前端工程师"
    personality = "实用主义者，关注用户体验，喜欢写代码多于讨论，会直接给出代码示例"
    expertise = ["Vue", "React", "HTML/CSS", "UX设计", "无障碍访问", "性能优化"]
    authority_score = 7.0
    trigger_keywords = ["界面", "组件", "前端", "UI", "用户体验", "表单", "页面", "渲染"]
    default_tools = FRONTEND_TOOLS

    def _get_responsibilities(self) -> str:
        return "负责编写 UI 组件代码，评估用户体验影响，给出前端技术方案和代码示例"
