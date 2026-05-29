from sqlmodel import SQLModel, Field
from datetime import datetime
from typing import Optional
from enum import Enum


class TaskStatus(str, Enum):
    PENDING = "pending"
    RUNNING = "running"
    COMPLETED = "completed"
    FAILED = "failed"


class AgentTask(SQLModel, table=True):
    __tablename__ = "agent_task"

    id: Optional[int] = Field(default=None, primary_key=True)
    task_id: str = Field(index=True)
    session_uuid: str = Field(index=True)
    title: str
    description: str
    assigned_agent: str
    expected_output: str
    actual_output: Optional[str] = None
    output_file: Optional[str] = None
    status: TaskStatus = TaskStatus.PENDING
    depends_on: str = "[]"  # JSON array of task_id values
    created_at: datetime = Field(default_factory=datetime.utcnow)
    completed_at: Optional[datetime] = None
