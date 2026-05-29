"""Rich-based terminal display helpers for the Quorum CLI."""

from rich.console import Console
from rich.markdown import Markdown
from rich.panel import Panel
from rich.rule import Rule
from rich.table import Table
from rich.text import Text

console = Console()

# Fallback color map — overridden by /api/agents response when available
DEFAULT_COLORS: dict[str, str] = {
    "architect":           "#4F6BFF",
    "security_expert":     "#F59E0B",
    "frontend_dev":        "#10B981",
    "performance_expert":  "#8B5CF6",
    "code_reviewer":       "#EF4444",
    "summarizer":          "#6B7280",
    "human":               "#FFFFFF",
    "system":              "#6B7280",
}

_agent_colors: dict[str, str] = {}


def set_agent_colors(colors: dict[str, str]) -> None:
    """Set dynamic agent colors from /api/agents response."""
    _agent_colors.clear()
    _agent_colors.update(colors)


def role_color(role_key: str) -> str:
    """Return a Rich-compatible hex color for a role_key."""
    if role_key in _agent_colors:
        return _agent_colors[role_key]
    return DEFAULT_COLORS.get(role_key, "#CCCCCC")


def role_name(role_key: str) -> str:
    """Human-readable name from role_key."""
    return role_key.replace("_", " ").title()


# ?? message rendering ??????????????????????????????????????????????

def render_agent_header(role_key: str) -> None:
    """Print a colored agent name header before a message."""
    color = role_color(role_key)
    name = role_name(role_key)
    console.print(f"\n[{color}][bold]{name}[/bold][/] ", end="")


def render_thinking_indicator(role_key: str) -> None:
    """Print a subtle thinking notice for an agent."""
    color = role_color(role_key)
    name = role_name(role_key)
    console.print(f"  [dim italic]{name} is thinking...[/]")


def render_message_body(content: str) -> None:
    """Render full agent message as Rich Markdown."""
    if not content.strip():
        return
    md = Markdown(content, code_theme="monokai")
    console.print(md)


def render_tool_call(tool_name: str, input_str: str = "", output_str: str = "") -> None:
    """Print a dimmed tool call line."""
    in_snippet = (input_str or "")[:100].replace("\n", " ")
    out_snippet = (output_str or "")[:200].replace("\n", " ")
    console.print(f"  [dim italic]? {tool_name}[/]")
    if in_snippet:
        console.print(f"  [dim]   in: {in_snippet}[/]")
    if out_snippet:
        console.print(f"  [dim]   out: {out_snippet}[/]")


# ?? streaming ??????????????????????????????????????????????????????

def render_streaming_chunk(chunk: str) -> None:
    """Print a word chunk without newline, no markup processing."""
    console.print(Text(chunk + " ", style=""), end="")


def render_streaming_flush() -> None:
    """Print newline to finalize streaming and prepare for Markdown."""
    console.print()


# ?? state indicators ???????????????????????????????????????????????

def render_confidence_gauge(score: float, old_score: float | None = None) -> None:
    """Render a mini confidence bar."""
    bar_width = 20
    filled = int(score / 100 * bar_width)
    bar = "?" * filled + "?" * (bar_width - filled)
    color = "green" if score >= 85 else ("yellow" if score >= 50 else "red")

    if old_score is not None:
        delta = score - old_score
        arrow = "?" if delta > 0 else ("?" if delta < 0 else "?")
        delta_color = "green" if delta > 0 else ("red" if delta < 0 else "dim")
        console.print(
            f"  [bold]Confidence:[/] [{color}]{bar}[/] {score:.0f}% "
            f"[{delta_color}]{arrow}{abs(delta):.0f}[/]"
        )
    else:
        console.print(f"  [bold]Confidence:[/] [{color}]{bar}[/] {score:.0f}%")


def render_phase_divider(old_phase: str, new_phase: str) -> None:
    """Print a Rule divider between phases."""
    label = f" {old_phase} ? {new_phase} "
    console.print(Rule(label, style="dim"))


def render_status_banner(status: str) -> None:
    """Colored banner for session status changes."""
    color_map = {
        "running": "green",
        "paused": "yellow",
        "completed": "bright_green",
        "failed": "red",
        "pending": "dim",
    }
    color = color_map.get(status, "white")
    console.print(f"  [{color}][bold]? {status.upper()}[/][/]")


def render_error(message: str) -> None:
    """Red bold error message."""
    console.print(f"\n[bold red]Error:[/] {message}")


def render_context_injected(project_root: str, context_summary: str) -> None:
    """Dimmed notice that project context was injected."""
    console.print(f"  [dim]? Project context injected from {project_root}[/]")
    if context_summary:
        console.print(f"  [dim]{context_summary[:200]}[/]")


# ?? layout helpers ?????????????????????????????????????????????????

def render_session_list(sessions: list[dict]) -> None:
    """Render a Rich Table of recent sessions."""
    if not sessions:
        console.print("  [dim]No sessions found.[/]")
        return

    table = Table(title="Sessions", box=None)
    table.add_column("UUID", style="dim", width=10)
    table.add_column("Title")
    table.add_column("Status")
    table.add_column("Confidence", justify="right", width=10)
    table.add_column("Created", style="dim", width=20)

    for s in sessions:
        uuid_short = s.get("session_uuid", "")[:8]
        title = (s.get("title") or "")[:60]
        status = s.get("status", "?")
        conf = s.get("confidence_score")
        conf_str = f"{conf:.0f}%" if conf is not None else "—"
        created = (s.get("created_at") or "")[:19]

        status_color = {"completed": "green", "running": "yellow",
                         "paused": "yellow", "failed": "red"}.get(status, "white")
        table.add_row(uuid_short, title, f"[{status_color}]{status}[/]", conf_str, created)

    console.print(table)


def render_agent_list(agents: list[dict]) -> None:
    """Render a Rich Table of available agents."""
    if not agents:
        console.print("  [dim]No agents found.[/]")
        return

    table = Table(title="Agents", box=None)
    table.add_column("Role Key", style="dim", width=16)
    table.add_column("Name", width=16)
    table.add_column("Description")
    table.add_column("Authority", justify="right", width=9)

    for a in agents:
        rk = a.get("role_key", "?")
        name = a.get("name", rk)
        desc = (a.get("description") or "")[:60]
        auth = a.get("authority_score", 0)
        color = role_color(rk)
        table.add_row(f"[{color}]{rk}[/]", name, desc, f"{auth:.1f}")

    console.print(table)


def render_token_stats(stats: list[dict] | dict) -> None:
    """Render a table of token usage."""
    sessions = stats if isinstance(stats, list) else [stats]
    if not sessions:
        console.print("  [dim]No token data.[/]")
        return

    table = Table(title="Token Usage", box=None)
    table.add_column("Session", style="dim", width=10)
    table.add_column("Agent")
    table.add_column("Messages", justify="right")
    table.add_column("Prompt", justify="right")
    table.add_column("Completion", justify="right")
    table.add_column("Total", justify="right")
    table.add_column("Model", style="dim", width=16)

    for sess in sessions:
        sid = sess.get("session_uuid", "")[:8]
        for a in sess.get("agents", []):
            agent = a.get("agent", "?")
            color = role_color(agent)
            table.add_row(
                sid,
                f"[{color}]{agent}[/]",
                str(a.get("messages", 0)),
                str(a.get("prompt_tokens", 0)),
                str(a.get("completion_tokens", 0)),
                str(a.get("total_tokens", 0)),
                a.get("model_name", "")[:16],
            )

    console.print(table)


def render_final_output(output: str, confidence: float) -> None:
    """Render the final output as a Rich Panel."""
    if not output.strip():
        return
    render_confidence_gauge(confidence)
    console.print()
    console.print(Rule("Final Output", style="bold"))
    if len(output) < 300:
        md = Markdown(output, code_theme="monokai")
        console.print(Panel(md, border_style="dim"))
    else:
        md = Markdown(output, code_theme="monokai")
        console.print(md)


def render_welcome() -> None:
    """Print the Quorum CLI welcome banner."""
    console.print()
    console.print(
        Panel.fit(
            "[bold]Quorum[/] — multi-agent collaboration\n"
            "[dim]Type a requirement to start, or /help for commands.[/]",
            border_style="dim",
        )
    )


def render_goodbye() -> None:
    """Print exit message."""
    console.print("\n[dim]Disconnected. Goodbye.[/]")


def render_help() -> None:
    """Print available slash commands."""
    console.print()
    console.print("[bold]Commands:[/]")
    console.print("  /new <requirement>   Start a new session")
    console.print("  /open <path>          Open a project directory")
    console.print("  /agents               List available agents")
    console.print("  /status               Show current session status")
    console.print("  /history              List recent sessions")
    console.print("  /pause                Pause the running session")
    console.print("  /resume               Resume a paused session")
    console.print("  /advance              Force-advance the session")
    console.print("  /tokens               Show token usage")
    console.print("  /quit                 Exit")
    console.print()
    console.print("[dim]Use @architect, @security_expert, etc. to target a specific agent.[/]")
    console.print()
