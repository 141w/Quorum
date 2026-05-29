from pydantic import BaseModel, field_validator
from typing import Optional, List
from datetime import datetime
from models.session import SessionStatus


class SessionCreate(BaseModel):
    requirement: str
    agent_roles: Optional[List[str]] = None
    scenario: str = "software_dev"
    decision_mode: str = "threshold"
    workspace_path: Optional[str] = None

    @field_validator("decision_mode")
    @classmethod
    def validate_decision_mode(cls, v: str) -> str:
        valid = {"threshold", "weighted_vote", "debate"}
        if v not in valid:
            raise ValueError(f"decision_mode must be one of {valid}")
        return v


class SessionResponse(BaseModel):
    session_uuid: str
    title: str
    status: SessionStatus
    websocket_url: str
    created_at: datetime

    class Config:
        from_attributes = True


class SessionDetail(BaseModel):
    id: int
    session_uuid: str
    title: str
    requirement: str
    status: SessionStatus
    scenario: str
    decision_mode: str
    agent_roles: Optional[str] = None
    final_output: Optional[str] = None
    confidence_score: Optional[float] = None
    created_at: datetime
    updated_at: datetime
    completed_at: Optional[datetime] = None
    workspace_path: Optional[str] = None

    class Config:
        from_attributes = True


class SessionUpdateStatus(BaseModel):
    status: SessionStatus


class InterveneRequest(BaseModel):
    content: str
    target_agent: Optional[str] = None
    inject_at_node: Optional[str] = None
