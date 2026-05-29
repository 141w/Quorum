from sqlmodel import SQLModel, Field
from datetime import datetime
from typing import Optional
from enum import Enum


class SessionStatus(str, Enum):
    PENDING = "pending"
    RUNNING = "running"
    PAUSED = "paused"
    COMPLETED = "completed"
    FAILED = "failed"


class Session(SQLModel, table=True):
    id: Optional[int] = Field(default=None, primary_key=True)
    session_uuid: str = Field(unique=True, index=True)
    title: str
    requirement: str
    status: SessionStatus = SessionStatus.PENDING
    scenario: str = Field(default="software_dev")
    decision_mode: str = Field(default="threshold")
    agent_roles: Optional[str] = None  # JSON string, e.g. '["architect","security_expert"]'
    workspace_path: Optional[str] = None  # 绑定的工作区路径
    final_output: Optional[str] = None
    confidence_score: Optional[float] = None
    created_at: datetime = Field(default_factory=datetime.utcnow)
    updated_at: datetime = Field(default_factory=datetime.utcnow)
    completed_at: Optional[datetime] = None
