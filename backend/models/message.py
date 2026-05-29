from sqlmodel import SQLModel, Field
from datetime import datetime
from typing import Optional
from enum import Enum


class MessageType(str, Enum):
    PROPOSE = "PROPOSE"
    CHALLENGE = "CHALLENGE"
    SUPPORT = "SUPPORT"
    QUESTION = "QUESTION"
    RESPOND = "RESPOND"
    CONCLUDE = "CONCLUDE"
    HUMAN = "HUMAN"
    SYSTEM = "SYSTEM"


class MessageSeverity(str, Enum):
    LOW = "LOW"
    MEDIUM = "MEDIUM"
    HIGH = "HIGH"
    CRITICAL = "CRITICAL"


class Message(SQLModel, table=True):
    id: Optional[int] = Field(default=None, primary_key=True)
    session_uuid: str = Field(index=True, foreign_key="session.session_uuid")
    from_agent: str
    to_agent: Optional[str] = None
    message_type: MessageType
    content: str
    evidence: Optional[str] = None
    severity: Optional[MessageSeverity] = None
    requires_response: bool = False
    response_to_id: Optional[int] = None
    confidence_delta: Optional[float] = None
    node_id: Optional[str] = None
    prompt_tokens: int = Field(default=0)
    completion_tokens: int = Field(default=0)
    total_tokens: int = Field(default=0)
    model_name: Optional[str] = None
    tool_calls: Optional[str] = None  # JSON 数组：[{"tool": "SerperDevTool", "input": "...", "output": "..."}]
    created_at: datetime = Field(default_factory=datetime.utcnow)
    sequence: int = Field(default=0)
