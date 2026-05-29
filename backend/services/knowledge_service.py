"""知识库管理 — 用户上传文档，Agent 通过 RagTool 检索。"""

import os
import json
from pathlib import Path
from datetime import datetime


DATA_DIR = os.environ.get("DATA_DIR", "./data")
KNOWLEDGE_DIR = Path(DATA_DIR) / "knowledge"
META_FILE = KNOWLEDGE_DIR / "meta.json"


def _ensure_dir():
    KNOWLEDGE_DIR.mkdir(parents=True, exist_ok=True)


def _read_meta() -> list[dict]:
    _ensure_dir()
    if META_FILE.exists():
        try:
            return json.loads(META_FILE.read_text(encoding="utf-8"))
        except (json.JSONDecodeError, OSError):
            return []
    return []


def _write_meta(data: list[dict]):
    _ensure_dir()
    META_FILE.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")


def list_documents() -> list[dict]:
    return _read_meta()


def add_document(filename: str, content: bytes | str) -> dict:
    _ensure_dir()
    file_path = KNOWLEDGE_DIR / filename

    if isinstance(content, bytes):
        file_path.write_bytes(content)
    else:
        file_path.write_text(content, encoding="utf-8")

    meta = _read_meta()
    entry = {
        "filename": filename,
        "path": str(file_path),
        "size": file_path.stat().st_size,
        "uploaded_at": datetime.utcnow().isoformat(),
    }
    meta.append(entry)
    _write_meta(meta)
    return entry


def delete_document(filename: str) -> bool:
    file_path = KNOWLEDGE_DIR / filename
    if file_path.exists():
        file_path.unlink()

    meta = _read_meta()
    new_meta = [m for m in meta if m["filename"] != filename]
    _write_meta(new_meta)
    return len(new_meta) < len(meta)


def get_rag_tool():
    """获取 RAG 工具实例（懒加载）"""
    try:
        from crewai_tools import RagTool
        _ensure_dir()
        return RagTool()
    except ImportError:
        return None
