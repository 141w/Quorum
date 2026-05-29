from sqlmodel import SQLModel, Field
from typing import Optional


class SystemConfig(SQLModel, table=True):
    __tablename__ = "system_config"

    id: Optional[int] = Field(default=None, primary_key=True)
    config_key: str = Field(index=True, unique=True)
    config_value: str = Field(default="")
