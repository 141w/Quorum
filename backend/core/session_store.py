"""
Session Store — JSONL-based session persistence with branching。
移植自 pi session-manager.ts。

每个 session 存储为 JSONL 文件，支持 fork/branch。
SQLite 用于查询/列表，JSONL 用于完整消息历史（source of truth）。
"""

import json
import os
import time
import uuid
from dataclasses import asdict, dataclass, field
from datetime import datetime
from pathlib import Path
from typing import Literal, Optional


SESSION_VERSION = 1
DEFAULT_SESSION_DIR = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "data", "sessions")


def _ensure_dir(path: str):
    try:
        Path(path).mkdir(parents=True, exist_ok=True)
    except PermissionError:
        pass  # Will fail at write time if truly inaccessible


def _new_id() -> str:
    return str(uuid.uuid4())


@dataclass
class SessionHeader:
    type: str = "session"
    version: int = SESSION_VERSION
    id: str = ""
    timestamp: str = ""
    cwd: str = ""
    parent_session: str = ""

    def __post_init__(self):
        if not self.id:
            self.id = _new_id()
        if not self.timestamp:
            self.timestamp = datetime.utcnow().isoformat() + "Z"


@dataclass
class SessionEntry:
    type: str  # message | tool_call | tool_result | compaction | model_change
    id: str = ""
    parent_id: Optional[str] = None
    timestamp: str = ""
    data: dict = field(default_factory=dict)

    def __post_init__(self):
        if not self.id:
            self.id = _new_id()
        if not self.timestamp:
            self.timestamp = datetime.utcnow().isoformat() + "Z"


class SessionStore:
    """JSONL-based session storage with branching support."""

    def __init__(self, session_dir: str = DEFAULT_SESSION_DIR):
        self.session_dir = session_dir
        _ensure_dir(session_dir)

    def _session_path(self, session_id: str) -> str:
        return os.path.join(self.session_dir, f"{session_id}.jsonl")

    def create(self, cwd: str = "", parent_session: str = "") -> SessionHeader:
        header = SessionHeader(cwd=cwd, parent_session=parent_session)
        path = self._session_path(header.id)
        with open(path, "w", encoding="utf-8") as f:
            f.write(json.dumps(asdict(header), ensure_ascii=False) + "\n")
        return header

    def append(self, session_id: str, entry: SessionEntry):
        path = self._session_path(session_id)
        if not os.path.exists(path):
            raise FileNotFoundError(f"Session not found: {session_id}")
        with open(path, "a", encoding="utf-8") as f:
            f.write(json.dumps(asdict(entry), ensure_ascii=False) + "\n")

    def read(self, session_id: str) -> list[dict]:
        path = self._session_path(session_id)
        if not os.path.exists(path):
            raise FileNotFoundError(f"Session not found: {session_id}")
        entries = []
        with open(path, "r", encoding="utf-8") as f:
            for line in f:
                line = line.strip()
                if line:
                    entries.append(json.loads(line))
        return entries

    def fork(self, session_id: str, from_entry_id: str = "") -> str:
        """从指定 entry 创建新 session（复制上下文）。"""
        entries = self.read(session_id)
        if not entries:
            raise ValueError(f"Session {session_id} is empty")

        header = entries[0]
        if from_entry_id:
            # 截取到指定 entry
            cutoff = len(entries)
            for i, e in enumerate(entries):
                if e.get("id") == from_entry_id:
                    cutoff = i + 1
                    break
            entries = entries[:cutoff]

        new_header = self.create(
            cwd=header.get("cwd", ""),
            parent_session=session_id,
        )

        # 复制 entries 到新 session（跳过 header）
        for entry in entries[1:]:
            entry_copy = dict(entry)
            entry_copy["id"] = _new_id()
            self.append(new_header.id, SessionEntry(**{
                k: v for k, v in entry_copy.items()
                if k in ("type", "id", "parent_id", "timestamp", "data")
            }))

        return new_header.id

    def list_sessions(self) -> list[dict]:
        """列出所有 sessions，按时间倒序。"""
        sessions = []
        for fname in os.listdir(self.session_dir):
            if not fname.endswith(".jsonl"):
                continue
            path = os.path.join(self.session_dir, fname)
            try:
                with open(path, "r", encoding="utf-8") as f:
                    first_line = f.readline().strip()
                    if first_line:
                        header = json.loads(first_line)
                        if header.get("type") == "session":
                            sessions.append(header)
            except Exception:
                continue
        sessions.sort(key=lambda s: s.get("timestamp", ""), reverse=True)
        return sessions

    def delete(self, session_id: str):
        path = self._session_path(session_id)
        if os.path.exists(path):
            os.remove(path)


# 全局实例
session_store = SessionStore()
