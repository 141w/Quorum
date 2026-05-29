from sqlmodel import SQLModel, Field
from datetime import datetime
from typing import Optional


class Artifact(SQLModel, table=True):
    __tablename__ = "artifact"

    id: Optional[int] = Field(default=None, primary_key=True)
    session_uuid: str = Field(index=True)
    filename: str
    file_path: str
    file_type: str  # md / py / vue / txt / json
    generated_by: str  # agent role_key
    task_id: Optional[str] = None
    file_size: int = 0
    created_at: datetime = Field(default_factory=datetime.utcnow)
