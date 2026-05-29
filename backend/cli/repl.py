"""Interactive REPL for the Quorum CLI."""

import asyncio
import re
from typing import Optional

from .client import APIClient, BackendError
from .display import (
    console,
    render_agent_list,
    render_context_injected,
    render_error,
    render_final_output,
    render_help,
    render_message_body,
    render_session_list,
    render_status_banner,
    render_token_stats,
    render_welcome,
)


def _make_event_handler(client: APIClient, done: asyncio.Event):
    """Same handler as one-shot but prints inline during REPL."""
    from .display import (
        render_agent_header,
        render_confidence_gauge,
        render_error,
        render_phase_divider,
        render_status_banner,
        render_streaming_chunk,
        render_streaming_flush,
        render_thinking_indicator,
        render_tool_call,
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
                agent_name = payload.get("from_agent", agent)
                if agent_name:
                    render_agent_header(agent_name)
                console.print(f"[dim]({payload.get('message_type', '')})[/]")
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
            console.print(f"  [dim]? {len(tasks)} tasks created[/]")

        # ?? pi-style tool execution events ??
        elif etype == "tool.execution.start":
            from .display import render_tool_execution_start
            render_tool_execution_start(
                payload.get("tool_name", "?"),
                payload.get("tool_label", ""),
                payload.get("args", {}),
            )

        elif etype == "tool.execution.end":
            from .display import render_tool_execution_end
            render_tool_execution_end(
                payload.get("tool_name", "?"),
                payload.get("result", ""),
                payload.get("success", True),
                payload.get("elapsed_ms", 0),
            )

        elif etype == "session.compacted":
            from .display import render_compaction_summary
            render_compaction_summary(
                payload.get("summary", ""),
                payload.get("messages_removed", 0),
                payload.get("tokens_saved", 0),
            )

        elif etype == "steering.injected":
            from .display import render_steering_queued
            render_steering_queued(payload.get("content", ""))

        else:
            pass

    return handle


# ?? slash command handlers ?????????????????????????????????????????

class ReplState:
    """Holds mutable REPL state."""
    def __init__(self):
        self.current_session: Optional[str] = None
        self.ws_task: Optional[asyncio.Task] = None
        self.session_complete: asyncio.Event = asyncio.Event()


async def cmd_open(client: APIClient, state: ReplState, args: str):
    """/open <path> — Open a project directory."""
    path = args.strip()
    if not path:
        console.print("  [dim]Usage: /open <path>[/]")
        return
    try:
        result = await client.open_project(path)
        console.print(f"  [dim]? Project opened: {result.get('root', path)}[/]")
    except BackendError as e:
        render_error(str(e))


async def cmd_agents(client: APIClient, state: ReplState, args: str):
    """/agents — List available agents."""
    try:
        agents = await client.list_agents()
        render_agent_list(agents)
    except BackendError as e:
        render_error(str(e))


async def cmd_status(client: APIClient, state: ReplState, args: str):
    """/status — Show current session status."""
    if not state.current_session:
        console.print("  [dim]No active session. Use /new to create one.[/]")
        return
    try:
        sess = await client.get_session(state.current_session)
        console.print(f"  UUID:       {sess.get('session_uuid', '?')}")
        console.print(f"  Title:      {sess.get('title', '?')}")
        console.print(f"  Status:     {sess.get('status', '?')}")
        conf = sess.get("confidence_score")
        console.print(f"  Confidence: {conf:.0f}%" if conf is not None else "  Confidence: —")
    except BackendError as e:
        render_error(str(e))


async def cmd_history(client: APIClient, state: ReplState, args: str):
    """/history — List recent sessions."""
    try:
        sessions = await client.list_sessions(0, 15)
        render_session_list(sessions)
    except BackendError as e:
        render_error(str(e))


async def cmd_new(client: APIClient, state: ReplState, args: str):
    """/new <requirement> — Create and start a new session."""
    requirement = args.strip()
    if not requirement:
        console.print("  [dim]Usage: /new <requirement>[/]")
        return

    # Clean up any existing session
    if state.ws_task:
        await client.disconnect_ws()
        state.ws_task.cancel()
        try:
            await state.ws_task
        except asyncio.CancelledError:
            pass
        state.ws_task = None

    try:
        session = await client.create_session(requirement)
        state.current_session = session.session_uuid
        state.session_complete.clear()
        console.print(f"  [dim]Session: {session.session_uuid[:8]}...[/]")

        await client.start_session(session.session_uuid)
        render_status_banner("running")

        handler = _make_event_handler(client, state.session_complete)
        state.ws_task = asyncio.create_task(
            client.connect_ws(session.session_uuid, handler)
        )

    except BackendError as e:
        render_error(str(e))
        state.current_session = None


async def cmd_pause(client: APIClient, state: ReplState, args: str):
    """/pause — Pause the running session."""
    if not state.current_session:
        console.print("  [dim]No active session.[/]")
        return
    try:
        await client.pause_session(state.current_session)
        render_status_banner("paused")
    except BackendError as e:
        render_error(str(e))


async def cmd_resume(client: APIClient, state: ReplState, args: str):
    """/resume — Resume a paused session."""
    if not state.current_session:
        console.print("  [dim]No active session.[/]")
        return
    try:
        await client.resume_session(state.current_session)
        render_status_banner("running")
        state.session_complete.clear()
        handler = _make_event_handler(client, state.session_complete)
        state.ws_task = asyncio.create_task(
            client.connect_ws(state.current_session, handler)
        )
    except BackendError as e:
        render_error(str(e))


async def cmd_advance(client: APIClient, state: ReplState, args: str):
    """/advance — Force-advance the session."""
    if not state.current_session:
        console.print("  [dim]No active session.[/]")
        return
    try:
        await client.force_advance(state.current_session)
        render_status_banner("advancing")
    except BackendError as e:
        render_error(str(e))


async def cmd_tokens(client: APIClient, state: ReplState, args: str):
    """/tokens [session_uuid] — Show token usage."""
    uuid = args.strip() or state.current_session
    try:
        stats = await client.get_token_stats(uuid or None)
        render_token_stats(stats)
    except BackendError as e:
        render_error(str(e))


async def cmd_compact(client: APIClient, state: ReplState, args: str):
    """/compact — Manually compact the session context."""
    if not state.current_session:
        console.print("  [dim]No active session.[/]")
        return
    try:
        await client.send_action(state.current_session, "compact")
        console.print("  [dim]Compaction requested...[/]")
    except BackendError as e:
        render_error(str(e))


async def cmd_fork(client: APIClient, state: ReplState, args: str):
    """/fork — Fork the current session."""
    if not state.current_session:
        console.print("  [dim]No active session to fork.[/]")
        return
    try:
        result = await client.send_action(state.current_session, "fork")
        new_id = result.get("new_session_id", "?")
        from .display import render_session_fork
        render_session_fork(new_id)
    except BackendError as e:
        render_error(str(e))


async def cmd_skill(client: APIClient, state: ReplState, args: str):
    """/skill — List discovered skills."""
    try:
        # Skills are loaded from local discovery
        from core.skills import discover_skills
        skills = discover_skills()
        from .display import render_skill_list
        render_skill_list([{"name": s.name, "description": s.description, "source_path": s.source_path} for s in skills])
    except Exception as e:
        render_error(str(e))


SLASH_COMMANDS = {
    "/open":    cmd_open,
    "/agents":  cmd_agents,
    "/status":  cmd_status,
    "/history": cmd_history,
    "/new":     cmd_new,
    "/pause":   cmd_pause,
    "/resume":  cmd_resume,
    "/advance": cmd_advance,
    "/tokens":  cmd_tokens,
    "/compact": cmd_compact,
    "/fork":    cmd_fork,
    "/skill":   cmd_skill,
    "/help":    None,
}


# ?? REPL loop ??????????????????????????????????????????????????????

async def repl_loop(client: APIClient):
    """Main REPL loop: prompt ? dispatch ? repeat."""
    state = ReplState()

    while True:
        try:
            raw = await asyncio.get_event_loop().run_in_executor(
                None, input, "quorum> "
            )
        except EOFError:
            console.print()
            break

        raw = raw.strip()
        if not raw:
            continue

        # Slash commands
        if raw.startswith("/"):
            parts = raw.split(maxsplit=1)
            cmd = parts[0].lower()
            args = parts[1] if len(parts) > 1 else ""

            if cmd == "/quit" or cmd == "/exit":
                break

            if cmd == "/help":
                render_help()
                continue

            handler = SLASH_COMMANDS.get(cmd)
            if handler:
                try:
                    await handler(client, state, args)
                except Exception as e:
                    render_error(str(e))
            else:
                console.print(f"  [dim]Unknown command: {cmd}. Type /help for commands.[/]")
            continue

        # Normal message — send as chat
        if not state.current_session:
            # No session ? create one
            await cmd_new(client, state, raw)
        else:
            # Send chat message
            target_agent = None
            content = raw
            m = re.match(r'@(\\w+)\\s*(.*)', raw)
            if m:
                target_agent = m.group(1)
                content = m.group(2).strip() or content

            try:
                await client.send_chat(state.current_session, content, target_agent)
            except BackendError as e:
                render_error(str(e))

    # Cleanup
    if state.ws_task:
        await client.disconnect_ws()
        state.ws_task.cancel()
        try:
            await state.ws_task
        except asyncio.CancelledError:
            pass
