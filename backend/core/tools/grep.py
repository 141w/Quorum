"""search_in_files — 在工作区内搜索文本（grep 风格）。移植自 pi grep.ts"""

import asyncio
import os
import sys
from pathlib import Path

from core.agent_runtime import AgentTool, ToolResult
from core.tools import _workspace

MAX_RESULTS = 100


async def _execute(tool_call_id, params, signal, on_update):
    pattern = params.get("pattern", "")
    path = params.get("path", ".")
    include = params.get("include", "")

    if not pattern:
        return ToolResult(content="Error: pattern cannot be empty", is_error=True)

    cwd = str(_workspace) if _workspace else os.getcwd()
    search_dir = os.path.join(cwd, path) if path != "." else cwd

    # 优先用 ripgrep，降级到 Python
    rg_cmd = ["rg", "--no-heading", "--line-number", "--max-count", str(MAX_RESULTS)]
    if include:
        rg_cmd.extend(["--glob", include])
    rg_cmd.extend(["--", pattern, search_dir])

    try:
        proc = await asyncio.create_subprocess_exec(
            *rg_cmd,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
        )
        stdout, stderr = await asyncio.wait_for(proc.communicate(), timeout=15)
        if proc.returncode == 0:
            output = stdout.decode("utf-8", errors="replace")
            lines = output.strip().split("\n")
            if len(lines) > MAX_RESULTS:
                lines = lines[:MAX_RESULTS]
                lines.append(f"... (truncated, showing {MAX_RESULTS} results)")
            return ToolResult(
                content="\n".join(lines),
                details={"pattern": pattern, "matches": len(lines)},
            )
        elif proc.returncode == 1:
            return ToolResult(content=f"No matches found for '{pattern}'")
        else:
            # rg 失败，降级到 Python
            pass
    except FileNotFoundError:
        pass  # rg not installed, fall through to Python

    # Python 降级搜索
    import re
    try:
        regex = re.compile(pattern, re.IGNORECASE)
    except re.error:
        return ToolResult(content=f"Error: invalid regex pattern: {pattern}", is_error=True)

    results = []
    root = Path(search_dir)
    if not root.exists():
        return ToolResult(content=f"Error: directory not found: {path}", is_error=True)

    for fpath in root.rglob("*"):
        if len(results) >= MAX_RESULTS:
            break
        if not fpath.is_file():
            continue
        if fpath.stat().st_size > 500 * 1024:
            continue
        if include:
            import fnmatch
            if not fnmatch.fnmatch(fpath.name, include):
                continue
        try:
            content = fpath.read_text(encoding="utf-8", errors="replace")
            for i, line in enumerate(content.split("\n"), 1):
                if regex.search(line):
                    rel = fpath.relative_to(root)
                    results.append(f"{rel}:{i}: {line.strip()}")
                    if len(results) >= MAX_RESULTS:
                        break
        except Exception:
            continue

    if not results:
        return ToolResult(content=f"No matches found for '{pattern}'")

    return ToolResult(
        content="\n".join(results),
        details={"pattern": pattern, "matches": len(results)},
    )


search_in_files_tool = AgentTool(
    name="search_in_files",
    label="Search in Files",
    description="Search for a text pattern in workspace files (grep/ripgrep). Returns matching lines with file paths and line numbers.",
    parameters={
        "type": "object",
        "properties": {
            "pattern": {
                "type": "string",
                "description": "Search pattern (supports regex)",
            },
            "path": {
                "type": "string",
                "description": "Directory to search in (relative to workspace). Default: root",
            },
            "include": {
                "type": "string",
                "description": "File glob filter, e.g. '*.py' or '*.ts'",
            },
        },
        "required": ["pattern"],
    },
    _execute_fn=_execute,
)
