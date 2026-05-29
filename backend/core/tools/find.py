"""find_files — 按名称模式查找文件。移植自 pi find.ts"""

import asyncio
import fnmatch
import os
from pathlib import Path

from core.agent_runtime import AgentTool, ToolResult
from core.tools import _workspace

MAX_RESULTS = 200


async def _execute(tool_call_id, params, signal, on_update):
    pattern = params.get("pattern", "*")
    path = params.get("path", ".")

    cwd = str(_workspace) if _workspace else os.getcwd()
    search_dir = os.path.join(cwd, path) if path != "." else cwd
    root = Path(search_dir)

    if not root.exists():
        return ToolResult(content=f"Error: directory not found: {path}", is_error=True)

    results = []
    try:
        for fpath in root.rglob(pattern):
            if len(results) >= MAX_RESULTS:
                break
            rel = fpath.relative_to(root)
            if fpath.is_dir():
                results.append(f"{rel}/")
            else:
                results.append(str(rel))
    except Exception as e:
        return ToolResult(content=f"Error searching: {e}", is_error=True)

    if not results:
        return ToolResult(content=f"No files matching '{pattern}' found in {path}")

    header = f"Found {len(results)} files matching '{pattern}' in {path}:"
    if len(results) >= MAX_RESULTS:
        header += f" (truncated to {MAX_RESULTS})"

    return ToolResult(
        content=header + "\n" + "\n".join(results),
        details={"pattern": pattern, "count": len(results)},
    )


find_files_tool = AgentTool(
    name="find_files",
    label="Find Files",
    description="Find files matching a glob pattern in the workspace. Returns file paths relative to the search directory.",
    parameters={
        "type": "object",
        "properties": {
            "pattern": {
                "type": "string",
                "description": "Glob pattern, e.g. '*.py', 'test_*.ts', '**/*.vue'",
            },
            "path": {
                "type": "string",
                "description": "Directory to search in (relative to workspace). Default: root",
            },
        },
        "required": [],
    },
    _execute_fn=_execute,
)
