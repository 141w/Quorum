"""受限的终端命令执行 + Git 操作。"""

import subprocess
import os
import shlex
from pathlib import Path
from typing import Optional

# 白名单：允许的命令前缀
ALLOWED_COMMANDS = [
    "git", "python", "python3", "pip", "npm", "npx", "node",
    "cargo", "go", "java", "javac",
    "ls", "dir", "tree", "cat", "type", "echo", "pwd", "cd",
    "ruff", "eslint", "prettier", "pytest", "vitest", "cargo check",
    "poetry", "uv", "pnpm", "yarn",
]

TIMEOUT_SECONDS = 60
MAX_OUTPUT_BYTES = 100 * 1024  # 100KB


def is_allowed(cmd: str) -> bool:
    """检查命令是否在白名单中"""
    if not cmd.strip():
        return False
    parts = shlex.split(cmd)
    if not parts:
        return False
    base = parts[0].lower()
    # 允许带路径的命令 (如 ./venv/bin/python)
    if "/" in base or "\\" in base:
        base = os.path.basename(base)
    for allowed in ALLOWED_COMMANDS:
        if base == allowed or base.startswith(allowed):
            return True
        # 允许 pip3, node18 等带版本后缀
        if base.rstrip("0123456789.-") == allowed:
            return True
    return False


def run_command(cmd: str, cwd: str | None = None, timeout: int = TIMEOUT_SECONDS) -> dict:
    """执行终端命令，返回 stdout/stderr/exit_code"""
    if not is_allowed(cmd):
        return {"error": f"Command not allowed: {cmd.split()[0] if cmd else 'empty'}", "exit_code": -1}

    try:
        result = subprocess.run(
            cmd,
            shell=True,
            cwd=cwd or os.getcwd(),
            capture_output=True,
            timeout=timeout,
            text=True,
            encoding="utf-8",
            errors="replace",
        )
        stdout = result.stdout[:MAX_OUTPUT_BYTES]
        stderr = result.stderr[:MAX_OUTPUT_BYTES]
        return {
            "stdout": stdout,
            "stderr": stderr,
            "exit_code": result.returncode,
            "truncated": len(result.stdout) > MAX_OUTPUT_BYTES or len(result.stderr) > MAX_OUTPUT_BYTES,
        }
    except subprocess.TimeoutExpired:
        return {"error": f"Command timed out after {timeout}s", "exit_code": -1}
    except Exception as e:
        return {"error": str(e), "exit_code": -1}


def git_status(cwd: str) -> dict:
    """git status --short"""
    result = run_command("git status --short", cwd=cwd)
    if result.get("exit_code", 0) != 0:
        return {"error": result.get("stderr", "Not a git repository")}
    files = [line.strip() for line in result["stdout"].split("\n") if line.strip()]
    return {"files": files, "count": len(files)}


def git_diff(cwd: str, staged: bool = False) -> dict:
    """git diff (unstaged) or git diff --staged"""
    cmd = "git diff --staged" if staged else "git diff"
    result = run_command(cmd, cwd=cwd)
    return {"diff": result.get("stdout", ""), "exit_code": result.get("exit_code", 0)}


def git_log(cwd: str, count: int = 10) -> dict:
    """git log --oneline"""
    result = run_command(f"git log --oneline -{count}", cwd=cwd)
    if result.get("exit_code", 0) != 0:
        return {"error": result.get("stderr", "Not a git repository")}
    entries = [line.strip() for line in result["stdout"].split("\n") if line.strip()]
    return {"entries": entries, "count": len(entries)}


def git_branch(cwd: str) -> dict:
    """git branch --show-current"""
    result = run_command("git branch --show-current", cwd=cwd)
    current = result["stdout"].strip() if result.get("exit_code", 0) == 0 else ""
    result2 = run_command("git branch", cwd=cwd)
    branches = [line.strip().lstrip("* ") for line in result2["stdout"].split("\n") if line.strip()]
    return {"current": current, "branches": branches}


def git_stage(paths: list[str], cwd: str) -> dict:
    """git add <paths>"""
    escaped = " ".join(f'"{p}"' for p in paths)
    result = run_command(f"git add {escaped}", cwd=cwd)
    if result.get("exit_code", 0) == 0:
        return {"ok": True, "staged": paths}
    return {"ok": False, "error": result.get("stderr", "git add failed")}


def git_commit(message: str, cwd: str) -> dict:
    """git commit -m <message>"""
    escaped_msg = message.replace('"', '\\"')
    result = run_command(f'git commit -m "{escaped_msg}"', cwd=cwd)
    if result.get("exit_code", 0) == 0:
        return {"ok": True, "output": result["stdout"].strip()}
    return {"ok": False, "error": result.get("stderr", "git commit failed")}


def write_file(file_path: str, content: str, project_root: str | None = None) -> dict:
    """写入文件内容（Agent 编辑），project_root 用于路径穿越保护"""
    try:
        p = Path(file_path).resolve()

        if project_root:
            root = Path(project_root).resolve()
            try:
                p.relative_to(root)
            except ValueError:
                return {"error": f"Path traversal denied: {file_path} is outside project root"}

        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(content, encoding="utf-8")
        return {"ok": True, "path": str(p), "size": p.stat().st_size}
    except Exception as e:
        return {"error": str(e)}
