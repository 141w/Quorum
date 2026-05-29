"""
Agent Runtime — pi 风格的事件驱动 Agent 循环。

替换 LangChain bind_tools + CrewAI 双层执行引擎，
统一为单层事件驱动循环：LLM streaming ? tool_call ? execute ? tool_result ? LLM ...
每个步骤通过 AsyncGenerator 实时推送事件。
"""

import asyncio
import json
import logging
import time
from dataclasses import dataclass, field
from enum import Enum
from typing import Any, AsyncGenerator, Callable, Literal, Optional

import httpx

from core.config import settings

logger = logging.getLogger(__name__)


# ============================================================================
# Event Types (pi agent-loop 风格)
# ============================================================================

class EventType(str, Enum):
    AGENT_START = "agent_start"
    TURN_START = "turn_start"
    MESSAGE_START = "message_start"
    MESSAGE_UPDATE = "message_update"
    MESSAGE_END = "message_end"
    TOOL_EXECUTION_START = "tool_execution_start"
    TOOL_EXECUTION_UPDATE = "tool_execution_update"
    TOOL_EXECUTION_END = "tool_execution_end"
    TURN_END = "turn_end"
    AGENT_END = "agent_end"


@dataclass
class AgentEvent:
    type: EventType
    data: dict = field(default_factory=dict)
    timestamp: float = field(default_factory=time.time)

    def to_dict(self) -> dict:
        return {
            "type": self.type.value,
            "timestamp": self.timestamp,
            **self.data,
        }


# ============================================================================
# Tool Definition (pi AgentTool 风格)
# ============================================================================

@dataclass
class ToolResult:
    content: str
    details: dict = field(default_factory=dict)
    is_error: bool = False
    terminate: bool = False  # True 时跳过后续 LLM 调用


@dataclass
class AgentTool:
    name: str
    label: str
    description: str
    parameters: dict  # JSON Schema
    execution_mode: Literal["parallel", "sequential"] = "parallel"
    _execute_fn: Any = field(default=None, repr=False)

    async def execute(
        self,
        tool_call_id: str,
        params: dict,
        signal: Optional[asyncio.Event] = None,
        on_update: Optional[Callable] = None,
    ) -> ToolResult:
        if self._execute_fn is None:
            return ToolResult(content=f"Tool {self.name} has no execute function", is_error=True)
        try:
            return await self._execute_fn(tool_call_id, params, signal, on_update)
        except Exception as e:
            logger.error(f"Tool {self.name} execution error: {e}")
            return ToolResult(content=str(e), is_error=True)

    def to_openai_schema(self) -> dict:
        return {
            "type": "function",
            "function": {
                "name": self.name,
                "description": self.description,
                "parameters": self.parameters,
            },
        }


# ============================================================================
# Message Types
# ============================================================================

@dataclass
class ToolCall:
    id: str
    name: str
    arguments: dict


@dataclass
class AgentMessage:
    role: Literal["system", "user", "assistant", "tool"]
    content: str = ""
    tool_calls: list[ToolCall] = field(default_factory=list)
    tool_call_id: str = ""
    name: str = ""
    timestamp: float = field(default_factory=time.time)

    def to_openai_dict(self) -> dict:
        if self.role == "system":
            return {"role": "system", "content": self.content}
        elif self.role == "user":
            return {"role": "user", "content": self.content}
        elif self.role == "assistant":
            d: dict[str, Any] = {"role": "assistant", "content": self.content or ""}
            if self.tool_calls:
                d["tool_calls"] = [
                    {
                        "id": tc.id,
                        "type": "function",
                        "function": {
                            "name": tc.name,
                            "arguments": json.dumps(tc.arguments, ensure_ascii=False),
                        },
                    }
                    for tc in self.tool_calls
                ]
            return d
        elif self.role == "tool":
            return {
                "role": "tool",
                "tool_call_id": self.tool_call_id,
                "content": self.content,
            }
        return {"role": self.role, "content": self.content}


# ============================================================================
# Agent Context & Config
# ============================================================================

@dataclass
class AgentContext:
    system_prompt: str = ""
    messages: list[AgentMessage] = field(default_factory=list)
    tools: list[AgentTool] = field(default_factory=list)


@dataclass
class AgentLoopConfig:
    model: str = ""
    temperature: float = 0.7
    max_tokens: int = 4096
    max_tool_rounds: int = 25
    tool_execution: Literal["parallel", "sequential"] = "parallel"
    api_key: str = ""
    base_url: str = ""
    timeout: float = 120.0


# ============================================================================
# Core Agent Loop (移植自 pi agent-loop.ts)
# ============================================================================

async def agent_run(
    messages: list[AgentMessage],
    context: AgentContext,
    config: AgentLoopConfig,
    signal: Optional[asyncio.Event] = None,
) -> AsyncGenerator[AgentEvent, None]:
    """
    pi 风格的事件驱动 Agent 循环。

    流程：
    1. 将消息转为 OpenAI 格式
    2. 流式调用 LLM
    3. 如果 LLM 返回 tool_call ? 执行工具 ? 注入 tool_result ? 回到 2
    4. 每个步骤通过 yield AgentEvent 实时通知调用方

    使用方式：
        async for event in agent_run(messages, context, config):
            await ws_manager.send_to_session(uuid, event.to_dict())
    """
    api_key = config.api_key or settings.LLM_API_KEY
    base_url = config.base_url or settings.get_llm_base_url() or "https://api.openai.com/v1"
    model = config.model or settings.LLM_MODEL

    # 合并消息到上下文
    current_messages = list(context.messages) + list(messages)
    all_new_messages = list(messages)

    yield AgentEvent(EventType.AGENT_START)

    # Bridge: collect events from internal functions, then yield them
    _pending_events: list = []
    def yield_event(event):
        _pending_events.append(event)

    round_count = 0

    while round_count < config.max_tool_rounds:
        round_count += 1

        yield AgentEvent(EventType.TURN_START)

        # 构建 OpenAI 请求体
        openai_messages = [m.to_openai_dict() for m in current_messages]
        openai_tools = [t.to_openai_schema() for t in context.tools] if context.tools else None

        request_body: dict[str, Any] = {
            "model": model,
            "messages": openai_messages,
            "temperature": config.temperature,
            "max_tokens": config.max_tokens,
            "stream": True,
        }
        if openai_tools:
            request_body["tools"] = openai_tools
            request_body["tool_choice"] = "auto"

        # 流式调用 LLM
        assistant_message = await _stream_llm(
            base_url, api_key, request_body, config.timeout, yield_event
        )
        while _pending_events: yield _pending_events.pop(0)

        if assistant_message is None:
            yield AgentEvent(EventType.TURN_END, {"tool_results": []})
            yield AgentEvent(EventType.AGENT_END, {"messages": [m.to_openai_dict() for m in all_new_messages]})
            return

        current_messages.append(assistant_message)
        all_new_messages.append(assistant_message)

        yield AgentEvent(EventType.MESSAGE_END, {
            "message": assistant_message.to_openai_dict(),
        })

        # 检查是否有 tool_calls
        if not assistant_message.tool_calls:
            # 无工具调用，Agent 完成
            yield AgentEvent(EventType.TURN_END, {"tool_results": []})
            break

        # 执行工具调用
        tool_results = await _execute_tool_calls(
            assistant_message.tool_calls,
            context.tools,
            config.tool_execution,
            signal,
            yield_event,
        )
        while _pending_events: yield _pending_events.pop(0)

        # 注入 tool_result 消息
        for tr in tool_results:
            current_messages.append(tr)
            all_new_messages.append(tr)

        yield AgentEvent(EventType.TURN_END, {
            "tool_results": [tr.to_openai_dict() for tr in tool_results],
        })

        # 检查是否所有工具都返回 terminate
        if all(
            getattr(tr, '_terminate', False)
            for tr in tool_results
            if tr.role == "tool"
        ):
            break

    yield AgentEvent(EventType.AGENT_END, {
        "messages": [m.to_openai_dict() for m in all_new_messages],
    })


async def _stream_llm(
    base_url: str,
    api_key: str,
    request_body: dict,
    timeout: float,
    yield_event: Callable,
) -> Optional[AgentMessage]:
    """流式调用 OpenAI 兼容 API，返回 assistant 消息。"""
    url = f"{base_url.rstrip('/')}/chat/completions"
    headers = {
        "Authorization": f"Bearer {api_key}",
        "Content-Type": "application/json",
    }

    tool_calls_builder: dict[int, dict] = {}  # index -> {id, name, arguments}
    content_parts: list[str] = []
    finish_reason = None

    try:
        async with httpx.AsyncClient(timeout=timeout) as client:
            async with client.stream("POST", url, json=request_body, headers=headers) as response:
                if response.status_code != 200:
                    body = await response.aread()
                    logger.error(f"LLM API error {response.status_code}: {body.decode()}")
                    return None

                async for line in response.aiter_lines():
                    if not line.startswith("data: "):
                        continue
                    data = line[6:].strip()
                    if data == "[DONE]":
                        break

                    try:
                        chunk = json.loads(data)
                    except json.JSONDecodeError:
                        continue

                    delta = chunk.get("choices", [{}])[0].get("delta", {})
                    finish = chunk.get("choices", [{}])[0].get("finish_reason")

                    if finish:
                        finish_reason = finish

                    # 文本内容
                    if "content" in delta and delta["content"]:
                        content_parts.append(delta["content"])

                    # 工具调用
                    if "tool_calls" in delta:
                        for tc_delta in delta["tool_calls"]:
                            idx = tc_delta.get("index", 0)
                            if idx not in tool_calls_builder:
                                tool_calls_builder[idx] = {
                                    "id": tc_delta.get("id", ""),
                                    "name": "",
                                    "arguments": "",
                                }
                            if tc_delta.get("id"):
                                tool_calls_builder[idx]["id"] = tc_delta["id"]
                            fn = tc_delta.get("function", {})
                            if fn.get("name"):
                                tool_calls_builder[idx]["name"] = fn["name"]
                            if fn.get("arguments"):
                                tool_calls_builder[idx]["arguments"] += fn["arguments"]

    except httpx.TimeoutException:
        logger.error(f"LLM API timeout after {timeout}s")
        return None
    except Exception as e:
        logger.error(f"LLM API error: {e}")
        return None

    # 构建 assistant 消息
    content = "".join(content_parts)
    tool_calls = []
    for idx in sorted(tool_calls_builder.keys()):
        tc = tool_calls_builder[idx]
        try:
            args = json.loads(tc["arguments"]) if tc["arguments"] else {}
        except json.JSONDecodeError:
            args = {"raw": tc["arguments"]}
        tool_calls.append(ToolCall(
            id=tc["id"] or f"call_{idx}_{int(time.time())}",
            name=tc["name"],
            arguments=args,
        ))

    return AgentMessage(
        role="assistant",
        content=content,
        tool_calls=tool_calls,
    )


async def _execute_tool_calls(
    tool_calls: list[ToolCall],
    tools: list[AgentTool],
    execution_mode: str,
    signal: Optional[asyncio.Event],
    yield_event: Callable,
) -> list[AgentMessage]:
    """执行工具调用，支持并行/串行模式。"""
    tool_map = {t.name: t for t in tools}
    results: list[AgentMessage] = []

    # 检查是否有 sequential 工具
    has_sequential = any(
        tool_map.get(tc.name, AgentTool(name="", label="", description="", parameters={})).execution_mode == "sequential"
        for tc in tool_calls
    )

    if execution_mode == "sequential" or has_sequential:
        # 串行执行
        for tc in tool_calls:
            result_msg = await _execute_single_tool(tc, tool_map, signal, yield_event)
            results.append(result_msg)
    else:
        # 并行执行
        tasks = [
            _execute_single_tool(tc, tool_map, signal, yield_event)
            for tc in tool_calls
        ]
        results = await asyncio.gather(*tasks)

    return results


async def _execute_single_tool(
    tool_call: ToolCall,
    tool_map: dict[str, AgentTool],
    signal: Optional[asyncio.Event],
    yield_event: Callable,
) -> AgentMessage:
    """执行单个工具调用。"""
    tool = tool_map.get(tool_call.name)
    if tool is None:
        return AgentMessage(
            role="tool",
            content=f"Error: unknown tool '{tool_call.name}'",
            tool_call_id=tool_call.id,
            name=tool_call.name,
        )

    yield_event(AgentEvent(EventType.TOOL_EXECUTION_START, {
        "tool_call_id": tool_call.id,
        "tool_name": tool.name,
        "tool_label": tool.label,
        "args": tool_call.arguments,
    }))

    start_time = time.time()

    async def on_update(update):
        yield_event(AgentEvent(EventType.TOOL_EXECUTION_UPDATE, {
            "tool_call_id": tool_call.id,
            "partial_result": update,
        }))

    result = await tool.execute(tool_call.id, tool_call.arguments, signal, on_update)
    elapsed = time.time() - start_time

    yield_event(AgentEvent(EventType.TOOL_EXECUTION_END, {
        "tool_call_id": tool_call.id,
        "tool_name": tool.name,
        "result": result.content,
        "success": not result.is_error,
        "elapsed_ms": int(elapsed * 1000),
    }))

    msg = AgentMessage(
        role="tool",
        content=result.content,
        tool_call_id=tool_call.id,
        name=tool_call.name,
    )
    msg._terminate = result.terminate
    return msg
