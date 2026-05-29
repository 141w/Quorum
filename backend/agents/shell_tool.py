"""Shell 命令执行工具 — 兼容 CrewAI 和 LangChain 两种模式。"""

import os
from typing import Optional

# CrewAI 模式的 ShellTool（仅 crewai 已安装时可用）
_crewai_shell_tool = None


def get_shell_tool(project_root: str = ""):
    """获取 Shell 工具实例。优先 CrewAI ShellTool，降级为 LangChain @tool。"""
    global _crewai_shell_tool

    try:
        from crewai.tools import BaseTool
        from pydantic import BaseModel, Field
        from typing import Type

        class ShellInput(BaseModel):
            command: str = Field(description="要执行的终端命令")

        class CrewAIShellTool(BaseTool):
            name: str = "Shell"
            description: str = "在项目目录中执行终端命令。可用命令：git/python/npm/node/pytest/ruff/ls/cat/echo 等"
            args_schema: Type[BaseModel] = ShellInput
            project_root: str = ""

            def _run(self, command: str) -> str:
                from services.command_service import run_command
                cwd = self.project_root or os.getcwd()
                result = run_command(command, cwd=cwd)
                if result.get("error"):
                    return f"[ERROR] {result['error']}"
                output = result.get("stdout", "")
                if result.get("stderr"):
                    output += f"\n[STDERR]\n{result['stderr']}"
                return output or f"(exit {result.get('exit_code', 0)})"

        tool = CrewAIShellTool(project_root=project_root)
        return tool
    except ImportError:
        pass

    # 降级：LangChain @tool
    from langchain_core.tools import tool as lc_tool

    @lc_tool
    def shell(command: str) -> str:
        """在项目目录中执行终端命令。可用：git/python/npm/node/pytest/ruff/ls/cat/echo"""
        from services.command_service import run_command
        cwd = project_root or os.getcwd()
        result = run_command(command, cwd=cwd)
        if result.get("error"):
            return f"[ERROR] {result['error']}"
        output = result.get("stdout", "")
        if result.get("stderr"):
            output += f"\n[STDERR]\n{result['stderr']}"
        return output or f"(exit {result.get('exit_code', 0)})"

    return shell
