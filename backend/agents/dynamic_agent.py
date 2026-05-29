import json
from agents.base_agent import BaseAgent


class DynamicAgent(BaseAgent):
    """从数据库 AgentProfile 动态构建的 Agent，与内置 Agent 走完全相同的代码路径"""

    def __init__(self, profile):
        self.role_key = profile.role_key
        self.name = profile.name
        self.personality = profile.personality
        self.expertise = json.loads(profile.expertise_json) if isinstance(profile.expertise_json, str) else profile.expertise_json or []
        self.authority_score = profile.authority_score
        self.trigger_keywords = json.loads(profile.trigger_keywords_json) if isinstance(profile.trigger_keywords_json, str) else profile.trigger_keywords_json or []
        self.model_slot = getattr(profile, 'model_slot', 'primary')
        # 使用 profile 中的颜色和图标（前端使用）
        self.color_hex = profile.color_hex
        self.icon = profile.icon
        super().__init__()

    def _get_responsibilities(self) -> str:
        return getattr(self, '_custom_responsibilities', None) or f"根据{self.name}的专业领域{', '.join(self.expertise)}提供专业意见"
