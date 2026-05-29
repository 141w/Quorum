"""
工作区文件操作工具
直接挂载到 LangGraph Agent，不依赖 CrewAI
"""

from pathlib import Path
from typing import Optional
import subprocess

from langchain_core.tools import tool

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


def _safe_path(relative_path: str) -> tuple[Path | None, str]:
    if _workspace is None:
        return None, "错误：未绑定工作区，请先在 Web UI 中打开一个项目目录"
    try:
        full = (_workspace / relative_path).resolve()
        full.relative_to(_workspace)
        return full, ""
    except ValueError:
        return None, f"错误：路径 {relative_path} 超出工作区范围"


@tool
def read_file(path: str) -> str:
    """读取工作区内的文件内容。path: 相对路径，如 'src/main.py'"""
    full, err = _safe_path(path)
    if err:
        return err
    if not full.exists():
        return f"错误：文件不存在 ? {path}"
    if not full.is_file():
        return f"错误：{path} 是目录，不是文件"
    size = full.stat().st_size
    if size > 100 * 1024:
        return f"错误：文件太大 ({size // 1024}KB)，超过 100KB 限制。建议指定具体函数或行范围"
    try:
        content = full.read_text(encoding="utf-8")
        line_count = content.count("\n") + 1
        return f"# {path} ({line_count} 行)\n\n{content}"
    except UnicodeDecodeError:
        return f"错误：{path} 不是文本文件（可能是二进制文件）"


@tool
def write_file(path: str, content: str) -> str:
    """在工作区内写入文件（覆盖或创建）。path: 相对路径, content: 完整文件内容"""
    full, err = _safe_path(path)
    if err:
        return err
    full.parent.mkdir(parents=True, exist_ok=True)
    try:
        full.write_text(content, encoding="utf-8")
        line_count = content.count("\n") + 1
        return f"? 已写入 {path}（{line_count} 行，{len(content)} 字符）"
    except PermissionError:
        return f"错误：没有写入权限 ? {path}"


@tool
def list_directory(path: str = ".") -> str:
    """列出工作区内某个目录的文件结构（2层深度）。path: 相对路径，默认根目录"""
    full, err = _safe_path(path)
    if err:
        return err
    if not full.is_dir():
        return f"错误：{path} 不是目录"

    IGNORE = {".git", "__pycache__", "node_modules", ".venv", "venv",
              "dist", "build", ".next", ".nuxt", ".idea", ".vscode"}
    lines = [f"? {path}/"]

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
            connector = "??? " if is_last else "??? "
            icon = "? " if item.is_file() else "? "
            lines.append(f"{prefix}{connector}{icon}{item.name}")
            if item.is_dir() and depth < 2:
                extension = "    " if is_last else "?   "
                walk(item, prefix + extension, depth + 1)

    walk(full, "", 1)
    return "\n".join(lines)


@tool
def run_command(command: str) -> str:
    """在工作区目录执行终端命令。仅允许安全命令：python, node, npm, pip, pytest, git 等"""
    if _workspace is None:
        return "错误：未绑定工作区"

    ALLOWED_COMMANDS = {
        "python", "python3", "node", "npm", "npx", "pip", "pip3",
        "pytest", "git", "ls", "cat", "grep", "find", "echo",
        "uvicorn", "vite", "tsc", "eslint", "ruff", "black",
        "curl", "wget", "make",
    }

    base_cmd = command.strip().split()[0] if command.strip() else ""
    if base_cmd not in ALLOWED_COMMANDS:
        return f"错误：不允许执行 '{base_cmd}'\n允许的命令：{', '.join(sorted(ALLOWED_COMMANDS))}"

    BLOCKED_PATTERNS = ["rm -rf", "sudo", "> /dev/", "chmod 777", "&&", "||", ";"]
    for pattern in BLOCKED_PATTERNS:
        if pattern in command:
            return f"错误：命令包含不允许的模式 '{pattern}'"

    try:
        result = subprocess.run(
            command,
            shell=True,
            cwd=str(_workspace),
            capture_output=True,
            text=True,
            timeout=30,
            encoding="utf-8",
        )
        output = []
        if result.stdout:
            output.append(result.stdout[:3000])
        if result.stderr:
            output.append(f"[stderr]\n{result.stderr[:1000]}")
        if result.returncode != 0:
            output.append(f"[退出码: {result.returncode}]")
        return "\n".join(output) if output else "(命令执行完成，无输出)"
    except subprocess.TimeoutExpired:
        return "错误：命令执行超时（30秒）"
    except Exception as e:
        return f"错误：{str(e)}"


@tool
def search_in_files(pattern: str, file_pattern: str = "*.py") -> str:
    """在工作区内搜索包含特定文本的文件（类似 grep）。pattern: 搜索文本, file_pattern: 文件类型过滤"""
    if _workspace is None:
        return "错误：未绑定工作区"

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
        return f"未找到包含 '{pattern}' 的 {file_pattern} 文件"
    return f"找到 {len(results)} 处匹配：\n\n" + "\n".join(results)


# 工具集合（按 Agent 角色分组）
ARCHITECT_TOOLS = [list_directory, read_file, search_in_files]
SECURITY_TOOLS = [read_file, search_in_files, run_command]
FRONTEND_TOOLS = [read_file, write_file, list_directory, run_command]
REVIEWER_TOOLS = [read_file, search_in_files]
GENERAL_TOOLS = [read_file, list_directory]
