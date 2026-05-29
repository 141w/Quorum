import asyncio
import logging
from datetime import datetime, timezone
from pathlib import Path

logger = logging.getLogger(__name__)

MAX_INLINE_SIZE = 200 * 1024  # 200KB — inline in WS event; beyond ? truncated


def get_previous_content(project_root: str, relative_path: str) -> str | None:
    """Read the last-committed version of a file via git show HEAD:<path>.

    Returns None if the project is not a git repo or the file has no committed version.
    """
    try:
        proc = asyncio.get_event_loop().run_until_complete(
            asyncio.create_subprocess_exec(
                "git", "-C", project_root, "show", f"HEAD:{relative_path}",
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE,
            )
        )
        stdout, stderr = proc.communicate()
        if proc.returncode == 0:
            return stdout.decode("utf-8", errors="replace")
    except Exception:
        pass
    return None


async def get_previous_content_async(project_root: str, relative_path: str) -> str | None:
    """Async version of get_previous_content."""
    try:
        proc = await asyncio.create_subprocess_exec(
            "git", "-C", project_root, "show", f"HEAD:{relative_path}",
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
        )
        stdout, _ = await proc.communicate()
        if proc.returncode == 0:
            return stdout.decode("utf-8", errors="replace")
    except Exception:
        pass
    return None


async def build_file_change_events(
    session_uuid: str,
    project_root: str,
    files_modified: list[str],
) -> list[dict]:
    """For each modified file, read old+new content and build WS event dicts.

    Returns a list of WS event dicts ready for ws_manager.send_to_session().
    """
    events = []
    root = Path(project_root)

    for rel_path in files_modified:
        file_path = root / rel_path
        try:
            new_content = file_path.read_text(encoding="utf-8", errors="replace")
        except Exception:
            logger.warning(f"Cannot read modified file: {file_path}")
            continue

        old_content = await get_previous_content_async(project_root, rel_path)
        action = "modified" if old_content is not None else "created"

        truncated = len(new_content.encode("utf-8")) > MAX_INLINE_SIZE
        payload_new = new_content if not truncated else ""

        events.append({
            "type": "file.changed",
            "session_uuid": session_uuid,
            "timestamp": datetime.now(timezone.utc).isoformat(),
            "payload": {
                "path": rel_path,
                "action": action,
                "old_content": old_content,
                "new_content": payload_new,
                "truncated": truncated,
            },
        })

    return events
