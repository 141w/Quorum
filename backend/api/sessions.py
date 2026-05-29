import asyncio
from typing import Annotated
from fastapi import APIRouter, Depends, HTTPException, Query
from api.auth import verify_api_key
from sqlmodel import Session as DBSession
from core.database import get_session
from services import session_service, message_service, decision_service
from schemas.session import SessionCreate, SessionResponse, SessionDetail, SessionUpdateStatus, InterveneRequest
from schemas.message import MessageResponse
from core.config import settings
from models.session import SessionStatus
from graph.runner import run_session_graph
from core.websocket_manager import ws_manager

router = APIRouter(prefix="/api/sessions", tags=["sessions"], dependencies=[Depends(verify_api_key)])

SessionDep = Annotated[DBSession, Depends(get_session)]


@router.post("", response_model=SessionResponse, status_code=201)
def create_session(req: SessionCreate, db: SessionDep):
    session = session_service.create_session(db, req)
    ws_url = f"ws://{settings.BACKEND_HOST}:{settings.BACKEND_PORT}/ws/{session.session_uuid}"
    return SessionResponse(
        session_uuid=session.session_uuid,
        title=session.title,
        status=session.status,
        websocket_url=ws_url,
        created_at=session.created_at,
    )


@router.get("", response_model=list[SessionDetail])
def list_sessions(db: SessionDep, skip: int = Query(0, ge=0), limit: int = Query(20, ge=1, le=100)):
    return session_service.list_sessions(db, skip=skip, limit=limit)


@router.get("/{session_uuid}", response_model=SessionDetail)
def get_session(session_uuid: str, db: SessionDep):
    session = session_service.get_session_by_uuid(db, session_uuid)
    if not session:
        raise HTTPException(status_code=404, detail="Session not found")
    return session


@router.patch("/{session_uuid}/status", response_model=SessionDetail)
def update_status(session_uuid: str, db: SessionDep, req: SessionUpdateStatus):
    session = session_service.update_session_status(db, session_uuid, req.status)
    if not session:
        raise HTTPException(status_code=404, detail="Session not found")
    return session


@router.delete("/{session_uuid}", status_code=204)
def delete_session(session_uuid: str, db: SessionDep):
    success = session_service.delete_session(db, session_uuid)
    if not success:
        raise HTTPException(status_code=404, detail="Session not found")


@router.post("/{session_uuid}/start", response_model=SessionDetail)
async def start_session(session_uuid: str, db: SessionDep):
    session = session_service.get_session_by_uuid(db, session_uuid)
    if not session:
        raise HTTPException(status_code=404, detail="Session not found")
    if session.status != SessionStatus.PENDING:
        raise HTTPException(status_code=400, detail="Session is not in pending state")

    session = session_service.update_session_status(db, session_uuid, SessionStatus.RUNNING)

    # 恢复工作区绑定
    if session.workspace_path:
        from tools.file_tools import set_workspace
        set_workspace(session.workspace_path)

    # 注入项目上下文到需求
    requirement = session.requirement
    try:
        from api.files import _current_project
        from services import project_service
        from datetime import datetime

        project_path = _current_project or session.workspace_path
        if project_path:
            ctx = project_service.build_project_context(project_path)
            if ctx:
                requirement = f"[项目上下文]\n{ctx}\n\n[用户需求]\n{requirement}"
                await ws_manager.send_to_session(session_uuid, {
                    "type": "context.injected",
                    "session_uuid": session_uuid,
                    "timestamp": datetime.utcnow().isoformat(),
                    "payload": {"context": ctx, "project_root": project_path},
                })
    except Exception:
        import logging
        logging.getLogger(__name__).warning("Failed to inject project context", exc_info=True)

    asyncio.create_task(run_session_graph(
        session_uuid=session_uuid,
        requirement=requirement,
        decision_mode=session.decision_mode,
    ))

    return session


@router.post("/{session_uuid}/pause", response_model=SessionDetail)
async def pause_session(session_uuid: str, db: SessionDep):
    from graph.nodes import session_pause_flags
    from datetime import datetime

    session = session_service.update_session_status(db, session_uuid, SessionStatus.PAUSED)
    if not session:
        raise HTTPException(status_code=404, detail="Session not found")
    session_pause_flags[session_uuid] = True

    await ws_manager.send_to_session(session_uuid, {
        "type": "session.paused",
        "session_uuid": session_uuid,
        "timestamp": datetime.utcnow().isoformat(),
        "payload": {"status": "paused"},
    })
    return session


@router.post("/{session_uuid}/resume", response_model=SessionDetail)
async def resume_session(session_uuid: str, db: SessionDep):
    from graph.nodes import session_pause_flags
    from datetime import datetime

    session = session_service.update_session_status(db, session_uuid, SessionStatus.RUNNING)
    if not session:
        raise HTTPException(status_code=404, detail="Session not found")
    session_pause_flags.pop(session_uuid, None)

    await ws_manager.send_to_session(session_uuid, {
        "type": "session.status",
        "session_uuid": session_uuid,
        "timestamp": datetime.utcnow().isoformat(),
        "payload": {"status": "running"},
    })
    return session


@router.post("/{session_uuid}/intervene", response_model=SessionDetail)
def intervene_session(session_uuid: str, req: InterveneRequest, db: SessionDep):
    from models.message import Message, MessageType

    session = session_service.get_session_by_uuid(db, session_uuid)
    if not session:
        raise HTTPException(status_code=404, detail="Session not found")

    # Store human message
    msg = Message(
        session_uuid=session_uuid,
        from_agent="human",
        to_agent=req.target_agent,
        message_type=MessageType.HUMAN,
        content=req.content,
        evidence=None,
        severity=None,
        requires_response=False,
    )
    db.add(msg)
    db.commit()

    # Pause the session so human input can be reviewed
    if session.status == SessionStatus.RUNNING:
        session = session_service.update_session_status(db, session_uuid, SessionStatus.PAUSED)

    return session


@router.post("/{session_uuid}/chat", status_code=202)
async def chat_message(session_uuid: str, req: InterveneRequest, db: SessionDep):
    """发送聊天消息并异步触发 Agent 回复。立即返回 202，Agent 回复走 WebSocket。"""
    import re
    from datetime import datetime
    from models.message import Message, MessageType

    session = session_service.get_session_by_uuid(db, session_uuid)
    if not session:
        raise HTTPException(status_code=404, detail="Session not found")

    content = req.content.strip()
    if not content:
        raise HTTPException(status_code=422, detail="Content cannot be empty")

    # 解析 @mention
    target_agent = req.target_agent
    mention_match = re.match(r'@(\w+)', content)
    if mention_match:
        target_agent = mention_match.group(1)
        content = content[mention_match.end():].strip()
        if not content:
            content = "请根据当前讨论上下文给出你的专业意见"

    # 如果 session 结束了，重新激活
    if session.status in (SessionStatus.COMPLETED, SessionStatus.FAILED, SessionStatus.PAUSED):
        session_service.update_session_status(db, session_uuid, SessionStatus.RUNNING)

    # 存储人类消息
    human_msg = Message(
        session_uuid=session_uuid,
        from_agent="human",
        to_agent=target_agent,
        message_type=MessageType.HUMAN,
        content=req.content,
        evidence=None,
        severity=None,
        requires_response=False,
    )
    db.add(human_msg)
    db.commit()
    db.refresh(human_msg)

    # 广播人类消息
    await ws_manager.send_to_session(session_uuid, {
        "type": "agent.message.done",
        "session_uuid": session_uuid,
        "timestamp": datetime.utcnow().isoformat(),
        "payload": {
            "from_agent": "human",
            "message_type": "HUMAN",
            "content": req.content,
            "node_id": human_msg.node_id or "",
        },
    })

    # 后台触发 Agent 回复
    _chat_content = content
    _chat_target = target_agent

    async def _respond():
        from agents.registry import AgentRegistry
        from core.database import engine as _engine
        from sqlmodel import Session as _Session

        agent = None
        if _chat_target:
            agent = AgentRegistry.get(_chat_target)
        if not agent:
            agent = AgentRegistry.get("architect")

        if not agent:
            return

        await ws_manager.send_to_session(session_uuid, {
            "type": "agent.thinking",
            "session_uuid": session_uuid,
            "timestamp": datetime.utcnow().isoformat(),
            "payload": {"agent": agent.role_key},
        })

        with _Session(_engine) as _db:
            _session = session_service.get_session_by_uuid(_db, session_uuid)
            msgs = message_service.get_messages_by_session(_db, session_uuid)
            history = [
                {"from_agent": m.from_agent, "message_type": m.message_type.value if hasattr(m.message_type, 'value') else m.message_type,
                 "content": m.content}
                for m in (msgs or [])
            ]

            response = await agent.respond(
                session_context=_session.requirement if _session else "",
                current_proposal=_session.final_output if _session else "",
                conversation_history=history[-10:],
                responding_to={"from_agent": "human", "content": _chat_content},
            )

            # 流式发送
            content_text = response.get("content", "")
            await ws_manager.send_to_session(session_uuid, {
                "type": "agent.message.start",
                "session_uuid": session_uuid,
                "timestamp": datetime.utcnow().isoformat(),
                "payload": {"from_agent": agent.role_key, "message_type": response.get("message_type", "RESPOND")},
            })
            words = content_text.split(" ")
            chunk_size = max(1, len(words) // 8) or 3
            for i in range(0, len(words), chunk_size):
                chunk = " ".join(words[i:i + chunk_size])
                await ws_manager.send_to_session(session_uuid, {
                    "type": "agent.message.chunk",
                    "session_uuid": session_uuid,
                    "timestamp": datetime.utcnow().isoformat(),
                    "payload": {"from_agent": agent.role_key, "chunk": chunk},
                })
                await asyncio.sleep(0.03)

            # 存储 Agent 回复
            usage = response.get("_usage", {})
            agent_msg = Message(
                session_uuid=session_uuid,
                from_agent=agent.role_key,
                to_agent="human",
                message_type=MessageType(response.get("message_type", "RESPOND")),
                content=response.get("content", ""),
                evidence=response.get("evidence"),
                severity=None,
                requires_response=False,
                prompt_tokens=usage.get("prompt_tokens", 0),
                completion_tokens=usage.get("completion_tokens", 0),
                total_tokens=usage.get("total_tokens", 0),
                model_name=response.get("_model_name"),
            )
            _db.add(agent_msg)
            _db.commit()

        await ws_manager.send_to_session(session_uuid, {
            "type": "agent.message.done",
            "session_uuid": session_uuid,
            "timestamp": datetime.utcnow().isoformat(),
            "payload": {
                "from_agent": agent.role_key,
                "message_type": response.get("message_type", "RESPOND"),
                "content": response.get("content", ""),
                "node_id": "",
                "confidence_score": 50.0,
            },
        })

    asyncio.create_task(_respond())

    return {"ok": True, "status": "processing", "agent": _chat_target or "architect"}


@router.post("/{session_uuid}/force-advance", response_model=SessionDetail)
def force_advance(session_uuid: str, db: SessionDep):
    from graph.nodes import session_pause_flags
    session = session_service.get_session_by_uuid(db, session_uuid)
    if not session:
        raise HTTPException(status_code=404, detail="Session not found")
    session_pause_flags.pop(session_uuid, None)
    session = session_service.update_session_status(db, session_uuid, SessionStatus.RUNNING)
    return session


@router.post("/{session_uuid}/summon-agent", response_model=SessionDetail)
def summon_agent(session_uuid: str, body: dict, db: SessionDep):
    from agents.registry import AgentRegistry
    session = session_service.get_session_by_uuid(db, session_uuid)
    if not session:
        raise HTTPException(status_code=404, detail="Session not found")
    role_key = body.get("role_key", "")
    agent = AgentRegistry.get(role_key)
    if not agent:
        raise HTTPException(status_code=404, detail=f"Agent '{role_key}' not found")
    return session


@router.get("/{session_uuid}/output")
def get_session_output(session_uuid: str, db: SessionDep):
    session = session_service.get_session_by_uuid(db, session_uuid)
    if not session:
        raise HTTPException(status_code=404, detail="Session not found")
    if not session.final_output:
        raise HTTPException(status_code=404, detail="Session has not completed yet")
    from services import artifact_service
    artifacts = artifact_service.get_by_session(db, session_uuid)

    return {
        "session_uuid": session_uuid,
        "output": session.final_output,
        "confidence_score": session.confidence_score,
        "artifacts": [{
            "filename": a.filename,
            "file_type": a.file_type,
            "generated_by": a.generated_by,
            "file_size": a.file_size,
            "download_url": f"/api/sessions/{session_uuid}/artifacts/{a.filename}",
        } for a in artifacts],
    }


@router.get("/-/token-stats")
def get_all_token_stats(db: SessionDep):
    """所有会话的 token 汇总（必须在 /{uuid}/token-stats 之前定义，避免 - 被当 uuid 匹配）"""
    from sqlmodel import select, func
    from models.message import Message

    rows = db.exec(
        select(
            Message.session_uuid,
            Message.from_agent,
            func.count(Message.id).label("messages"),
            func.sum(Message.prompt_tokens).label("prompt"),
            func.sum(Message.completion_tokens).label("completion"),
            func.sum(Message.total_tokens).label("total"),
            func.max(Message.model_name).label("model"),
        )
        .where(Message.from_agent != "human")
        .group_by(Message.session_uuid, Message.from_agent)
    ).all()

    sessions = {}
    for r in rows:
        sid = r[0]
        if sid not in sessions:
            sessions[sid] = {"session_uuid": sid, "agents": [], "total_tokens": 0}
        entry = {
            "agent": r[1],
            "messages": r[2],
            "prompt_tokens": int(r[3] or 0),
            "completion_tokens": int(r[4] or 0),
            "total_tokens": int(r[5] or 0),
            "model_name": r[6] or "",
        }
        sessions[sid]["agents"].append(entry)
        sessions[sid]["total_tokens"] += entry["total_tokens"]

    return list(sessions.values())


@router.get("/{session_uuid}/token-stats")
def get_session_token_stats(session_uuid: str, db: SessionDep):
    """按 Agent 汇总单会话 token 用量"""
    from sqlmodel import select, func
    from models.message import Message

    session = session_service.get_session_by_uuid(db, session_uuid)
    if not session:
        raise HTTPException(status_code=404, detail="Session not found")

    rows = db.exec(
        select(
            Message.from_agent,
            func.count(Message.id).label("messages"),
            func.sum(Message.prompt_tokens).label("prompt"),
            func.sum(Message.completion_tokens).label("completion"),
            func.sum(Message.total_tokens).label("total"),
            func.max(Message.model_name).label("model"),
        )
        .where(Message.session_uuid == session_uuid)
        .where(Message.from_agent != "human")
        .group_by(Message.from_agent)
    ).all()

    result = []
    for r in rows:
        result.append({
            "agent": r[0],
            "messages": r[1],
            "prompt_tokens": int(r[2] or 0),
            "completion_tokens": int(r[3] or 0),
            "total_tokens": int(r[4] or 0),
            "model_name": r[5] or "",
        })

    total_prompt = sum(x["prompt_tokens"] for x in result)
    total_completion = sum(x["completion_tokens"] for x in result)

    return {
        "session_uuid": session_uuid,
        "model_name": result[0]["model_name"] if result else "",
        "total_prompt_tokens": total_prompt,
        "total_completion_tokens": total_completion,
        "total_tokens": total_prompt + total_completion,
        "agents": result,
    }


@router.get("/{session_uuid}/tasks")
def get_session_tasks(session_uuid: str, db: SessionDep):
    from services import task_service
    session = session_service.get_session_by_uuid(db, session_uuid)
    if not session:
        raise HTTPException(status_code=404, detail="Session not found")
    tasks = task_service.get_tasks_by_session(db, session_uuid)
    return [{
        "task_id": t.task_id, "title": t.title, "description": t.description,
        "assigned_agent": t.assigned_agent, "expected_output": t.expected_output,
        "actual_output": t.actual_output, "status": t.status.value,
        "depends_on": t.depends_on, "created_at": t.created_at.isoformat() if t.created_at else None,
    } for t in tasks]


@router.get("/{session_uuid}/artifacts")
def get_session_artifacts(session_uuid: str, db: SessionDep):
    from services import artifact_service
    session = session_service.get_session_by_uuid(db, session_uuid)
    if not session:
        raise HTTPException(status_code=404, detail="Session not found")
    artifacts = artifact_service.get_by_session(db, session_uuid)
    return {"artifacts": [{
        "filename": a.filename,
        "file_type": a.file_type,
        "generated_by": a.generated_by,
        "file_size": a.file_size,
        "created_at": a.created_at.isoformat() if a.created_at else None,
        "download_url": f"/api/sessions/{session_uuid}/artifacts/{a.filename}",
    } for a in artifacts]}


@router.get("/{session_uuid}/artifacts/{filename}")
def download_artifact(session_uuid: str, filename: str, db: SessionDep):
    from pathlib import Path
    from fastapi.responses import FileResponse
    from services import artifact_service

    session = session_service.get_session_by_uuid(db, session_uuid)
    if not session:
        raise HTTPException(status_code=404, detail="Session not found")

    artifacts = artifact_service.get_by_session(db, session_uuid)
    match = next((a for a in artifacts if a.filename == filename), None)
    if not match or not Path(match.file_path).exists():
        raise HTTPException(status_code=404, detail="Artifact not found")

    return FileResponse(match.file_path, filename=filename)


@router.get("/{session_uuid}/messages", response_model=list[MessageResponse])
def get_messages(session_uuid: str, db: SessionDep):
    session = session_service.get_session_by_uuid(db, session_uuid)
    if not session:
        raise HTTPException(status_code=404, detail="Session not found")
    return message_service.get_messages_by_session(db, session_uuid)


@router.get("/{session_uuid}/decisions")
def get_decisions(session_uuid: str, db: SessionDep):
    session = session_service.get_session_by_uuid(db, session_uuid)
    if not session:
        raise HTTPException(status_code=404, detail="Session not found")
    return decision_service.get_nodes_by_session(db, session_uuid)


@router.post("/{session_uuid}/workspace")
async def bind_workspace(session_uuid: str, body: dict, db: SessionDep):
    """绑定工作区目录到会话"""
    from pathlib import Path
    from datetime import datetime
    from tools.file_tools import set_workspace

    session = session_service.get_session_by_uuid(db, session_uuid)
    if not session:
        raise HTTPException(status_code=404, detail="Session not found")

    path = body.get("path", "").strip()
    if not path:
        raise HTTPException(status_code=422, detail="path is required")

    success = set_workspace(path)
    if not success:
        raise HTTPException(status_code=400, detail=f"路径不存在或不可访问: {path}")

    # 同步设置 _current_project 以便 start_session 注入上下文
    try:
        from api.files import _current_project as _cp
        import api.files as _files_mod
        _files_mod._current_project = path
    except Exception:
        pass

    session.workspace_path = path
    db.commit()

    await ws_manager.send_to_session(session_uuid, {
        "type": "workspace.bound",
        "session_uuid": session_uuid,
        "timestamp": datetime.utcnow().isoformat(),
        "payload": {"path": path, "name": Path(path).name},
    })

    return {"status": "ok", "path": path}


@router.get("/{session_uuid}/export")
def export_session(session_uuid: str, db: SessionDep, format: str = Query("markdown", pattern="^(markdown|md)$")):
    """导出会话为 Markdown"""
    from fastapi.responses import PlainTextResponse

    session = session_service.get_session_by_uuid(db, session_uuid)
    if not session:
        raise HTTPException(status_code=404, detail="Session not found")

    messages = message_service.get_messages_by_session(db, session_uuid)
    nodes = decision_service.get_nodes_by_session(db, session_uuid)

    lines = [
        f"# Quorum Session: {session.title}",
        "",
        f"- **Session ID**: `{session.session_uuid}`",
        f"- **Status**: {session.status.value}",
        f"- **Decision Mode**: {session.decision_mode}",
        f"- **Confidence**: {session.confidence_score or 'N/A'}%",
        f"- **Created**: {session.created_at.isoformat()}",
        f"- **Completed**: {session.completed_at.isoformat() if session.completed_at else 'N/A'}",
        "",
        "## Requirement",
        "",
        session.requirement,
        "",
    ]

    if session.final_output:
        lines += ["## Final Output", "", session.final_output, ""]

    lines += ["## Discussion", ""]
    for m in messages:
        agent = m.from_agent
        mtype = m.message_type.value if hasattr(m.message_type, 'value') else str(m.message_type)
        lines.append(f"### [{agent}] {mtype}")
        lines.append("")
        lines.append(m.content)
        if m.evidence:
            lines.append(f"\n> Evidence: {m.evidence}")
        if m.severity:
            lines.append(f"\n> Severity: {m.severity.value}")
        lines.append("")

    if nodes:
        lines += ["## Decision Tree", "", "| Node | Type | Status | Confidence |", "|------|------|--------|------------|"]
        for n in nodes:
            ntype = n.node_type.value if hasattr(n.node_type, 'value') else str(n.node_type)
            nstatus = n.status.value if hasattr(n.status, 'value') else str(n.status)
            lines.append(f"| {n.node_id} | {ntype} | {nstatus} | {n.confidence or 'N/A'}% |")
        lines.append("")

    md = "\n".join(lines)
    return PlainTextResponse(content=md, media_type="text/markdown", headers={
        "Content-Disposition": f"attachment; filename=quorum-{session_uuid[:8]}.md"
    })
