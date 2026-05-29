"""每个 Agent 的工具分配配置。工具实例在首次调用时懒加载，缺失 API Key 时自动跳过。"""

import logging

logger = logging.getLogger(__name__)

_TOOLS_LOADED = False
_AGENT_TOOLS: dict[str, list] = {}


def _safe_init(tool_cls, *args, **kwargs):
    """实例化工具，失败时返回 None 并记录日志。"""
    try:
        return tool_cls(*args, **kwargs)
    except Exception as e:
        logger.debug(f"{tool_cls.__name__} unavailable: {e}")
        return None


def _load_tools():
    """延迟加载 CrewAI 工具（首次调用 get_agent_tools 时触发）。"""
    global _TOOLS_LOADED, _AGENT_TOOLS
    if _TOOLS_LOADED:
        return
    _TOOLS_LOADED = True

    try:
        from crewai_tools import (
            SerperDevTool,
            FileWriterTool,
            FileReadTool,
            WebsiteSearchTool,
            RagTool,
            DirectoryReadTool,
        )
    except ImportError:
        logger.debug("crewai-tools not installed, tools unavailable")
        return

    # 逐个安全实例化
    serper = _safe_init(SerperDevTool)
    file_writer = _safe_init(FileWriterTool)
    file_reader = _safe_init(FileReadTool)
    website_search = _safe_init(WebsiteSearchTool)
    rag = _safe_init(RagTool)
    dir_reader = _safe_init(DirectoryReadTool)

    _AGENT_TOOLS = {}
    _AGENT_TOOLS["architect"] = [t for t in [serper, file_writer, dir_reader, rag] if t]
    _AGENT_TOOLS["security_expert"] = [t for t in [serper, website_search, rag] if t]
    _AGENT_TOOLS["frontend_dev"] = [t for t in [serper, file_writer, dir_reader, rag] if t]
    _AGENT_TOOLS["performance_expert"] = [t for t in [serper, dir_reader, rag] if t]
    _AGENT_TOOLS["code_reviewer"] = [t for t in [file_reader, dir_reader, rag] if t]
    _AGENT_TOOLS["summarizer"] = [t for t in [file_writer, file_reader, rag] if t]

    loaded = {k: [type(t).__name__ for t in v] for k, v in _AGENT_TOOLS.items()}
    logger.info(f"CrewAI tools loaded: {loaded}")


def get_agent_tools(role_key: str, project_root: str | None = None) -> list:
    """获取指定 Agent 的工具列表。project_root 用于沙箱化文件工具和 Shell 工具。"""
    _load_tools()

    tools = _AGENT_TOOLS.get(role_key, [])
    result = list(tools)

    # 添加 Shell 工具（所有 Agent 共享，project_root 确保在项目目录执行）
    if project_root:
        try:
            from agents.shell_tool import get_shell_tool
            shell_tool = get_shell_tool(project_root=project_root)
            if shell_tool:
                result.append(shell_tool)
        except Exception:
            logger.warning("Failed to load ShellTool", exc_info=True)

    if not project_root:
        return result

    # 为项目目录重建文件相关工具（沙箱化）
    rebuilt = []
    for t in result:
        tname = type(t).__name__
        if tname == "FileWriterTool":
            try:
                from crewai_tools import FileWriterTool as FWT
                rebuilt.append(FWT(directory=project_root))
            except Exception:
                rebuilt.append(t)
        elif tname == "FileReadTool":
            try:
                from crewai_tools import FileReadTool as FRT
                rebuilt.append(FRT(directory=project_root))
            except Exception:
                rebuilt.append(t)
        else:
            rebuilt.append(t)
    return rebuilt


# ?? 执行阶段工具 ??????????????????????????????????????????????

def get_execution_tools(role_key: str, project_root: str) -> list:
    """获取执行阶段的工具列表：所有 Agent 均获得完整文件读写+命令执行能力。

    执行阶段不同于讨论阶段——每个 Agent 都需要能写代码和跑命令。
    讨论阶段的工具限制（architect 只读等）不适用于执行。
    """
    import tools.file_tools as ft
    from tools.file_tools import read_file, write_file, list_directory, run_command, search_in_files

    ft.set_workspace(project_root)

    # 执行阶段：所有 Agent 统一获得完整工具集
    tools = [read_file, write_file, list_directory, run_command, search_in_files]

    try:
        from agents.shell_tool import get_shell_tool
        shell_tool = get_shell_tool(project_root=project_root)
        if shell_tool:
            tools.append(shell_tool)
    except Exception:
        logger.warning("Failed to load ShellTool for execution", exc_info=True)

    return tools


# ?? pi 风格执行工具（AgentTool 实例）??????????????????????????????

def get_runtime_execution_tools(project_root: str) -> list:
    """获取 pi 风格的 AgentTool 实例列表（用于 agent_run）。"""
    try:
        from core.tools import get_builtin_tools
        return get_builtin_tools(project_root)
    except Exception as e:
        logger.warning(f"Failed to load runtime tools: {e}")
        return []
