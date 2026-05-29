from sqlmodel import SQLModel, create_engine, Session
from core.config import settings

engine = create_engine(
    settings.DATABASE_URL,
    echo=False,
    pool_pre_ping=True,
)


def create_db_and_tables():
    """Create tables if not managed by Alembic.

    For existing DBs: run `alembic stamp head` then `alembic upgrade head`.
    For fresh DBs: this creates tables as a safety net.
    """
    import models  # noqa: F401 — ensure all models are registered in metadata
    from sqlalchemy import inspect
    inspector = inspect(engine)
    existing = inspector.get_table_names()
    if "alembic_version" in existing and len(existing) > 1:
        return
    SQLModel.metadata.create_all(engine)


def get_session():
    with Session(engine) as session:
        yield session
