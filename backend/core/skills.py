"""
Skills — SKILL.md 自动发现 + 注入 system prompt。移植自 pi skills.ts。

扫描 cwd/.quorum/skills/ 和 ~/.quorum/skills/ 下的 SKILL.md 文件，
解析 frontmatter（name, description, trigger_words），注入到 Agent 的 system prompt。
"""

import os
from dataclasses import dataclass, field
from pathlib import Path
from typing import Optional

SKILL_DIR_NAME = ".quorum"
SKILLS_SUBDIR = "skills"
AGENT_DIR = os.path.expanduser("~/.quorum")
IGNORE_DIRS = {".git", "node_modules", "__pycache__", ".venv", "venv"}


@dataclass
class Skill:
    name: str
    description: str
    content: str  # SKILL.md 的完整内容
    source_path: str
    trigger_words: list[str] = field(default_factory=list)


def _parse_frontmatter(content: str) -> tuple[dict, str]:
    """解析 YAML frontmatter（简单实现，不依赖 pyyaml）。"""
    if not content.startswith("---"):
        return {}, content

    end = content.find("---", 3)
    if end == -1:
        return {}, content

    fm_text = content[3:end].strip()
    body = content[end + 3:].strip()

    meta = {}
    for line in fm_text.split("\n"):
        if ":" in line:
            key, _, value = line.partition(":")
            key = key.strip()
            value = value.strip()
            if value.startswith("[") and value.endswith("]"):
                # 简单解析列表
                value = [v.strip().strip("\"'") for v in value[1:-1].split(",")]
            meta[key] = value

    return meta, body


def _scan_skill_dir(skill_dir: str) -> list[Skill]:
    """扫描目录下的 SKILL.md 文件。"""
    skills = []
    root = Path(skill_dir)
    if not root.exists():
        return skills

    for dirpath, dirnames, filenames in os.walk(root):
        # 跳过忽略目录
        dirnames[:] = [d for d in dirnames if d not in IGNORE_DIRS]

        for fname in filenames:
            if fname.lower() in ("skill.md", "skills.md"):
                fpath = os.path.join(dirpath, fname)
                try:
                    raw = Path(fpath).read_text(encoding="utf-8")
                except Exception:
                    continue

                meta, body = _parse_frontmatter(raw)
                name = meta.get("name", Path(dirpath).name)
                description = meta.get("description", "")
                trigger_words = meta.get("trigger_words", [])
                if isinstance(trigger_words, str):
                    trigger_words = [w.strip() for w in trigger_words.split(",")]

                skills.append(Skill(
                    name=name,
                    description=description,
                    content=body,
                    source_path=fpath,
                    trigger_words=trigger_words,
                ))

    return skills


def discover_skills(cwd: str = "") -> list[Skill]:
    """发现所有可用的 skills。"""
    skills = []

    # 1. 全局 skills
    global_skill_dir = os.path.join(AGENT_DIR, SKILLS_SUBDIR)
    skills.extend(_scan_skill_dir(global_skill_dir))

    # 2. 项目本地 skills
    if cwd:
        local_skill_dir = os.path.join(cwd, SKILL_DIR_NAME, SKILLS_SUBDIR)
        skills.extend(_scan_skill_dir(local_skill_dir))

    return skills


def format_skills_for_prompt(skills: list[Skill]) -> str:
    """将 skills 格式化为 system prompt 的一部分。"""
    if not skills:
        return ""

    sections = ["<skills>"]
    for skill in skills:
        sections.append(f'<skill name="{skill.name}">')
        if skill.description:
            sections.append(f"  <description>{skill.description}</description>")
        sections.append(f"  {skill.content}")
        sections.append("</skill>")
    sections.append("</skills>")

    return "\n".join(sections)


def match_skills(skills: list[Skill], context: str) -> list[Skill]:
    """根据上下文匹配相关的 skills。"""
    context_lower = context.lower()
    matched = []
    for skill in skills:
        if not skill.trigger_words:
            # 无 trigger_words 的 skill 始终注入
            matched.append(skill)
            continue
        for word in skill.trigger_words:
            if word.lower() in context_lower:
                matched.append(skill)
                break
    return matched
