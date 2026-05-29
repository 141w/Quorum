from sqlmodel import Session, select
from models.system_config import SystemConfig
from typing import Optional


def get_config(db: Session, key: str) -> Optional[str]:
    row = db.exec(select(SystemConfig).where(SystemConfig.config_key == key)).first()
    return row.config_value if row else None


def set_config(db: Session, key: str, value: str):
    row = db.exec(select(SystemConfig).where(SystemConfig.config_key == key)).first()
    if row:
        row.config_value = value
    else:
        row = SystemConfig(config_key=key, config_value=value)
        db.add(row)
    db.commit()


def get_all_config(db: Session) -> dict[str, str]:
    rows = db.exec(select(SystemConfig)).all()
    return {r.config_key: r.config_value for r in rows}


def set_all_config(db: Session, data: dict[str, str]):
    for key, value in data.items():
        set_config(db, key, value)
