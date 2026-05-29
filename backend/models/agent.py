from sqlmodel import SQLModel, Field
from typing import Optional, List
import json


class AgentProfile(SQLModel, table=True):
    id: Optional[int] = Field(default=None, primary_key=True)
    name: str
    role_key: str = Field(index=True)
    description: str
    personality: str
    expertise_json: str
    authority_score: float
    color_hex: str
    icon: str
    is_builtin: bool = Field(default=True)
    trigger_keywords_json: str

    @property
    def expertise(self) -> List[str]:
        return json.loads(self.expertise_json)

    @property
    def trigger_keywords(self) -> List[str]:
        return json.loads(self.trigger_keywords_json)
