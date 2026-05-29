"""Quorum TUI — terminal user interface using Textual."""

import asyncio
from datetime import datetime
from pathlib import Path
from typing import Optional

try:
    from textual.app import App, ComposeResult
    from textual.widgets import Static, Input, DirectoryTree, TextArea
    from textual.containers import Horizontal, Vertical, ScrollableContainer
    from textual import work
    from textual.binding import Binding
    from textual.screen import Screen
except ImportError:
    raise ImportError("Textual is required. Install with: pip install textual")

from rich.syntax import Syntax
from rich.columns import Columns
from rich.panel import Panel
from rich.text import Text

from .client import APIClient, BackendError, SessionInfo

AGENT_COLORS = {
    "architect": "#4f6bff",
    "security_expert": "#f59e0b",
    "frontend_dev": "#10b981",
    "code_reviewer": "#8b5cf6",
    "performance_expert": "#ec4899",
    "summarizer": "#6b7280",
}

MSG_COLORS = {
    "PROPOSE": "#79b8ff",
    "CHALLENGE": "#f85149",
    "SUPPORT": "#3fb950",
    "RESPOND": "#e3b341",
    "CONCLUDE": "#bc8cff",
    "HUMAN": "#58a6ff",
    "QUESTION": "#8b949e",
}


class FileViewerScreen(Screen):
    """Full-screen file editor with syntax highlighting via TextArea."""

    BINDINGS = [
        Binding("ctrl+s", "save_file", "Save"),
        Binding("ctrl+f", "start_search", "Search"),
        Binding("ctrl+h", "start_replace", "Replace"),
        Binding("escape", "close_viewer", "Close"),
        Binding("d", "view_diff", "Diff"),
    ]

    CSS = """
    FileViewerScreen { layout: vertical; }
    #editor-header { height: 1; background: $surface; padding: 0 1; }
    #editor-area { height: 1fr; }
    #search-bar { height: 3; background: $surface; dock: bottom; padding: 0 1; layout: horizontal; border-top: solid $primary; }
    #search-bar Input { width: 1fr; }
    #search-prompt { width: 2; padding: 1 0; color: #f59e0b; }
    """

    def __init__(self, file_path: str, file_changes: dict | None = None):
        super().__init__()
        self.file_path = file_path
        self.file_changes = file_changes or {}
        self._original_content = ""
        self._unsaved = False
        self._search_mode = None  # None, "search", "replace"

    def _detect_language(self) -> str:
        ext_map = {
            ".py": "python", ".ts": "javascript", ".js": "javascript",
            ".vue": "html", ".html": "html", ".css": "css",
            ".json": "json", ".md": "markdown", ".yaml": "yaml", ".yml": "yaml",
            ".toml": "toml", ".sql": "sql", ".sh": "bash",
            ".go": "go", ".rs": "rust", ".java": "java",
        }
        ext = Path(self.file_path).suffix.lower()
        return ext_map.get(ext, "text")

    def compose(self) -> ComposeResult:
        unsaved = " [yellow]*[/]" if self._unsaved else ""
        yield Static(
            f"[bold]{self.file_path}[/]{unsaved}  [dim][Ctrl+S]Save [Ctrl+F]Find [Ctrl+H]Replace [D]Diff [Esc]Close[/]",
            id="editor-header",
        )
        try:
            content = Path(self.file_path).read_text(encoding="utf-8", errors="replace")
            self._original_content = content
        except Exception:
            content = f"Error reading {self.file_path}"

        lang = self._detect_language()
        try:
            ta = TextArea(content, language=lang, theme="monokai", id="editor-area")
            ta.read_only = False
            yield ta
        except Exception:
            yield Static(content, id="editor-area")

    def on_text_area_changed(self, event: TextArea.Changed) -> None:
        if not self._unsaved:
            self._unsaved = True
            try:
                self.query_one("#editor-header").update(
                    f"[bold]{self.file_path}[/] [yellow]*[/]  [dim][Ctrl+S]Save [Ctrl+F]Find [Ctrl+H]Replace [D]Diff [Esc]Close[/]"
                )
            except Exception:
                pass

    def action_save_file(self):
        try:
            ta = self.query_one("#editor-area", TextArea)
            content = ta.text
            Path(self.file_path).write_text(content, encoding="utf-8")
            self._unsaved = False
            self.query_one("#editor-header").update(
                f"[bold]{self.file_path}[/] [green]? saved[/]  [dim][Ctrl+S]Save [Ctrl+F]Find [Ctrl+H]Replace [D]Diff [Esc]Close[/]"
            )
            if hasattr(self.app, '_add_msg'):
                self.app._add_msg("system", "SYSTEM", f"[green]Saved: {self.file_path}[/]")
        except Exception as e:
            self.query_one("#editor-header").update(
                f"[bold]{self.file_path}[/] [red]save failed: {e}[/]"
            )

    def action_start_search(self):
        self._search_mode = "search"
        try:
            ta = self.query_one("#editor-area", TextArea)
            ta.focus()
        except Exception:
            pass

    def action_start_replace(self):
        self._search_mode = "replace"
        try:
            ta = self.query_one("#editor-area", TextArea)
            ta.focus()
        except Exception:
            pass

    def action_close_viewer(self):
        self.app.pop_screen()

    def action_view_diff(self):
        change = self.file_changes.get(self.file_path)
        if change and change.get("old_content") is not None:
            self.app.push_screen(DiffScreen(self.file_path, change["old_content"], change["new_content"]))
        else:
            # Diff against original content loaded at open time
            try:
                ta = self.query_one("#editor-area", TextArea)
                current = ta.text
                if self._original_content != current:
                    self.app.push_screen(DiffScreen(self.file_path, self._original_content, current))
                else:
                    self.query_one("#editor-header").update(
                        f"[bold]{self.file_path}[/] [dim]No changes to diff[/]"
                    )
            except Exception:
                pass


class DiffScreen(Screen):
    """Side-by-side diff view."""

    BINDINGS = [
        Binding("escape", "close_diff", "Close"),
        Binding("a", "accept_change", "Accept"),
        Binding("r", "reject_change", "Reject"),
    ]

    def __init__(self, file_path: str, old_content: str, new_content: str):
        super().__init__()
        self.file_path = file_path
        self.old_content = old_content
        self.new_content = new_content

    def compose(self) -> ComposeResult:
        yield Static(self._render_diff(), id="diff-content-viewer")

    def _render_diff(self) -> str:
        import difflib

        old_lines = self.old_content.splitlines(keepends=True)
        new_lines = self.new_content.splitlines(keepends=True)

        diff = difflib.unified_diff(old_lines, new_lines, lineterm="")
        diff_text = "".join(diff)

        # Color-code diff lines
        colored_lines = []
        for line in diff_text.splitlines():
            if line.startswith("+") and not line.startswith("+++"):
                colored_lines.append(f"[green]{line}[/]")
            elif line.startswith("-") and not line.startswith("---"):
                colored_lines.append(f"[red]{line}[/]")
            elif line.startswith("@@"):
                colored_lines.append(f"[cyan]{line}[/]")
            else:
                colored_lines.append(line)

        header = f"[bold]DIFF: {self.file_path}[/]\n"
        return header + "\n".join(colored_lines) + "\n\n[dim][a]Accept  [r]Reject  [esc]Close[/]"

    def action_close_diff(self):
        self.app.pop_screen()

    def action_accept_change(self):
        self.app.pop_screen()

    def action_reject_change(self):
        # Write old content back
        try:
            Path(self.file_path).write_text(self.old_content, encoding="utf-8")
            self.app.pop_screen()
            if hasattr(self.app, '_add_msg'):
                self.app._add_msg("system", "SYSTEM", f"[green]Reverted: {self.file_path}[/]")
        except Exception as e:
            self.app.pop_screen()
            if hasattr(self.app, '_add_msg'):
                self.app._add_msg("system", "SYSTEM", f"[red]Revert failed: {e}[/]")


class GitStatusScreen(Screen):
    """Git status, staging, and commit screen."""

    BINDINGS = [
        Binding("escape", "close_git", "Close"),
        Binding("s", "stage_all", "Stage all"),
        Binding("c", "start_commit", "Commit"),
    ]

    CSS = """
    GitStatusScreen { layout: vertical; }
    #git-header { height: 1; background: $surface; padding: 0 1; }
    #git-content { height: 1fr; padding: 0 1; overflow-y: auto; }
    #git-commit-bar { height: 3; dock: bottom; layout: horizontal; border-top: solid $primary; padding: 0 1; }
    #git-commit-bar Input { width: 1fr; }
    #git-commit-prompt { width: 3; padding: 1 0; color: #3fb950; }
    """

    def __init__(self, project_root: str):
        super().__init__()
        self.project_root = project_root
        self._status: dict = {}
        self._commit_mode = False

    def compose(self) -> ComposeResult:
        yield Static(
            "[bold]Git Status[/]  [dim][S]Stage all  [C]Commit  [Esc]Close[/]",
            id="git-header",
        )
        yield ScrollableContainer(Static(id="git-body"), id="git-content")
        with Horizontal(id="git-commit-bar"):
            yield Static(">", id="git-commit-prompt")
            yield Input(placeholder="Commit message...", id="git-commit-input")

    def on_mount(self) -> None:
        self._refresh()
        self.query_one("#git-commit-input").display = False
        self.query_one("#git-commit-prompt").display = False

    def _refresh(self):
        import subprocess
        try:
            r = subprocess.run(
                ["git", "status", "--short", "--branch"],
                capture_output=True, text=True, cwd=self.project_root, timeout=10,
            )
            lines = r.stdout.strip().splitlines()
        except Exception:
            lines = ["(failed to run git status)"]

        branch = ""
        staged = []
        unstaged = []
        untracked = []
        for line in lines:
            if line.startswith("##"):
                branch = line[2:].strip()
                continue
            if not line.strip():
                continue
            code = line[:2]
            path = line[3:].strip()
            if code.strip() == "?":
                untracked.append(path)
            elif code[0] != " " and code[0] != "?":
                staged.append(path)
            elif code[1] != " ":
                unstaged.append(path)
            else:
                untracked.append(path)

        self._status = {"branch": branch, "staged": staged, "unstaged": unstaged, "untracked": untracked}

        parts = [f"[bold cyan]? {branch}[/]\n"]
        if staged:
            parts.append(f"[green]Staged ({len(staged)}):[/]")
            for f in staged:
                parts.append(f"  [green]?[/] {f}")
        if unstaged:
            parts.append(f"\n[yellow]Modified ({len(unstaged)}):[/]")
            for f in unstaged:
                parts.append(f"  [yellow]M[/] {f}")
        if untracked:
            parts.append(f"\n[dim]Untracked ({len(untracked)}):[/]")
            for f in untracked:
                parts.append(f"  [dim]?[/] {f}")
        if not staged and not unstaged and not untracked:
            parts.append("[green]Working tree clean[/]")

        try:
            self.query_one("#git-body").update("\n".join(parts))
        except Exception:
            pass

    def action_stage_all(self):
        import subprocess
        paths = self._status.get("unstaged", []) + self._status.get("untracked", [])
        if not paths:
            return
        try:
            subprocess.run(
                ["git", "add"] + paths,
                capture_output=True, text=True, cwd=self.project_root, timeout=10,
            )
        except Exception:
            pass
        self._refresh()

    def action_start_commit(self):
        self._commit_mode = True
        self.query_one("#git-commit-input").display = True
        self.query_one("#git-commit-prompt").display = True
        self.query_one("#git-commit-input").focus()

    def on_input_submitted(self, event: Input.Submitted):
        if not self._commit_mode:
            return
        msg = event.value.strip()
        if not msg:
            return
        event.input.value = ""
        import subprocess
        try:
            subprocess.run(
                ["git", "commit", "-m", msg],
                capture_output=True, text=True, cwd=self.project_root, timeout=10,
            )
        except Exception:
            pass
        self._commit_mode = False
        self.query_one("#git-commit-input").display = False
        self.query_one("#git-commit-prompt").display = False
        self._refresh()

    def action_close_git(self):
        self.app.pop_screen()


class QuorumTUI(App):
    CSS = """
    #topbar { dock: top; height: 1; width: 100%; background: $surface; padding: 0 1; }
    #hotkeys { dock: bottom; height: 1; width: 100%; background: $surface; padding: 0 1; }
    #input-bar { dock: bottom; height: 3; width: 100%; layout: horizontal; border-top: solid $primary; padding: 0 1; }
    #input-bar Input { width: 1fr; }
    #input-prompt { width: 2; padding: 1 0; color: #4f6bff; }

    #body { layout: horizontal; height: 1fr; }

    #sidebar {
        width: 30;
        min-width: 30;
        max-width: 30;
        height: 100%;
        border-right: solid $primary;
        overflow-y: auto;
        padding: 0;
    }

    #sidebar .sb-section { padding: 0 1; border-bottom: solid $primary; }
    #sidebar .sb-title { text-style: bold; color: $text-muted; margin-bottom: 1; }

    #chat-area { width: 1fr; height: 100%; layout: vertical; }
    #feed { width: 100%; height: 1fr; }
    .msg { width: 100%; padding: 0 1; margin: 0 0 1 0; }
    .tool-msg { width: 100%; padding: 0 1; margin: 0 0 0 1; border-left: tall #4f6bff; background: $surface; }
    """

    BINDINGS = [
        Binding("i", "intervene", "介入"),
        Binding("space", "pause_toggle", "暂停"),
        Binding("f", "force_advance", "推进"),
        Binding("d", "show_diff", "Diff"),
        Binding("g", "show_git", "Git"),
        Binding("q", "quit", "退出"),
    ]

    def __init__(self, client: APIClient, session: SessionInfo, requirement: str = "",
                 project_root: str = ""):
        super().__init__()
        self.client = client
        self.session = session
        self.requirement = requirement
        self.project_root = project_root
        self.confidence = 0.0
        self.phase = "planning"
        self.iteration = 0
        self.tree_lines: list[str] = []
        self.file_changes: dict[str, dict] = {}  # {path: {old_content, new_content, action}}
        self.modified_files: list[str] = []

    def compose(self) -> ComposeResult:
        yield Static(
            f"[bold #4f6bff]QUORUM[/]  "
            f"{(self.session.title or self.requirement)[:40]}  "
            f"[green]?[/]  conf: [bold]0%[/]",
            id="topbar",
        )

        with Horizontal(id="body"):
            with Vertical(id="sidebar"):
                with Vertical(classes="sb-section"):
                    yield Static("AGENTS", classes="sb-title")
                    yield Static(id="agent-list", expand=True)

                with Vertical(classes="sb-section"):
                    yield Static("CONFIDENCE", classes="sb-title")
                    yield Static(id="conf-bar", expand=True)

                with Vertical(classes="sb-section"):
                    yield Static("FILES", classes="sb-title")
                    yield DirectoryTree(
                        path=self.project_root or ".",
                        id="file-tree",
                    )

                with Vertical(classes="sb-section"):
                    yield Static("DECISIONS", classes="sb-title")
                    yield Static(id="tree-view", expand=True)

                with Vertical(classes="sb-section"):
                    yield Static(id="phase-view", expand=True)

            with Vertical(id="chat-area"):
                yield ScrollableContainer(id="feed")
                with Horizontal(id="input-bar"):
                    yield Static(">", id="input-prompt")
                    yield Input(
                        placeholder="Type to intervene or press hotkey...",
                        id="tui-input",
                    )

        yield Static(
            "[bold cyan]i[/]介入  [bold cyan]space[/]暂停  [bold cyan]f[/]推进  "
            "[bold cyan]d[/]Diff  [bold cyan]g[/]Git  [bold cyan]q[/]退出",
            id="hotkeys",
        )

    def on_mount(self) -> None:
        # Populate agent list
        agent_names = {
            "architect": "架构师", "security_expert": "安全专家",
            "frontend_dev": "前端工程师", "code_reviewer": "代码审查",
            "performance_expert": "性能专家", "summarizer": "总结员",
        }
        lines = []
        for key, name in agent_names.items():
            c = AGENT_COLORS.get(key, "#6b7280")
            lines.append(f"[{c}]?[/] {name}  [dim]idle[/]")
        self.query_one("#agent-list").update("\n".join(lines))

        self.query_one("#conf-bar").update("[bold]0%[/] [green]????????????????????[/]")
        self.query_one("#tree-view").update("[dim]no nodes[/]")
        self.query_one("#phase-view").update("phase: [bold]planning[/]  iter: [bold]0[/]/15")

        self.query_one("#tui-input", Input).focus()
        self.connect_ws()

    def on_directory_tree_file_selected(self, event: DirectoryTree.FileSelected) -> None:
        self.push_screen(FileViewerScreen(str(event.path), self.file_changes))

    # ?? sidebar updaters ???????????????????????????????????????

    def _set_agent_status(self, role_key: str, status: str):
        agent_names = {
            "architect": "架构师", "security_expert": "安全专家",
            "frontend_dev": "前端工程师", "code_reviewer": "代码审查",
            "performance_expert": "性能专家", "summarizer": "总结员",
        }
        lines = []
        for key, name in agent_names.items():
            c = AGENT_COLORS.get(key, "#6b7280")
            if key == role_key:
                s = {"thinking": "[blink yellow]···[/]", "done": "[green]done[/]"}.get(status, "[dim]idle[/]")
            else:
                s = "[dim]idle[/]"
            lines.append(f"[{c}]?[/] {name}  {s}")
        self.query_one("#agent-list").update("\n".join(lines))

    def _update_confidence(self, val: float):
        self.confidence = val
        n = int(val / 5)
        bar = "[green]" + "?" * n + "[/][dim]" + "?" * (20 - n) + "[/]"
        self.query_one("#conf-bar").update(f"[bold]{val:.0f}%[/] {bar}")
        self.query_one("#topbar").update(
            f"[bold #4f6bff]QUORUM[/]  "
            f"{(self.session.title or self.requirement)[:40]}  "
            f"[green]?[/]  conf: [bold]{val:.0f}%[/]"
        )

    def _add_tree_node(self, node: dict):
        self.tree_lines.append(node)
        lines = []
        for n in self.tree_lines[-8:]:
            d = "  " * n.get("depth", 0)
            icon = {"PROPOSE": "?", "CHALLENGE": "?", "SUPPORT": "?",
                    "RESPOND": "?", "CONCLUDE": "?"}.get(n.get("type", ""), "?")
            c = MSG_COLORS.get(n.get("type", ""), "#8b949e")
            label = n.get("title", "")[:28]
            lines.append(f"{d}[{c}]{icon}[/] {label}")
        self.query_one("#tree-view").update("\n".join(lines) or "[dim]no nodes[/]")

    def _set_phase(self, phase: str):
        self.phase = phase
        self.query_one("#phase-view").update(
            f"phase: [bold]{phase}[/]  iter: [bold]{self.iteration}[/]/15"
        )

    # ?? feed helpers ????????????????????????????????????????????

    def _add_msg(self, agent: str, msg_type: str, content: str, severity: str = ""):
        feed = self.query_one("#feed", ScrollableContainer)
        t = datetime.now().strftime("%H:%M:%S")
        ac = AGENT_COLORS.get(agent, "#6b7280")
        tc = MSG_COLORS.get(msg_type, "#8b949e")
        sev = f" [bold red][{severity}][/]" if severity in ("HIGH", "CRITICAL") else ""
        text = (
            f"[{ac}]?[/] [bold]{agent}[/] [{tc}][{msg_type}][/]{sev}[dim] {t}[/]\n"
            f"{content}"
        )
        bubble = Static(text, classes="msg")
        feed.mount(bubble)
        feed.scroll_end(animate=False)

    def _add_tool_call(self, tool_name: str, input_str: str, output_str: str):
        feed = self.query_one("#feed", ScrollableContainer)
        t = datetime.now().strftime("%H:%M:%S")
        text = (
            f"[dim]{t}[/] [bold #4f6bff]TOOL[/] [dim]{tool_name}[/]\n"
            f"  [dim]in: {input_str[:80]}{'...' if len(input_str) > 80 else ''}[/]\n"
            f"  [dim]out: {output_str[:80]}{'...' if len(output_str) > 80 else ''}[/]"
        )
        bubble = Static(text, classes="tool-msg")
        feed.mount(bubble)
        feed.scroll_end(animate=False)

    # ?? WebSocket ???????????????????????????????????????????????

    @work(exclusive=True)
    async def connect_ws(self):
        handler = self._make_ws_handler()
        try:
            await self.client.connect_ws(self.session.session_uuid, handler)
        except Exception:
            pass

    def _make_ws_handler(self):
        done = asyncio.Event()
        buf = ""
        cur_agent = ""

        def handle(event: dict):
            nonlocal buf, cur_agent
            etype = event.get("type", "")
            p = event.get("payload", {})

            if etype == "agent.thinking":
                self._set_agent_status(p.get("agent", ""), "thinking")

            elif etype == "agent.message.start":
                buf = ""
                cur_agent = p.get("from_agent", "")
                self._set_agent_status(cur_agent, "thinking")

            elif etype == "agent.message.chunk":
                buf += p.get("chunk", "") + " "

            elif etype == "agent.message.done":
                content = p.get("content", buf)
                self._add_msg(
                    p.get("from_agent", cur_agent),
                    p.get("message_type", "RESPOND"),
                    content,
                    p.get("severity", ""),
                )
                self._set_agent_status(p.get("from_agent", cur_agent), "done")
                buf = ""
                cur_agent = ""

            elif etype == "agent.tool_call":
                self._add_tool_call(
                    p.get("tool") or p.get("tool_name", "?"),
                    p.get("input", ""),
                    p.get("output", ""),
                )

            elif etype == "confidence.updated":
                self._update_confidence(p.get("new_confidence", 50))

            elif etype == "phase.changed":
                self._set_phase(p.get("new_phase", "planning"))

            elif etype == "decision.node.created":
                self._add_tree_node({
                    "type": p.get("node_type", ""),
                    "title": p.get("title", ""),
                    "depth": p.get("depth", 0),
                })

            elif etype == "vote.started":
                self._add_msg("system", "SYSTEM",
                    f"Vote round {p.get('vote_round',1)} — voters: {', '.join(p.get('voters',[]))}")

            elif etype == "vote.result":
                tag = "PASSED" if p.get("passed") else "REJECTED"
                self._add_msg("system", "SYSTEM",
                    f"Vote: [bold]{tag}[/] ({p.get('weighted_for',0)*100:.0f}% for)")

            elif etype in ("session.completed", "session.paused"):
                self._add_msg("system", "SYSTEM", "Session " + etype.split(".")[1])
                done.set()

            elif etype == "error":
                self._add_msg("system", "SYSTEM", f"Error: {p.get('message','')}")
                done.set()

            elif etype == "context.injected":
                self._add_msg("system", "SYSTEM", "Context injected")

            elif etype == "session.tasks_decomposed":
                count = len(p.get("tasks", []))
                self._add_msg("system", "SYSTEM", f"[bold]{count}[/] tasks decomposed")

            elif etype == "task.started":
                self._add_msg("system", "SYSTEM",
                    f"Task started: {p.get('title', p.get('task_id', ''))} "
                    f"[dim]({p.get('assigned_agent', '')})[/]")

            elif etype == "task.completed":
                self._add_msg("system", "SYSTEM",
                    f"[green]Task completed:[/] {p.get('output', '')[:80]}")
                for f in p.get("files_modified", []):
                    self._add_msg("system", "SYSTEM", f"  [cyan]Modified: {f}[/]")

            elif etype == "task.failed":
                self._add_msg("system", "SYSTEM",
                    f"[red]Task failed:[/] {p.get('error', p.get('output', ''))[:80]}")

            elif etype == "execution.started":
                self._add_msg("system", "SYSTEM",
                    f"[bold #4f6bff]Execution started[/] ({p.get('task_count', 0)} tasks)")

            elif etype == "execution.completed":
                passed = p.get("passed", False)
                tag = "[green]passed[/]" if passed else "[red]failed[/]"
                self._add_msg("system", "SYSTEM", f"Execution completed: {tag}")

            elif etype == "file.changed":
                path = p.get("path", "")
                action = p.get("action", "modified")
                self.file_changes[path] = {
                    "old_content": p.get("old_content"),
                    "new_content": p.get("new_content"),
                    "action": action,
                }
                self.modified_files.append(path)
                action_label = "[green]created[/]" if action == "created" else "[cyan]modified[/]"
                self._add_msg("system", "SYSTEM", f"File {action_label}: {path}")
                # Refresh file tree
                try:
                    self.query_one("#file-tree").reload()
                except Exception:
                    pass

        return handle

    # ?? input ???????????????????????????????????????????????????

    def on_input_submitted(self, event: Input.Submitted):
        text = event.value.strip()
        if not text:
            return
        event.input.value = ""
        asyncio.create_task(self._send_chat(text))

    async def _send_chat(self, text: str):
        try:
            await self.client.send_chat(self.session.session_uuid, text)
        except BackendError as e:
            self._add_msg("system", "SYSTEM", f"Send failed: {e}")

    # ?? actions ?????????????????????????????????????????????????

    def action_intervene(self):
        inp = self.query_one("#tui-input", Input)
        inp.focus()
        inp.value = ""

    async def action_pause_toggle(self):
        try:
            s = await self.client.get_session(self.session.session_uuid)
            st = s.get("status", "")
            if st == "running":
                await self.client.pause_session(self.session.session_uuid)
            elif st == "paused":
                await self.client.resume_session(self.session.session_uuid)
        except BackendError as e:
            self._add_msg("system", "SYSTEM", f"Failed: {e}")

    async def action_force_advance(self):
        try:
            await self.client.force_advance(self.session.session_uuid)
            self._add_msg("system", "SYSTEM", "Force advance sent")
        except BackendError as e:
            self._add_msg("system", "SYSTEM", f"Failed: {e}")

    def action_show_diff(self):
        """Open diff viewer for the most recently modified file."""
        if not self.file_changes:
            self._add_msg("system", "SYSTEM", "[dim]No file changes to diff[/]")
            return
        last_path = list(self.file_changes.keys())[-1]
        change = self.file_changes[last_path]
        if change.get("old_content") is not None:
            self.push_screen(DiffScreen(last_path, change["old_content"], change["new_content"]))
        else:
            self.push_screen(FileViewerScreen(last_path, self.file_changes))

    def action_show_git(self):
        """Open git status screen."""
        self.push_screen(GitStatusScreen(self.project_root or "."))
