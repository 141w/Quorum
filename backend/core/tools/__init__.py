"""
pi 风格工具集 — 7 个内置工具 + 工具注册。

移植自 pi-main/packages/coding-agent/src/core/tools/
"""

from pathlib import Path
from typing import Optional

from core.agent_runtime import AgentTool

# 工作区根目录（全局）
_workspace: Optional[Path] = None


def set_workspace(path: str | None) -> bool:
    global _workspace
    if not path:
        return False
    p = Path(path).expanduser().resolve()
    if not p.exists() or not p.is_dir():
        return False
    _workspace = p
    return True


def get_workspace() -> Optional[Path]:
    return _workspace


def _safe_path(relative_path: str) -> tuple[Optional[Path], str]:
    """路径沙箱化：确保路径在工作区内。"""
    if _workspace is None:
        return None, "Error: no workspace bound. Bind a project directory first."
    try:
        full = (_workspace / relative_path).resolve()
        full.relative_to(_workspace)
        return full, ""
    except ValueError:
        return None, f"Error: path '{relative_path}' is outside workspace"


def _readable_size(size: int) -> str:
    if size < 1024:
        return f"{size}B"
    elif size < 1024 * 1024:
        return f"{size // 1024}KB"
    return f"{size // (1024 * 1024)}MB"


def get_builtin_tools(workspace: Optional[str] = None) -> list[AgentTool]:
    """获取所有内置工具实例。"""
    if workspace:
        set_workspace(workspace)

    from core.tools.read import read_file_tool
    from core.tools.write import write_file_tool
    from core.tools.edit import edit_file_tool
    from core.tools.bash import run_command_tool
    from core.tools.grep import search_in_files_tool
    from core.tools.find import find_files_tool
    from core.tools.ls import list_directory_tool

    return [
        read_file_tool,
        write_file_tool,
        edit_file_tool,
        run_command_tool,
        search_in_files_tool,
        find_files_tool,
        list_directory_tool,
    ]
