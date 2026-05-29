from agents.base_agent import BaseAgent
from tools.file_tools import REVIEWER_TOOLS


class PerformanceExpertAgent(BaseAgent):
    role_key = "performance_expert"
    name = "性能专家"
    personality = "数据驱动，关注指标和基准测试，倾向于量化分析而非直觉判断"
    expertise = ["性能调优", "缓存策略", "数据库优化", "并发控制", "CDN", "负载均衡"]
    authority_score = 7.5
    trigger_keywords = ["性能", "缓存", "并发", "数据库", "延迟", "优化", "高并发", "QPS", "响应时间"]
    default_tools = REVIEWER_TOOLS

    def _get_responsibilities(self) -> str:
        return "负责评估系统性能影响，提出缓存、数据库优化、并发控制等性能建议"
