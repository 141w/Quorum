"""Quorum CLI — multi-agent collaboration terminal client."""

import asyncio
import atexit
import os
import signal
import subprocess
import sys
import time
from pathlib import Path
from typing import Optional

import typer

from .client import APIClient, BackendError
from .display import (
    console,
    render_agent_list,
    render_context_injected,
    render_error,
    render_final_output,
    render_goodbye,
    render_session_list,
    render_status_banner,
    render_token_stats,
    render_welcome,
    set_agent_colors,
)
from .repl import repl_loop

app = typer.Typer(
    name="quorum",
    help="Quorum — multi-agent consensus from your terminal.",
)

# ?? backend lifecycle ?????????????????????????????????????????????

_backend_proc: Optional[subprocess.Popen] = None


def _find_backend_dir() -> Path:
    """Find the backend directory from the cli package location."""
    return Path(__file__).parent.parent


def _check_python_has_backend_deps(python_exe: str) -> bool:
    """Check if a Python executable has the minimum deps to run the backend."""
    try:
        result = subprocess.run(
            [python_exe, "-c", "import pydantic_settings, sqlmodel, uvicorn"],
            capture_output=True, timeout=10,
        )
        return result.returncode == 0
    except Exception:
        return False


def _find_backend_python(log_fp=None) -> str:
    """Find a Python with backend dependencies.

    pipx 安装的 CLI 可能缺少 pydantic_settings/crewai 等依赖，
    需要按优先级搜索有完整依赖的 Python。
    """
    candidates = []

    # 1. 当前 CLI 的 Python（pipx/conda 都可能）
    candidates.append(sys.executable)

    # 2. conda base
    conda_base = Path.home() / "miniconda3" / "python.exe"
    if sys.platform == "win32" and conda_base.exists():
        candidates.append(str(conda_base))

    # 3. conda envs
    conda_envs_dir = Path.home() / "miniconda3" / "envs"
    if conda_envs_dir.exists():
        for env_dir in conda_envs_dir.iterdir():
            python_path = env_dir / "python.exe" if sys.platform == "win32" else env_dir / "bin" / "python"
            if python_path.exists():
                candidates.append(str(python_path))

    # 4. PATH 中的 python
    if sys.platform == "win32":
        import shutil
        path_python = shutil.which("python")
        if path_python:
            candidates.append(path_python)

    for python_exe in candidates:
        if _check_python_has_backend_deps(python_exe):
            if log_fp:
                log_fp.write(f"Using Python: {python_exe}\n")
                log_fp.flush()
            return python_exe

    # Fallback: 返回 sys.executable 并在日志中警告
    if log_fp:
        log_fp.write(f"WARNING: No Python found with backend deps, falling back to: {sys.executable}\n")
        log_fp.flush()
    return sys.executable


def _start_backend(host: str, port: int) -> subprocess.Popen:
    """Start the backend as a background subprocess."""
    backend_dir = _find_backend_dir()
    env = os.environ.copy()
    env["BACKEND_HOST"] = host
    env["BACKEND_PORT"] = str(port)

    # 确保 Python 能找到 backend 模块，无论从哪里启动
    pythonpath = env.get("PYTHONPATH", "")
    backend_parent = str(backend_dir.parent)
    if pythonpath:
        env["PYTHONPATH"] = f"{backend_parent}{os.pathsep}{pythonpath}"
    else:
        env["PYTHONPATH"] = backend_parent

    # 日志文件记录启动输出
    log_dir = Path.home() / ".quorum" / "logs"
    log_dir.mkdir(parents=True, exist_ok=True)
    log_file = log_dir / "backend.log"
    log_fp = open(log_file, "w", encoding="utf-8")

    creationflags = subprocess.CREATE_NO_WINDOW if sys.platform == "win32" else 0

    # 查找能运行后端的 Python（可能和 CLI 的 Python 不同）
    # pipx 安装的 CLI 可能缺少 pydantic_settings/crewai 等依赖，
    # 需要回退到 conda 等有完整依赖的环境
    python_exe = _find_backend_python(log_fp)

    # 检查 uvicorn 是否可用
    try:
        subprocess.run([python_exe, "-m", "uvicorn", "--version"],
                       capture_output=True, check=True, timeout=10)
    except (subprocess.CalledProcessError, FileNotFoundError, subprocess.TimeoutExpired):
        log_fp.write(f"ERROR: uvicorn not found in Python environment: {python_exe}\n")
        log_fp.write("Please ensure uvicorn is installed: pip install uvicorn\n")
        log_fp.flush()
        raise RuntimeError(f"uvicorn not found. Please ensure it's installed in the Python environment: {python_exe}")

    proc = subprocess.Popen(
        [python_exe, "-m", "uvicorn", "main:app",
         "--host", host, "--port", str(port)],
        cwd=str(backend_dir),
        env=env,
        stdout=log_fp,
        stderr=subprocess.STDOUT,
        creationflags=creationflags,
    )
    # 保存日志文件句柄，避免被垃圾回收
    proc._log_fp = log_fp
    return proc


async def _wait_for_backend(host: str, port: int, timeout: float = 20.0) -> bool:
    """Poll /health until backend responds or timeout."""
    import httpx
    # Windows 上 localhost 可能解析到 IPv6 [::1]，但 uvicorn 只监听 IPv4
    # 强制使用 127.0.0.1 确保 IPv4 连接
    connect_host = "127.0.0.1" if host in ("localhost", "0.0.0.0") else host
    url = f"http://{connect_host}:{port}/health"
    deadline = time.monotonic() + timeout
    async with httpx.AsyncClient() as client:
        while time.monotonic() < deadline:
            try:
                resp = await client.get(url, timeout=2.0)
                if resp.status_code == 200:
                    return True
            except Exception:
                pass
            await asyncio.sleep(0.5)
    return False


async def _ensure_backend(host: str, port: int) -> bool:
    """Ensure backend is running. Start it if not. Returns True if backend is reachable."""
    global _backend_proc

    import httpx
    # Windows 上 localhost 可能解析到 IPv6 [::1]，但 uvicorn 只监听 IPv4
    connect_host = "127.0.0.1" if host in ("localhost", "0.0.0.0") else host
    url = f"http://{connect_host}:{port}/health"
    try:
        async with httpx.AsyncClient() as client:
            resp = await client.get(url, timeout=2.0)
            if resp.status_code == 200:
                return True  # already running
    except Exception:
        pass

    # Not running — start it
    console.print(f"[dim]Starting backend on {host}:{port}...[/]", end=" ")
    _backend_proc = _start_backend(host, port)

    if await _wait_for_backend(host, port):
        console.print("[green]ready[/]")
        return True
    else:
        log_file = Path.home() / ".quorum" / "logs" / "backend.log"
        console.print(f"[red]timed out[/]")
        console.print(f"[dim]Check logs: {log_file}[/]")

        # 显示日志最后几行帮助诊断
        if log_file.exists():
            try:
                with open(log_file, 'r', encoding='utf-8') as f:
                    lines = f.readlines()
                    if lines:
                        console.print("[dim]Last log lines:[/]")
                        for line in lines[-10:]:
                            console.print(f"[dim]  {line.rstrip()}[/]")
            except Exception:
                pass

        _stop_backend()
        return False


def _stop_backend() -> None:
    """Stop the backend if we started it."""
    global _backend_proc
    if _backend_proc is None:
        return
    proc = _backend_proc
    _backend_proc = None
    try:
        if sys.platform == "win32":
            proc.terminate()
        else:
            proc.send_signal(signal.SIGTERM)
        try:
            proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            proc.kill()
    except Exception:
        pass


atexit.register(_stop_backend)


# ?? event handler factory ??????????????????????????????????????

def _make_event_handler(client: APIClient, done: asyncio.Event):
    """Create a WS event handler that renders to the terminal."""
    from .display import (
        render_agent_header,
        render_confidence_gauge,
        render_message_body,
        render_phase_divider,
        render_streaming_chunk,
        render_streaming_flush,
        render_thinking_indicator,
        render_tool_call,
        render_context_injected,
    )

    buf = ""
    agent = ""

    def handle(event: dict):
        nonlocal buf, agent
        etype = event.get("type", "")
        payload = event.get("payload", {})

        if etype == "agent.thinking":
            render_thinking_indicator(payload.get("agent", "?"))

        elif etype == "agent.message.start":
            buf = ""
            agent = payload.get("from_agent", "")

        elif etype == "agent.message.chunk":
            chunk = payload.get("chunk", "")
            buf += chunk + " "
            render_streaming_chunk(chunk)

        elif etype == "agent.tool_call":
            render_tool_call(
                payload.get("tool") or payload.get("tool_name", "?"),
                payload.get("input", ""),
                payload.get("output", ""),
            )

        elif etype == "agent.message.done":
            render_streaming_flush()
            content = payload.get("content", buf)
            if content.strip():
                msg_type = payload.get("message_type", "")
                agent_name = payload.get("from_agent", agent)
                if agent_name:
                    render_agent_header(agent_name)
                console.print(f"[dim]({msg_type})[/]")
                render_message_body(content)
            buf = ""
            agent = ""

        elif etype == "confidence.updated":
            render_confidence_gauge(
                payload.get("new_confidence", 50),
                payload.get("old_confidence"),
            )

        elif etype == "phase.changed":
            render_phase_divider(
                payload.get("old_phase", ""),
                payload.get("new_phase", ""),
            )

        elif etype == "session.status":
            render_status_banner(payload.get("status", "?"))

        elif etype == "session.completed":
            render_status_banner("completed")
            final = payload.get("final_output", "")
            conf = payload.get("confidence_score", 50)
            if final:
                render_final_output(final, conf)
            done.set()

        elif etype == "session.paused":
            render_status_banner("paused")
            done.set()

        elif etype == "error":
            render_error(payload.get("message", "Unknown error"))
            done.set()

        elif etype == "context.injected":
            render_context_injected(
                payload.get("project_root", ""),
                payload.get("context", ""),
            )

        elif etype == "session.tasks_decomposed":
            tasks = payload.get("tasks", [])
            console.print(f"  [dim]{len(tasks)} tasks created[/]")

        elif etype in ("vote.started", "vote.result"):
            console.print(f"  [dim][{etype}][/]")

        else:
            pass

    return handle


# ?? async implementations ??????????????????????????????????

async def _run_one_shot(
    requirement: str,
    project: str | None,
    agents_str: str | None,
    host: str,
    port: int,
) -> None:
    if not await _ensure_backend(host, port):
        render_error(f"Backend not reachable at http://{host}:{port}")
        sys.exit(1)

    base_url = f"http://{host}:{port}"

    async with APIClient(base_url) as client:
        await client.fetch_agent_colors()
        set_agent_colors(client.agent_colors)

        if project:
            try:
                result = await client.open_project(project)
                console.print(f"  [dim]Project: {result.get('root', project)}[/]")
            except BackendError as e:
                render_error(f"Cannot open project: {e}")
                sys.exit(1)

        agent_roles = None
        if agents_str:
            agent_roles = [a.strip() for a in agents_str.split(",") if a.strip()]

        try:
            session = await client.create_session(requirement, agent_roles)
        except BackendError as e:
            render_error(f"Failed to create session: {e}")
            sys.exit(1)

        console.print(f"  [dim]Session: {session.session_uuid[:8]}...[/]")

        try:
            await client.start_session(session.session_uuid)
        except BackendError as e:
            render_error(f"Failed to start session: {e}")
            sys.exit(1)

        render_status_banner("running")

        done = asyncio.Event()
        handler = _make_event_handler(client, done)

        ws_task = asyncio.create_task(client.connect_ws(session.session_uuid, handler))

        try:
            await done.wait()
        except KeyboardInterrupt:
            console.print("\n  [yellow]Interrupted. Disconnecting...[/]")
        finally:
            await client.disconnect_ws()
            ws_task.cancel()
            try:
                await ws_task
            except asyncio.CancelledError:
                pass


async def _run_repl(
    project: str | None,
    host: str,
    port: int,
) -> None:
    if not await _ensure_backend(host, port):
        render_error(f"Backend not reachable at http://{host}:{port}")
        sys.exit(1)

    base_url = f"http://{host}:{port}"

    async with APIClient(base_url) as client:
        await client.fetch_agent_colors()
        set_agent_colors(client.agent_colors)

        if project:
            try:
                result = await client.open_project(project)
                console.print(f"  [dim]Project: {result.get('root', project)}[/]")
            except BackendError as e:
                render_error(f"Cannot open project: {e}")

        render_welcome()
        try:
            await repl_loop(client)
        except KeyboardInterrupt:
            console.print()
        finally:
            render_goodbye()


async def _run_history(host: str, port: int, limit: int) -> None:
    if not await _ensure_backend(host, port):
        render_error(f"Backend not reachable at http://{host}:{port}")
        sys.exit(1)

    base_url = f"http://{host}:{port}"
    async with APIClient(base_url) as client:
        try:
            sessions = await client.list_sessions(0, limit)
            render_session_list(sessions)
        except BackendError as e:
            render_error(str(e))
            sys.exit(1)


async def _run_agents(host: str, port: int) -> None:
    if not await _ensure_backend(host, port):
        render_error(f"Backend not reachable at http://{host}:{port}")
        sys.exit(1)

    base_url = f"http://{host}:{port}"
    async with APIClient(base_url) as client:
        try:
            agents = await client.list_agents()
            render_agent_list(agents)
        except BackendError as e:
            render_error(str(e))
            sys.exit(1)


async def _run_tokens(host: str, port: int, session_uuid: str | None) -> None:
    if not await _ensure_backend(host, port):
        render_error(f"Backend not reachable at http://{host}:{port}")
        sys.exit(1)

    base_url = f"http://{host}:{port}"
    async with APIClient(base_url) as client:
        try:
            stats = await client.get_token_stats(session_uuid)
            render_token_stats(stats)
        except BackendError as e:
            render_error(str(e))
            sys.exit(1)


# ?? Typer commands ??????????????????????????????????????????

@app.command(name="run", help="One-shot: submit a requirement and stream results.")
def run_command(
    requirement: str = typer.Argument(..., help="The requirement to analyze."),
    project: Optional[str] = typer.Option(None, "--project", "-p", help="Path to project directory."),
    agents: Optional[str] = typer.Option(None, "--agents", "-a", help="Comma-separated agent role_keys."),
    host: str = typer.Option("127.0.0.1", "--host", "-h", help="Backend host."),
    port: int = typer.Option(8000, "--port", "-P", help="Backend port."),
):
    """Submit a requirement, start a session, stream results to terminal."""
    asyncio.run(_run_one_shot(requirement, project, agents, host, port))


@app.command(name="repl", help="Start interactive REPL mode.")
def repl_command(
    project: Optional[str] = typer.Option(None, "--project", "-p", help="Path to project directory."),
    host: str = typer.Option("127.0.0.1", "--host", "-h", help="Backend host."),
    port: int = typer.Option(8000, "--port", "-P", help="Backend port."),
):
    """Start the interactive REPL with slash commands and @mentions."""
    asyncio.run(_run_repl(project, host, port))


@app.command(name="history", help="List recent sessions.")
def history_command(
    host: str = typer.Option("127.0.0.1", "--host", "-h"),
    port: int = typer.Option(8000, "--port", "-P"),
    limit: int = typer.Option(20, "--limit", "-n", help="Number of sessions to show."),
):
    """List recent sessions from the backend."""
    asyncio.run(_run_history(host, port, limit))


@app.command(name="agents", help="List available agents.")
def agents_command(
    host: str = typer.Option("127.0.0.1", "--host", "-h"),
    port: int = typer.Option(8000, "--port", "-P"),
):
    """List all registered agents."""
    asyncio.run(_run_agents(host, port))


@app.command(name="tokens", help="Show token usage.")
def tokens_command(
    session_uuid: Optional[str] = typer.Option(None, "--session", "-s", help="Session UUID. Omit for all sessions."),
    host: str = typer.Option("127.0.0.1", "--host", "-h"),
    port: int = typer.Option(8000, "--port", "-P"),
):
    """Show token usage for a session or across all sessions."""
    asyncio.run(_run_tokens(host, port, session_uuid))


async def _prepare_tui(
    requirement: str,
    project: str | None,
    agents_str: str | None,
    host: str,
    port: int,
) -> tuple["APIClient", "SessionInfo", str, str]:
    """Async preparation: start backend, create session, return client+session."""
    from .tui import QuorumTUI

    if not await _ensure_backend(host, port):
        render_error(f"Backend not reachable at http://{host}:{port}")
        sys.exit(1)

    base_url = f"http://{host}:{port}"

    client = APIClient(base_url)
    await client.__aenter__()
    await client.fetch_agent_colors()

    # Auto-detect workspace: use project arg, or fall back to cwd
    if not project:
        import os
        cwd = os.getcwd()
        # Only bind if cwd is not the backend dir itself
        backend_dir = str(_find_backend_dir())
        if cwd != backend_dir and not cwd.startswith(backend_dir + os.sep):
            project = cwd

    if project:
        try:
            result = await client.open_project(project)
            console.print(f"  [dim]Project: {result.get('root', project)}[/]")
        except BackendError as e:
            console.print(f"  [dim yellow]Project open failed: {e}[/]")

    if not requirement:
        if project:
            requirement = f"Analyze the project in {project} and provide recommendations"
        else:
            requirement = "Design a software system — type your requirement in the chat input below"

    agent_roles = None
    if agents_str:
        agent_roles = [a.strip() for a in agents_str.split(",") if a.strip()]

    try:
        session = await client.create_session(requirement, agent_roles)
    except BackendError as e:
        render_error(f"Failed to create session: {e}")
        sys.exit(1)

    # Bind workspace to session so agents can read/write files
    if project:
        try:
            await client._request(
                "POST",
                f"/api/sessions/{session.session_uuid}/workspace",
                json={"path": project},
            )
            console.print(f"  [dim green]Workspace bound: {project}[/]")
        except BackendError:
            console.print(f"  [dim yellow]Workspace bind failed (agents won't have file access)[/]")

    try:
        await client.start_session(session.session_uuid)
    except BackendError as e:
        render_error(f"Failed to start session: {e}")
        sys.exit(1)

    return client, session, requirement, project or ""


def _launch_tui(requirement: str, project: str | None, agents_str: str | None, host: str, port: int):
    """Sync entry point: prepare then run TUI (Textual owns the event loop)."""
    from .tui import QuorumTUI

    # Phase 1: async prep in its own event loop
    client, session, req, project_root = asyncio.run(
        _prepare_tui(requirement, project, agents_str, host, port)
    )

    # Phase 2: Textual takes over — it runs its own asyncio.run() internally
    try:
        app = QuorumTUI(client, session, req, project_root)
        app.run()
    finally:
        # Clean up the HTTP client
        try:
            asyncio.run(client.__aexit__(None, None, None))
        except Exception:
            pass


@app.command(name="tui", help="Launch terminal UI mode (requires textual).")
def tui_command(
    requirement: str = typer.Argument("", help="The requirement to analyze."),
    project: Optional[str] = typer.Option(None, "--project", "-p", help="Path to project directory."),
    agents: Optional[str] = typer.Option(None, "--agents", "-a", help="Comma-separated agent role_keys."),
    host: str = typer.Option("127.0.0.1", "--host", "-h", help="Backend host."),
    port: int = typer.Option(8000, "--port", "-P", help="Backend port."),
):
    """Launch the Textual TUI for interactive multi-agent sessions."""
    _launch_tui(requirement, project, agents, host, port)


# ?? default dispatch ??????????????????????????????????

@app.callback(invoke_without_command=True)
def default_callback(ctx: typer.Context):
    """
    Default: no subcommand + no args ? TUI. With args ? one-shot.
    Backend auto-starts if not running.
    """
    if ctx.invoked_subcommand is not None:
        return

    args = [a for a in sys.argv[1:] if not a.startswith("-")]
    if not args:
        try:
            _launch_tui("", None, None, "127.0.0.1", 8000)
        except ImportError:
            asyncio.run(_run_repl(None, "127.0.0.1", 8000))
    else:
        asyncio.run(_run_one_shot(" ".join(args), None, None, "127.0.0.1", 8000))


def main():
    """Entry point."""
    app()


if __name__ == "__main__":
    main()
