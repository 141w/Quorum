"""edit_file — 精确字符串替换（非全量覆写）。移植自 pi edit.ts

这是 pi 最重要的工具之一：只替换 old_string 为 new_string，不覆写整个文件。
比 write_file 更安全、更精确。
"""

import asyncio
from pathlib import Path

from core.agent_runtime import AgentTool, ToolResult
from core.tools import _safe_path

_file_locks: dict[str, asyncio.Lock] = {}
_global_lock = asyncio.Lock()


async def _get_file_lock(path: str) -> asyncio.Lock:
    async with _global_lock:
        if path not in _file_locks:
            _file_locks[path] = asyncio.Lock()
        return _file_locks[path]


async def _execute(tool_call_id, params, signal, on_update):
    path = params.get("path", "")
    old_string = params.get("old_string", "")
    new_string = params.get("new_string", "")
    replace_all = params.get("replace_all", False)

    if not old_string:
        return ToolResult(content="Error: old_string cannot be empty", is_error=True)

    full, err = _safe_path(path)
    if err:
        return ToolResult(content=err, is_error=True)

    if not full.exists():
        return ToolResult(content=f"Error: file not found: {path}", is_error=True)

    lock = await _get_file_lock(path)
    async with lock:
        try:
            content = full.read_text(encoding="utf-8")
        except UnicodeDecodeError:
            return ToolResult(content=f"Error: '{path}' is not a text file", is_error=True)

        if old_string not in content:
            return ToolResult(
                content=f"Error: old_string not found in '{path}'. Make sure it matches exactly (including whitespace/indentation).",
                is_error=True,
            )

        if not replace_all:
            count = content.count(old_string)
            if count > 1:
                return ToolResult(
                    content=f"Error: old_string found {count} times in '{path}'. Use replace_all=true or provide a more specific string.",
                    is_error=True,
                )
            new_content = content.replace(old_string, new_string, 1)
        else:
            new_content = content.replace(old_string, new_string)

        try:
            full.write_text(new_content, encoding="utf-8")
        except PermissionError:
            return ToolResult(content=f"Error: no write permission: {path}", is_error=True)

    return ToolResult(
        content=f"Edited {path}",
        details={"path": path},
    )


edit_file_tool = AgentTool(
    name="edit_file",
    label="Edit File",
    description=(
        "Replace a specific string in a file with a new string. "
        "The old_string must match exactly (including whitespace). "
        "If old_string appears multiple times, set replace_all=true or provide a more specific string."
    ),
    parameters={
        "type": "object",
        "properties": {
            "path": {
                "type": "string",
                "description": "File path relative to workspace root",
            },
            "old_string": {
                "type": "string",
                "description": "Exact string to find and replace (must match including whitespace)",
            },
            "new_string": {
                "type": "string",
                "description": "String to replace old_string with",
            },
            "replace_all": {
                "type": "boolean",
                "description": "Replace all occurrences. Default: false (error if multiple matches)",
            },
        },
        "required": ["path", "old_string", "new_string"],
    },
    execution_mode="sequential",
    _execute_fn=_execute,
)
