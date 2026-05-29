"""list_directory — 列出目录内容。移植自 pi ls.ts"""

import os
from datetime import datetime
from pathlib import Path

from core.agent_runtime import AgentTool, ToolResult
from core.tools import _safe_path, _readable_size


async def _execute(tool_call_id, params, signal, on_update):
    path = params.get("path", ".")
    show_hidden = params.get("show_hidden", False)

    full, err = _safe_path(path)
    if err:
        return ToolResult(content=err, is_error=True)

    if not full.exists():
        return ToolResult(content=f"Error: path not found: {path}", is_error=True)
    if not full.is_dir():
        return ToolResult(content=f"Error: '{path}' is not a directory", is_error=True)

    entries = []
    try:
        items = sorted(full.iterdir(), key=lambda p: (not p.is_dir(), p.name.lower()))
        for item in items:
            if not show_hidden and item.name.startswith("."):
                continue
            rel = item.relative_to(_safe_path(".")[0]) if _safe_path(".")[0] else item
            if item.is_dir():
                entries.append(f"  {item.name}/")
            else:
                size = _readable_size(item.stat().st_size)
                mtime = datetime.fromtimestamp(item.stat().st_mtime).strftime("%Y-%m-%d %H:%M")
                entries.append(f"  {item.name}  ({size}, {mtime})")
    except PermissionError:
        return ToolResult(content=f"Error: no permission to read: {path}", is_error=True)

    if not entries:
        return ToolResult(content=f"Directory '{path}' is empty")

    header = f"Directory: {path} ({len(entries)} items)"
    return ToolResult(
        content=header + "\n" + "\n".join(entries),
        details={"path": path, "count": len(entries)},
    )


list_directory_tool = AgentTool(
    name="list_directory",
    label="List Directory",
    description="List files and subdirectories in a directory. Shows file sizes and modification times.",
    parameters={
        "type": "object",
        "properties": {
            "path": {
                "type": "string",
                "description": "Directory path relative to workspace root. Default: root",
            },
            "show_hidden": {
                "type": "boolean",
                "description": "Show hidden files (starting with '.'). Default: false",
            },
        },
        "required": [],
    },
    _execute_fn=_execute,
)
