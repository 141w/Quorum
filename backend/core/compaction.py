"""
Compaction — 上下文压缩。移植自 pi compaction/compaction.ts。

当消息 token 数超过模型 context window 的阈值时，
用 LLM 将旧消息压缩为摘要，保留最近 N 条消息。
"""

import json
import logging
from dataclasses import dataclass
from typing import Callable, Optional

logger = logging.getLogger(__name__)

# 默认阈值：context window 的 75%
COMPACTION_THRESHOLD = 0.75
# 保留最近 N 条消息不压缩
KEEP_RECENT = 10
# 估算每 token 约 4 字符（中英文混合）
CHARS_PER_TOKEN = 3.5


@dataclass
class CompactionResult:
    summary: str
    messages_removed: int
    tokens_before: int
    tokens_after: int
    first_kept_entry_id: str


def estimate_tokens(text: str) -> int:
    """粗略估算 token 数。"""
    return max(1, int(len(text) / CHARS_PER_TOKEN))


def estimate_context_tokens(messages: list[dict]) -> int:
    """估算消息列表的总 token 数。"""
    total = 0
    for msg in messages:
        content = msg.get("content", "")
        if isinstance(content, str):
            total += estimate_tokens(content)
        # tool_calls 也消耗 token
        if "tool_calls" in msg:
            total += estimate_tokens(json.dumps(msg["tool_calls"], ensure_ascii=False))
    return total


def should_compact(
    messages: list[dict],
    model_context_limit: int = 128000,
) -> bool:
    """判断是否需要压缩。"""
    total_tokens = estimate_context_tokens(messages)
    threshold = int(model_context_limit * COMPACTION_THRESHOLD)
    return total_tokens > threshold


async def compact(
    messages: list[dict],
    llm_caller: Callable,
    model_context_limit: int = 128000,
) -> CompactionResult:
    """
    压缩消息历史。

    将旧消息（除最近 KEEP_RECENT 条）压缩为一条摘要消息。

    llm_caller: async (messages: list[dict]) -> str
        接收 OpenAI 格式的消息列表，返回 LLM 的文本回复。
    """
    if len(messages) <= KEEP_RECENT:
        return CompactionResult(
            summary="",
            messages_removed=0,
            tokens_before=estimate_context_tokens(messages),
            tokens_after=estimate_context_tokens(messages),
            first_kept_entry_id="",
        )

    tokens_before = estimate_context_tokens(messages)

    old_messages = messages[:-KEEP_RECENT]
    recent_messages = messages[-KEEP_RECENT:]

    # 构建压缩 prompt
    old_text = "\n".join(
        f"[{m.get('role', 'unknown')}]: {m.get('content', '')}"
        for m in old_messages
        if m.get("content")
    )

    compress_prompt = [
        {
            "role": "system",
            "content": (
                "You are a context compressor. Summarize the following conversation history "
                "into a concise but complete summary. Preserve all key decisions, technical details, "
                "file changes, and action items. The summary will replace the old messages in the "
                "conversation context, so it must contain everything needed to continue the conversation."
            ),
        },
        {
            "role": "user",
            "content": f"Summarize this conversation:\n\n{old_text}",
        },
    ]

    try:
        summary = await llm_caller(compress_prompt)
    except Exception as e:
        logger.error(f"Compaction LLM call failed: {e}")
        # 降级：简单截断
        summary = f"[Context compacted - {len(old_messages)} messages removed due to context limit]"

    tokens_after = estimate_context_tokens(recent_messages) + estimate_tokens(summary)

    return CompactionResult(
        summary=summary,
        messages_removed=len(old_messages),
        tokens_before=tokens_before,
        tokens_after=tokens_after,
        first_kept_entry_id=recent_messages[0].get("id", "") if recent_messages else "",
    )


def apply_compaction(messages: list[dict], result: CompactionResult) -> list[dict]:
    """将压缩结果应用到消息列表。"""
    if result.messages_removed == 0:
        return messages

    keep_recent = len(messages) - result.messages_removed
    recent = messages[-keep_recent:] if keep_recent > 0 else []

    summary_msg = {
        "role": "system",
        "content": f"[Compacted summary of {result.messages_removed} previous messages]\n\n{result.summary}",
    }

    return [summary_msg] + recent
