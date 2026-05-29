"""
Extensions — Python 模块形式的扩展系统。移植自 pi extensions/。

扩展是 Python 模块，放在 ~/.quorum/extensions/ 或 cwd/.quorum/extensions/。
每个扩展有一个 extension.json 描述文件，可以注册自定义工具、命令、事件监听器。
"""

import importlib.util
import json
import logging
import os
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Callable, Optional

from core.agent_runtime import AgentTool

logger = logging.getLogger(__name__)

EXT_DIR_NAME = ".quorum"
EXT_SUBDIR = "extensions"
AGENT_DIR = os.path.expanduser("~/.quorum")


@dataclass
class SlashCommand:
    name: str
    description: str
    handler: Callable  # async (args: str, context: dict) -> str


@dataclass
class Extension:
    name: str
    description: str = ""
    version: str = "0.1.0"
    source_path: str = ""
    tools: list[AgentTool] = field(default_factory=list)
    commands: list[SlashCommand] = field(default_factory=list)
    on_event: Optional[Callable] = None  # async (event_type, data) -> None
    _module: Any = field(default=None, repr=False)


def _load_extension_module(ext_path: str) -> Optional[Any]:
    """加载扩展的 Python 模块。"""
    init_file = os.path.join(ext_path, "__init__.py")
    main_file = os.path.join(ext_path, "main.py")

    module_file = init_file if os.path.exists(init_file) else main_file
    if not os.path.exists(module_file):
        return None

    try:
        spec = importlib.util.spec_from_file_location("extension", module_file)
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        return module
    except Exception as e:
        logger.error(f"Failed to load extension module {module_file}: {e}")
        return None


def _load_extension(ext_dir: str) -> Optional[Extension]:
    """从目录加载单个扩展。"""
    config_path = os.path.join(ext_dir, "extension.json")
    if not os.path.exists(config_path):
        # 尝试无 config 直接加载
        module = _load_extension_module(ext_dir)
        if module is None:
            return None
        return Extension(
            name=Path(ext_dir).name,
            source_path=ext_dir,
            _module=module,
        )

    try:
        with open(config_path, "r", encoding="utf-8") as f:
            config = json.load(f)
    except Exception as e:
        logger.error(f"Failed to read {config_path}: {e}")
        return None

    module = _load_extension_module(ext_dir)

    ext = Extension(
        name=config.get("name", Path(ext_dir).name),
        description=config.get("description", ""),
        version=config.get("version", "0.1.0"),
        source_path=ext_dir,
        _module=module,
    )

    # 从模块中提取工具和命令
    if module:
        if hasattr(module, "tools"):
            ext.tools = module.tools
        if hasattr(module, "commands"):
            ext.commands = module.commands
        if hasattr(module, "on_event"):
            ext.on_event = module.on_event

    return ext


def discover_extensions(cwd: str = "") -> list[Extension]:
    """发现所有可用的扩展。"""
    extensions = []

    # 1. 全局扩展
    global_ext_dir = os.path.join(AGENT_DIR, EXT_SUBDIR)
    if os.path.isdir(global_ext_dir):
        for item in os.listdir(global_ext_dir):
            ext_path = os.path.join(global_ext_dir, item)
            if os.path.isdir(ext_path):
                ext = _load_extension(ext_path)
                if ext:
                    extensions.append(ext)

    # 2. 项目本地扩展
    if cwd:
        local_ext_dir = os.path.join(cwd, EXT_DIR_NAME, EXT_SUBDIR)
        if os.path.isdir(local_ext_dir):
            for item in os.listdir(local_ext_dir):
                ext_path = os.path.join(local_ext_dir, item)
                if os.path.isdir(ext_path):
                    ext = _load_extension(ext_path)
                    if ext:
                        extensions.append(ext)

    return extensions


def get_extension_tools(extensions: list[Extension]) -> list[AgentTool]:
    """收集所有扩展提供的工具。"""
    tools = []
    for ext in extensions:
        tools.extend(ext.tools)
    return tools


def get_extension_commands(extensions: list[Extension]) -> list[SlashCommand]:
    """收集所有扩展提供的命令。"""
    commands = []
    for ext in extensions:
        commands.extend(ext.commands)
    return commands
