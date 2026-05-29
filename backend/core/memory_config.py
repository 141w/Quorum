"""CrewAI Memory 配置。仅在 ENABLE_MEMORY=true 时生效。"""

import os
from pathlib import Path


def get_memory_dir() -> str:
    base = os.environ.get("DATA_DIR", "./data")
    return str(Path(base) / "memory")


def get_memory_config(session_uuid: str | None = None):
    """返回 CrewAI Agent 可用的 memory 配置。返回 None 表示禁用。"""
    from core.config import settings

    if not getattr(settings, 'ENABLE_MEMORY', False):
        return None

    try:
        from crewai.memory import Memory

        mem_dir = get_memory_dir()
        Path(mem_dir).mkdir(parents=True, exist_ok=True)

        return Memory(
            storage="lancedb" if session_uuid is None else f"lancedb://{mem_dir}/{session_uuid}",
        )
    except ImportError:
        return None
    except Exception:
        return None
