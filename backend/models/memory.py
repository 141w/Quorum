from sqlmodel import SQLModel, Field
from datetime import datetime
from typing import Optional


class AgentMemory(SQLModel, table=True):
    id: Optional[int] = Field(default=None, primary_key=True)
    content: str
    keywords_json: str
    scenario_type: str = "general"
    confidence: float = 0.7
    usage_count: int = Field(default=0)
    source_session: str = ""
    created_at: datetime = Field(default_factory=datetime.utcnow)

    @property
    def keywords(self) -> list[str]:
        import json
        return json.loads(self.keywords_json)
