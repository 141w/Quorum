from pydantic import BaseModel
from typing import Any, Literal


WsEventType = Literal[
    "session.status",
    "agent.thinking",
    "agent.message.start",
    "agent.message.chunk",
    "agent.message.done",
    "agent.tool_call",
    "decision.node.created",
    "decision.node.updated",
    "confidence.updated",
    "phase.changed",
    "vote.started",
    "vote.result",
    "session.paused",
    "session.completed",
    "session.tasks_decomposed",
    "context.injected",
    "task.started",
    "task.completed",
    "task.failed",
    "execution.started",
    "execution.completed",
    "file.changed",
    "error",
]


class WsEvent(BaseModel):
    type: WsEventType
    session_uuid: str
    timestamp: str
    payload: dict[str, Any]
