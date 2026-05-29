"""轻量记忆服务：关键词匹配检索 + LLM 经验提取。不需要向量库。"""

import json
import logging
from sqlmodel import Session, select

from models.memory import AgentMemory

logger = logging.getLogger(__name__)


class MemoryService:

    async def extract_and_save(self, session_uuid: str, db: Session):
        """会话完成后调用：用 fast model 提取经验并存库"""
        from core.config import settings
        if not settings.ENABLE_MEMORY:
            return

        from services.message_service import MessageService
        messages = MessageService().get_messages_by_session(db, session_uuid)
        if not messages:
            return

        summary = self._summarize_messages(messages)

        from langchain_openai import ChatOpenAI
        fast_llm = ChatOpenAI(
            model=settings.LLM_MODEL_FAST,
            temperature=0,
            api_key=settings.LLM_API_KEY,
            base_url=settings.get_llm_base_url(),
            max_tokens=500,
        )

        prompt = f"""从以下 AI Agent 协作对话中，提取 3-5 条未来可复用的经验。
只关注有价值的发现，不要总结显而易见的内容。

格式要求，返回 JSON 数组：
[
  {{
    "content": "一句话经验描述",
    "keywords": ["关键词1", "关键词2"],
    "scenario_type": "security|architecture|frontend|general",
    "confidence": 0.8
  }}
]

对话摘要：
{summary}"""

        try:
            resp = await fast_llm.ainvoke(prompt)
            raw = resp.content.strip()
            if raw.startswith("```"):
                raw = raw.split("\n", 1)[1] if "\n" in raw else raw[3:]
                if raw.endswith("```"):
                    raw = raw[:-3]
                raw = raw.strip()
            learnings = json.loads(raw)
        except Exception:
            logger.debug("Memory extraction failed", exc_info=True)
            return

        for item in learnings[:5]:
            if not isinstance(item, dict) or not item.get("content"):
                continue
            memory = AgentMemory(
                content=item["content"],
                keywords_json=json.dumps(item.get("keywords", []), ensure_ascii=False),
                scenario_type=item.get("scenario_type", "general"),
                confidence=item.get("confidence", 0.7),
                source_session=session_uuid,
            )
            db.add(memory)
        db.commit()
        logger.info(f"Saved {min(len(learnings), 5)} memories from session {session_uuid[:8]}")

    def get_relevant(self, requirement: str, db: Session, limit: int = 3) -> str:
        """新会话启动时：检索相关记忆注入上下文，用关键词匹配"""
        from core.config import settings
        if not settings.ENABLE_MEMORY:
            return ""

        all_memories = db.exec(
            select(AgentMemory)
            .order_by(AgentMemory.usage_count.desc(), AgentMemory.confidence.desc())
            .limit(30)
        ).all()

        if not all_memories:
            return ""

        req_lower = requirement.lower()
        matched = []
        for mem in all_memories:
            try:
                kws = mem.keywords
            except Exception:
                continue
            score = sum(1 for kw in kws if kw.lower() in req_lower)
            if score > 0:
                matched.append((score, mem))

        matched.sort(key=lambda x: -x[0])
        top = [m for _, m in matched[:limit]]

        if not top:
            return ""

        lines = [f"- {m.content}" for m in top]
        for m in top:
            m.usage_count += 1
        db.commit()

        return "【历史经验参考（来自过往会话）】\n" + "\n".join(lines)

    def _summarize_messages(self, messages: list) -> str:
        """把消息列表压缩成摘要文本"""
        lines = []
        for msg in messages[-20:]:
            from_agent = getattr(msg, 'from_agent', '?')
            msg_type = getattr(msg, 'message_type', '')
            content = getattr(msg, 'content', '')
            if hasattr(msg_type, 'value'):
                msg_type = msg_type.value
            lines.append(f"[{from_agent}][{msg_type}] {content[:200]}")
        return "\n".join(lines)


memory_service = MemoryService()
