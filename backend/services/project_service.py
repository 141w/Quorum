"""项目文件扫描、类型检测、上下文构建。"""

import logging
import os
import json
from pathlib import Path
from typing import Optional

logger = logging.getLogger(__name__)

# 项目类型特征检测
PROJECT_SIGNATURES = {
    "python": ["requirements.txt", "pyproject.toml", "setup.py", "setup.cfg", "Pipfile"],
    "node": ["package.json", "yarn.lock", "pnpm-lock.yaml"],
    "vue": ["vite.config.ts", "vite.config.js", "vue.config.js"],
    "react": ["next.config.js", "next.config.ts"],
    "rust": ["Cargo.toml"],
    "go": ["go.mod"],
    "java": ["pom.xml", "build.gradle", "settings.gradle"],
    "dotnet": ["*.csproj", "*.sln"],
}

# 自动注入上下文的文件名
CONTEXT_FILES = [
    "CLAUDE.md",
    ".claude/CLAUDE.md",
    "README.md",
    ".cursorrules",
    ".github/copilot-instructions.md",
    "AGENTS.md",
]

# 项目根目录特征文件
ROOT_MARKERS = [
    ".git", "package.json", "pyproject.toml", "Cargo.toml", "go.mod",
    "README.md", ".gitignore",
]

# 自动忽略的目录
DEFAULT_IGNORE = [
    "node_modules", "__pycache__", ".git", ".venv", "venv", ".tox",
    "dist", "build", ".next", ".nuxt", "target", ".pytest_cache",
    ".mypy_cache", ".ruff_cache", "coverage", "htmlcov",
    ".idea", ".vscode", ".claude/plans",
    "*.pyc", "*.pyo", "*.so", "*.dll", "*.exe", "*.bin",
]


def _match_ignore(name: str, patterns: list[str]) -> bool:
    import fnmatch
    for p in patterns:
        if fnmatch.fnmatch(name, p):
            return True
    return False


def find_project_root(start_path: str) -> Optional[str]:
    """向上查找项目根目录"""
    path = Path(start_path).resolve()
    while path != path.parent:
        for marker in ROOT_MARKERS:
            if (path / marker).exists():
                return str(path)
        path = path.parent
    return str(Path(start_path).resolve())


def detect_project_type(root: str) -> list[str]:
    """检测项目类型"""
    types = []
    for ptype, files in PROJECT_SIGNATURES.items():
        for f in files:
            if "*" in f:
                matches = list(Path(root).glob(f))
                if matches:
                    types.append(ptype)
                    break
            elif (Path(root) / f).exists():
                types.append(ptype)
                break
    return types or ["unknown"]


def scan_directory(root: str, max_depth: int = 4, current_depth: int = 0) -> list[dict]:
    """递归扫描目录，返回文件树 JSON"""
    result = []
    try:
        entries = sorted(Path(root).iterdir(), key=lambda x: (not x.is_dir(), x.name.lower()))
    except PermissionError:
        return []

    for entry in entries:
        name = entry.name
        if name.startswith(".") and name not in (".env.example",):
            continue
        if _match_ignore(name, DEFAULT_IGNORE):
            continue

        if entry.is_dir():
            children = scan_directory(str(entry), max_depth, current_depth + 1) if current_depth < max_depth else []
            result.append({
                "name": name,
                "type": "directory",
                "path": str(entry),
                "children": children if current_depth < max_depth else None,
            })
        else:
            result.append({
                "name": name,
                "type": "file",
                "path": str(entry),
                "size": entry.stat().st_size,
                "ext": entry.suffix.lower(),
            })
    return result


def read_file_content(file_path: str, max_lines: int = 500) -> dict:
    """读取文件内容，自动识别文本/二进制"""
    path = Path(file_path)
    if not path.exists():
        return {"error": "File not found"}
    if path.stat().st_size > 1024 * 500:
        return {"error": "File too large (>500KB)", "size": path.stat().st_size}

    try:
        content = path.read_text(encoding="utf-8")
        lines = content.split("\n")
        truncated = len(lines) > max_lines
        return {
            "path": file_path,
            "content": "\n".join(lines[:max_lines]),
            "lines": len(lines),
            "truncated": truncated,
            "size": path.stat().st_size,
        }
    except UnicodeDecodeError:
        return {"error": "Binary file", "size": path.stat().st_size}


def build_project_context(root: str) -> str:
    """从项目根目录读取上下文文件，构建注入 System Prompt 的文本"""
    parts = []

    # 项目类型
    ptypes = detect_project_type(root)
    parts.append(f"项目类型: {', '.join(ptypes)}")

    # 目录结构（文本树，2层）
    tree = _build_tree_text(root, max_depth=2)
    if tree:
        parts.append(f"--- 目录结构 ---\n{tree}")

    for filename in CONTEXT_FILES:
        filepath = Path(root) / filename
        if filepath.exists():
            try:
                content = filepath.read_text(encoding="utf-8")
                parts.append(f"--- {filename} ---\n{content}\n")
            except Exception:
                logger.debug(f"Failed to read {filename} from project context")

    # 也读取关键配置文件的基本信息
    pkg_json = Path(root) / "package.json"
    if pkg_json.exists():
        try:
            data = json.loads(pkg_json.read_text(encoding="utf-8"))
            name = data.get("name", "")
            deps = data.get("dependencies", {})
            dev_deps = data.get("devDependencies", {})
            parts.append(f"--- package.json ---\nProject: {name}\nDeps: {', '.join(list(deps.keys())[:10])}\nDevDeps: {', '.join(list(dev_deps.keys())[:10])}\n")
        except Exception:
            logger.debug("Failed to parse package.json")

    pyproject = Path(root) / "pyproject.toml"
    if pyproject.exists():
        try:
            content = pyproject.read_text(encoding="utf-8")
            parts.append(f"--- pyproject.toml ---\n{content[:500]}\n")
        except Exception:
            logger.debug("Failed to read pyproject.toml")

    return "\n".join(parts) if parts else ""


def _build_tree_text(root: str, max_depth: int = 2) -> str:
    """生成可读的目录树文本"""
    lines = []
    root_path = Path(root)

    def walk(p: Path, prefix: str, depth: int):
        if depth > max_depth:
            return
        try:
            items = sorted(p.iterdir(), key=lambda x: (x.is_file(), x.name))
        except PermissionError:
            return
        for i, item in enumerate(items):
            if item.name.startswith(".") and item.name not in (".env.example",):
                continue
            if _match_ignore(item.name, DEFAULT_IGNORE):
                continue
            is_last = i == len(items) - 1
            connector = "??? " if is_last else "??? "
            icon = "" if item.is_file() else "/"
            lines.append(f"{prefix}{connector}{item.name}{icon}")
            if item.is_dir() and depth < max_depth:
                extension = "    " if is_last else "?   "
                walk(item, prefix + extension, depth + 1)

    walk(root_path, "", 0)
    return "\n".join(lines)
