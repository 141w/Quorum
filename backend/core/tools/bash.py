"""run_command — 在工作区内执行 shell 命令。移植自 pi bash.ts"""

import asyncio
import os
import subprocess
import sys
from pathlib import Path

from core.agent_runtime import AgentTool, ToolResult
from core.tools import _workspace

DEFAULT_TIMEOUT = 30
MAX_OUTPUT = 50000  # 50KB 输出截断


async def _execute(tool_call_id, params, signal, on_update):
    command = params.get("command", "")
    timeout = min(params.get("timeout", DEFAULT_TIMEOUT), 120)

    if not command:
        return ToolResult(content="Error: command cannot be empty", is_error=True)

    cwd = str(_workspace) if _workspace else os.getcwd()

    # 安全检查：禁止危险命令
    dangerous = ["rm -rf /", "rm -rf /*", "mkfs", "dd if=", "> /dev/"]
    for pattern in dangerous:
        if pattern in command:
            return ToolResult(content=f"Error: dangerous command blocked: {command}", is_error=True)

    shell = True
    if sys.platform == "win32":
        exec_cmd = ["cmd", "/c", command]
    else:
        exec_cmd = ["bash", "-c", command]

    try:
        proc = await asyncio.create_subprocess_exec(
            *exec_cmd,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.STDOUT,
            cwd=cwd,
            env={**os.environ, "PYTHONDONTWRITEBYTECODE": "1"},
        )

        try:
            stdout, _ = await asyncio.wait_for(proc.communicate(), timeout=timeout)
        except asyncio.TimeoutError:
            proc.kill()
            await proc.wait()
            return ToolResult(
                content=f"Command timed out after {timeout}s",
                is_error=True,
            )

        output = stdout.decode("utf-8", errors="replace") if stdout else ""

        if len(output) > MAX_OUTPUT:
            output = output[:MAX_OUTPUT] + f"\n\n... (output truncated, {len(stdout)} bytes total)"

        exit_code = proc.returncode
        status = "success" if exit_code == 0 else f"exit code {exit_code}"

        result = f"$ {command}\n{output}\n[{status}]"
        return ToolResult(
            content=result,
            details={"command": command, "exit_code": exit_code, "cwd": cwd},
            is_error=exit_code != 0,
        )

    except FileNotFoundError:
        return ToolResult(content=f"Error: command not found: {command.split()[0]}", is_error=True)
    except Exception as e:
        return ToolResult(content=f"Error executing command: {e}", is_error=True)


run_command_tool = AgentTool(
    name="run_command",
    label="Run Command",
    description="Execute a shell command in the workspace directory. Use for building, testing, running scripts, git operations, etc.",
    parameters={
        "type": "object",
        "properties": {
            "command": {
                "type": "string",
                "description": "Shell command to execute",
            },
            "timeout": {
                "type": "integer",
                "description": "Timeout in seconds (default: 30, max: 120)",
            },
        },
        "required": ["command"],
    },
    _execute_fn=_execute,
)
