from sqlmodel import SQLModel, Field
from datetime import datetime
from typing import Optional
from enum import Enum


class NodeStatus(str, Enum):
    ACTIVE = "active"
    APPROVED = "approved"
    REJECTED = "rejected"
    MODIFIED = "modified"
    PENDING = "pending"


class NodeType(str, Enum):
    PROPOSAL = "proposal"
    CHALLENGE = "challenge"
    REVISION = "revision"
    VOTE = "vote"
    OUTPUT = "output"


class DecisionNode(SQLModel, table=True):
    id: Optional[int] = Field(default=None, primary_key=True)
    node_id: str = Field(unique=True, index=True)
    session_uuid: str = Field(index=True)
    parent_node_id: Optional[str] = None
    agent_role_key: str
    node_type: NodeType
    title: str
    summary: str
    confidence: float = Field(default=50.0)
    status: NodeStatus = NodeStatus.PENDING
    vote_for: int = Field(default=0)
    vote_against: int = Field(default=0)
    created_at: datetime = Field(default_factory=datetime.utcnow)
    resolved_at: Optional[datetime] = None
