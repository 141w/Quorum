"""
core.tools - AgentTool wrappers for workspace file operations.

Wraps the existing file_tools.py logic into AgentTool instances
compatible with the pi-style agent_runtime.
"""

import asyncio
import logging
import subprocess
from pathlib import Path
from typing import Optional

from core.agent_runtime import AgentTool, ToolResult

logger = logging.getLogger(__name__)

_workspace: Optional[Path] = None


def set_workspace(path: str | None) -> bool:
    """Set the active workspace directory."""
    global _workspace
    if not path:
        return False
    p = Path(path).expanduser().resolve()
    if not p.exists() or not p.is_dir():
        return False
    _workspace = p
    logger.info(f"Workspace set to: {_workspace}")
    return True


def get_workspace() -> Optional[Path]:
    return _workspace


def _safe_path(relative_path: str) -> tuple[Path | None, str]:
    if _workspace is None:
        return None, "Error: No workspace bound. Open a project directory first."
    try:
        full = (_workspace / relative_path).resolve()
        full.relative_to(_workspace)
        return full, ""
    except ValueError:
        return None, f"Error: Path '{relative_path}' is outside workspace."


# --- Tool execute functions ---

async def _read_file(tool_call_id, params, signal, on_update) -> ToolResult:
    path = params.get("path", "")
    full, err = _safe_path(path)
    if err:
        return ToolResult(content=err, is_error=True)
    if not full.exists():
        return ToolResult(content=f"Error: File not found: {path}", is_error=True)
    if not full.is_file():
        return ToolResult(content=f"Error: {path} is a directory", is_error=True)
    size = full.stat().st_size
    if size > 200 * 1024:
        return ToolResult(content=f"Error: File too large ({size // 1024}KB)", is_error=True)
    try:
        content = full.read_text(encoding="utf-8")
        lines = content.count("\n") + 1
        return ToolResult(content=f"# {path} ({lines} lines)\n\n{content}")
    except UnicodeDecodeError:
        return ToolResult(content=f"Error: {path} is not a text file", is_error=True)


async def _write_file(tool_call_id, params, signal, on_update) -> ToolResult:
    path = params.get("path", "")
    content = params.get("content", "")
    full, err = _safe_path(path)
    if err:
        return ToolResult(content=err, is_error=True)
    full.parent.mkdir(parents=True, exist_ok=True)
    try:
        full.write_text(content, encoding="utf-8")
        lines = content.count("\n") + 1
        return ToolResult(content=f"Wrote {path} ({lines} lines, {len(content)} chars)")
    except PermissionError:
        return ToolResult(content=f"Error: Permission denied: {path}", is_error=True)


async def _edit_file(tool_call_id, params, signal, on_update) -> ToolResult:
    path = params.get("path", "")
    old_text = params.get("old_text", "")
    new_text = params.get("new_text", "")
    full, err = _safe_path(path)
    if err:
        return ToolResult(content=err, is_error=True)
    if not full.exists():
        return ToolResult(content=f"Error: File not found: {path}", is_error=True)
    try:
        content = full.read_text(encoding="utf-8")
        if old_text not in content:
            return ToolResult(content=f"Error: old_text not found in {path}", is_error=True)
        count = content.count(old_text)
        new_content = content.replace(old_text, new_text, 1)
        full.write_text(new_content, encoding="utf-8")
        return ToolResult(content=f"Edited {path} (1 of {count} occurrences replaced)")
    except Exception as e:
        return ToolResult(content=f"Error: {e}", is_error=True)


async def _list_directory(tool_call_id, params, signal, on_update) -> ToolResult:
    path = params.get("path", ".")
    full, err = _safe_path(path)
    if err:
        return ToolResult(content=err, is_error=True)
    if not full.is_dir():
        return ToolResult(content=f"Error: {path} is not a directory", is_error=True)

    IGNORE = {".git", "__pycache__", "node_modules", ".venv", "venv",
              "dist", "build", ".next", ".nuxt", ".idea", ".vscode"}
    lines = [f"[DIR] {path}/"]

    def walk(p: Path, prefix: str, depth: int):
        if depth > 2:
            return
        try:
            items = sorted(p.iterdir(), key=lambda x: (x.is_file(), x.name))
        except PermissionError:
            return
        for i, item in enumerate(items):
            if item.name in IGNORE or item.name.startswith("."):
                continue
            is_last = i == len(items) - 1
            connector = "`-- " if is_last else "|-- "
            icon = "[f] " if item.is_file() else "[d] "
            lines.append(f"{prefix}{connector}{icon}{item.name}")
            if item.is_dir() and depth < 2:
                ext = "    " if is_last else "|   "
                walk(item, prefix + ext, depth + 1)

    walk(full, "", 1)
    if len(lines) > 200:
        lines = lines[:200] + [f"... (truncated, showing 200 of more entries)"]
    return ToolResult(content="\n".join(lines))


async def _search_in_files(tool_call_id, params, signal, on_update) -> ToolResult:
    pattern = params.get("pattern", "")
    file_pattern = params.get("file_pattern", "*.py")
    if _workspace is None:
        return ToolResult(content="Error: No workspace bound", is_error=True)

    IGNORE = {".git", "node_modules", "__pycache__", ".venv"}
    results = []
    for file in _workspace.rglob(file_pattern):
        if any(part in IGNORE for part in file.parts):
            continue
        try:
            content = file.read_text(encoding="utf-8", errors="ignore")
            for i, line in enumerate(content.splitlines(), 1):
                if pattern.lower() in line.lower():
                    rel = file.relative_to(_workspace)
                    results.append(f"{rel}:{i}: {line.strip()}")
                    if len(results) >= 50:
                        break
        except Exception:
            continue
        if len(results) >= 50:
            break

    if not results:
        return ToolResult(content=f"No matches for '{pattern}' in {file_pattern}")
    return ToolResult(content=f"Found {len(results)} matches:\n\n" + "\n".join(results))


async def _run_command(tool_call_id, params, signal, on_update) -> ToolResult:
    command = params.get("command", "")
    if _workspace is None:
        return ToolResult(content="Error: No workspace bound", is_error=True)

    ALLOWED = {
        "python", "python3", "node", "npm", "npx", "pip", "pip3",
        "pytest", "git", "ls", "cat", "grep", "find", "echo",
        "uvicorn", "vite", "tsc", "eslint", "ruff", "black",
        "curl", "wget", "make", "go", "cargo", "java", "javac",
    }
    base_cmd = command.strip().split()[0] if command.strip() else ""
    if base_cmd not in ALLOWED:
        return ToolResult(
            content=f"Error: Command '{base_cmd}' not allowed.\nAllowed: {', '.join(sorted(ALLOWED))}",
            is_error=True,
        )

    BLOCKED = ["rm -rf", "sudo", "> /dev/", "chmod 777"]
    for pat in BLOCKED:
        if pat in command:
            return ToolResult(content=f"Error: Blocked pattern '{pat}'", is_error=True)

    try:
        proc = await asyncio.create_subprocess_shell(
            command,
            cwd=str(_workspace),
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
        )
        stdout, stderr = await asyncio.wait_for(proc.communicate(), timeout=60)
        output = []
        if stdout:
            output.append(stdout.decode("utf-8", errors="replace")[:5000])
        if stderr:
            output.append(f"[stderr]\n{stderr.decode('utf-8', errors='replace')[:2000]}")
        if proc.returncode != 0:
            output.append(f"[exit code: {proc.returncode}]")
        return ToolResult(content="\n".join(output) if output else "(no output)")
    except asyncio.TimeoutError:
        return ToolResult(content="Error: Command timed out (60s)", is_error=True)
    except Exception as e:
        return ToolResult(content=f"Error: {e}", is_error=True)


# --- AgentTool instances ---

read_file_tool = AgentTool(
    name="read_file",
    label="Read File",
    description="Read the contents of a file in the workspace. Path is relative to workspace root.",
    parameters={
        "type": "object",
        "properties": {
            "path": {"type": "string", "description": "Relative file path, e.g. 'src/main.py'"},
        },
        "required": ["path"],
    },
    _execute_fn=_read_file,
)

write_file_tool = AgentTool(
    name="write_file",
    label="Write File",
    description="Create or overwrite a file in the workspace with the given content.",
    parameters={
        "type": "object",
        "properties": {
            "path": {"type": "string", "description": "Relative file path"},
            "content": {"type": "string", "description": "Full file content to write"},
        },
        "required": ["path", "content"],
    },
    _execute_fn=_write_file,
)

edit_file_tool = AgentTool(
    name="edit_file",
    label="Edit File",
    description="Replace a specific text segment in an existing file.",
    parameters={
        "type": "object",
        "properties": {
            "path": {"type": "string", "description": "Relative file path"},
            "old_text": {"type": "string", "description": "Exact text to find and replace"},
            "new_text": {"type": "string", "description": "Replacement text"},
        },
        "required": ["path", "old_text", "new_text"],
    },
    _execute_fn=_edit_file,
)

list_directory_tool = AgentTool(
    name="list_directory",
    label="List Directory",
    description="List files and subdirectories in a workspace directory (2 levels deep).",
    parameters={
        "type": "object",
        "properties": {
            "path": {"type": "string", "description": "Relative directory path, default '.'"},
        },
    },
    _execute_fn=_list_directory,
)

search_in_files_tool = AgentTool(
    name="search_in_files",
    label="Search in Files",
    description="Search for text patterns across files in the workspace (like grep).",
    parameters={
        "type": "object",
        "properties": {
            "pattern": {"type": "string", "description": "Text to search for"},
            "file_pattern": {"type": "string", "description": "Glob pattern, default '*.py'"},
        },
        "required": ["pattern"],
    },
    _execute_fn=_search_in_files,
)

run_command_tool = AgentTool(
    name="run_command",
    label="Run Command",
    description="Execute a shell command in the workspace directory.",
    parameters={
        "type": "object",
        "properties": {
            "command": {"type": "string", "description": "Shell command to execute"},
        },
        "required": ["command"],
    },
    execution_mode="sequential",
    _execute_fn=_run_command,
)


# --- Tool collections ---

ALL_TOOLS = [read_file_tool, write_file_tool, edit_file_tool, list_directory_tool, search_in_files_tool, run_command_tool]

ARCHITECT_TOOLS = [list_directory_tool, read_file_tool, search_in_files_tool, edit_file_tool]
SECURITY_TOOLS = [read_file_tool, search_in_files_tool, run_command_tool]
FRONTEND_TOOLS = [read_file_tool, write_file_tool, list_directory_tool, run_command_tool, edit_file_tool]
REVIEWER_TOOLS = [read_file_tool, search_in_files_tool]
GENERAL_TOOLS = [read_file_tool, list_directory_tool]


def get_builtin_tools(role_key: str = "") -> list[AgentTool]:
    """Get tools for a given agent role. Falls back to ALL_TOOLS."""
    role_map = {
        "architect": ARCHITECT_TOOLS,
        "security_expert": SECURITY_TOOLS,
        "frontend_expert": FRONTEND_TOOLS,
        "reviewer": REVIEWER_TOOLS,
        "summarizer": GENERAL_TOOLS,
    }
    return role_map.get(role_key, ALL_TOOLS)