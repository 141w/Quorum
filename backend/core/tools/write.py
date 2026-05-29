"""write_file — 写入文件（覆盖或创建），带 file mutation queue。移植自 pi write.ts + file-mutation-queue.ts"""

import asyncio
from pathlib import Path

from core.agent_runtime import AgentTool, ToolResult
from core.tools import _safe_path, _readable_size

# File mutation queue: 保证同一文件的多次写入串行执行
_file_locks: dict[str, asyncio.Lock] = {}
_global_lock = asyncio.Lock()


async def _get_file_lock(path: str) -> asyncio.Lock:
    async with _global_lock:
        if path not in _file_locks:
            _file_locks[path] = asyncio.Lock()
        return _file_locks[path]


async def _execute(tool_call_id, params, signal, on_update):
    path = params.get("path", "")
    content = params.get("content", "")

    full, err = _safe_path(path)
    if err:
        return ToolResult(content=err, is_error=True)

    lock = await _get_file_lock(path)
    async with lock:
        full.parent.mkdir(parents=True, exist_ok=True)
        try:
            full.write_text(content, encoding="utf-8")
        except PermissionError:
            return ToolResult(content=f"Error: no write permission: {path}", is_error=True)

    lines = content.count("\n") + 1
    return ToolResult(
        content=f"Wrote {path} ({lines} lines, {len(content)} chars)",
        details={"path": path, "lines": lines, "size": len(content)},
    )


write_file_tool = AgentTool(
    name="write_file",
    label="Write File",
    description="Write content to a file. Creates parent directories if needed. Overwrites existing files.",
    parameters={
        "type": "object",
        "properties": {
            "path": {
                "type": "string",
                "description": "File path relative to workspace root",
            },
            "content": {
                "type": "string",
                "description": "Complete file content to write",
            },
        },
        "required": ["path", "content"],
    },
    execution_mode="sequential",
    _execute_fn=_execute,
)
