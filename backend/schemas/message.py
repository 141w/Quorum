from pydantic import BaseModel
from typing import Optional, List
from datetime import datetime
from models.message import MessageType, MessageSeverity


class MessageResponse(BaseModel):
    id: int
    session_uuid: str
    from_agent: str
    to_agent: Optional[str] = None
    message_type: MessageType
    content: str
    evidence: Optional[str] = None
    severity: Optional[MessageSeverity] = None
    requires_response: bool
    response_to_id: Optional[int] = None
    confidence_delta: Optional[float] = None
    node_id: Optional[str] = None
    created_at: datetime
    sequence: int

    class Config:
        from_attributes = True
