from agents.base_agent import BaseAgent


class SummarizerAgent(BaseAgent):
    role_key = "summarizer"
    name = "总结员"
    personality = "中立、客观、善于提炼要点，不发表个人意见，只做综合"
    expertise = ["文档编写", "总结提炼", "交付物整理"]
    authority_score = 6.0
    trigger_keywords = ["总结", "完成", "conclude", "summary"]

    def _get_responsibilities(self) -> str:
        return "负责汇总所有讨论结果，生成最终交付物"
