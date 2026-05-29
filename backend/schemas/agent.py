from pydantic import BaseModel
from typing import Optional, List
from models.agent import AgentProfile


class AgentResponse(BaseModel):
    id: int
    name: str
    role_key: str
    description: str
    personality: str
    expertise: List[str]
    authority_score: float
    color_hex: str
    icon: str
    is_builtin: bool
    trigger_keywords: List[str]

    class Config:
        from_attributes = True


class AgentCreate(BaseModel):
    name: str
    role_key: str
    description: str
    personality: str
    expertise: List[str]
    authority_score: float = 5.0
    color_hex: str = "#888888"
    icon: str = "?"
    trigger_keywords: Optional[List[str]] = None
