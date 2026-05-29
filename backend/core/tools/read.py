"""read_file — 读取工作区内的文件内容。移植自 pi read.ts"""

import asyncio
from pathlib import Path

from core.agent_runtime import AgentTool, ToolResult
from core.tools import _safe_path, _readable_size


async def _execute(tool_call_id, params, signal, on_update):
    path = params.get("path", "")
    offset = params.get("offset", 0)
    limit = params.get("limit", 0)

    full, err = _safe_path(path)
    if err:
        return ToolResult(content=err, is_error=True)

    if not full.exists():
        return ToolResult(content=f"Error: file not found: {path}", is_error=True)
    if not full.is_file():
        return ToolResult(content=f"Error: '{path}' is a directory, not a file", is_error=True)

    size = full.stat().st_size
    if size > 500 * 1024:
        return ToolResult(
            content=f"Error: file too large ({_readable_size(size)}). Use offset/limit to read a portion.",
            is_error=True,
        )

    try:
        content = full.read_text(encoding="utf-8")
    except UnicodeDecodeError:
        return ToolResult(content=f"Error: '{path}' is not a text file (binary)", is_error=True)

    lines = content.split("\n")
    total_lines = len(lines)

    if offset > 0 or limit > 0:
        start = max(0, offset - 1) if offset > 0 else 0
        end = start + limit if limit > 0 else total_lines
        lines = lines[start:end]
        header = f"# {path} (lines {start + 1}-{min(end, total_lines)} of {total_lines}, {_readable_size(size)})"
    else:
        header = f"# {path} ({total_lines} lines, {_readable_size(size)})"

    result = header + "\n\n" + "\n".join(lines)
    return ToolResult(content=result, details={"path": path, "lines": total_lines, "size": size})


read_file_tool = AgentTool(
    name="read_file",
    label="Read File",
    description="Read a file's contents. Returns the full file or a line range if offset/limit are specified.",
    parameters={
        "type": "object",
        "properties": {
            "path": {
                "type": "string",
                "description": "File path relative to workspace root",
            },
            "offset": {
                "type": "integer",
                "description": "Start line (1-based). Default: 1",
            },
            "limit": {
                "type": "integer",
                "description": "Number of lines to read. Default: all",
            },
        },
        "required": ["path"],
    },
    _execute_fn=_execute,
)
