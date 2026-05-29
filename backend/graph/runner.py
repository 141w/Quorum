import logging
from datetime import datetime
from graph.builder import build_graph
from graph.state import AgentState
from core.websocket_manager import ws_manager
from services import session_service
from models.session import SessionStatus
from sqlmodel import Session as DBSession
from core.database import engine
from core.config import settings
from agents.registry import AgentRegistry

logger = logging.getLogger(__name__)


async def run_session_graph(session_uuid: str, requirement: str, decision_mode: str = "threshold"):
    """在后台执行 LangGraph 工作流"""
    # 创建 JSONL session 记录
    jsonl_session_id = None
    try:
        from core.session_store import session_store
        execution_project_root_for_jsonl = None
        with DBSession(engine) as db:
            _s = session_service.get_session_by_uuid(db, session_uuid)
            if _s and _s.workspace_path:
                execution_project_root_for_jsonl = _s.workspace_path
        jsonl_header = session_store.create(cwd=execution_project_root_for_jsonl or "")
        jsonl_session_id = jsonl_header.id
        logger.info(f"JSONL session created: {jsonl_session_id}")
    except Exception as e:
        logger.debug(f"JSONL session creation failed (non-fatal): {e}")

    try:
        # 获取工作区路径
        execution_project_root = None
        with DBSession(engine) as db:
            session = session_service.get_session_by_uuid(db, session_uuid)
            if session and session.workspace_path:
                execution_project_root = session.workspace_path
        if not execution_project_root:
            from tools.file_tools import get_workspace
            ws = get_workspace()
            execution_project_root = str(ws) if ws else None

        # 绑定工作区到新工具系统
        if execution_project_root:
            try:
                from core.tools import set_workspace as rt_set_workspace
                rt_set_workspace(execution_project_root)
            except Exception:
                pass

        initial_state: AgentState = {
            "session_uuid": session_uuid,
            "requirement": requirement,
            "decision_mode": decision_mode,
            "current_phase": "planning",
            "conversation_history": [],
            "current_proposal": "",
            "confidence_score": 50.0,
            "pending_challenges": [],
            "active_agents": [a.role_key for a in AgentRegistry.list_all() if a.role_key != "summarizer"] + ["summarizer"],
            "node_sequence": 1,
            "final_output": None,
            "human_intervention": None,
            "should_pause": False,
            "iteration_count": 0,
            "last_agent_response": None,
            "current_agent": "architect",
            "last_speaker": None,
            "complexity": "complex",
            "active_agent_count": 6,
            "memory_context": "",
            "voting_phase": False,
            "votes": {},
            "vote_round": 1,
            "debate_active": False,
            "debate_challenger": None,
            "debate_round": 0,
            "debate_turn": "proposer",
            # 执行阶段
            "execution_tasks": [],
            "execution_current_task_id": None,
            "execution_task_index": 0,
            "execution_results": {},
            "execution_project_root": execution_project_root,
            "execution_retry_count": 0,
            "verification_result": None,
        }

        await ws_manager.send_to_session(session_uuid, {
            "type": "session.status",
            "session_uuid": session_uuid,
            "timestamp": datetime.utcnow().isoformat(),
            "payload": {"status": "running", "phase": "planning"},
        })

        graph = build_graph()
        final_state = await graph.ainvoke(initial_state)

        # 写入 JSONL final entry
        if jsonl_session_id:
            try:
                from core.session_store import SessionEntry
                session_store.append(jsonl_session_id, SessionEntry(
                    type="session_end",
                    data={
                        "phase": final_state.get("current_phase", ""),
                        "confidence": final_state.get("confidence_score", 50),
                    },
                ))
            except Exception:
                pass

        with DBSession(engine) as db:
            session_service.update_session_status(
                db, session_uuid,
                SessionStatus.COMPLETED if final_state.get("current_phase") == "concluded" else SessionStatus.FAILED
            )

            if final_state.get("final_output"):
                session = session_service.get_session_by_uuid(db, session_uuid)
                if session:
                    session.final_output = final_state["final_output"]
                    session.confidence_score = final_state.get("confidence_score", 50.0)
                    db.add(session)
                    db.commit()

        await ws_manager.send_to_session(session_uuid, {
            "type": "session.completed",
            "session_uuid": session_uuid,
            "timestamp": datetime.utcnow().isoformat(),
            "payload": {
                "confidence_score": final_state.get("confidence_score", 50.0),
                "final_output": final_state.get("final_output", ""),
            },
        })

        # 会话完成后提取记忆
        try:
            from services.memory_service import memory_service
            with DBSession(engine) as db:
                await memory_service.extract_and_save(session_uuid, db)
        except Exception:
            logger.debug("Memory extraction failed", exc_info=True)

    except Exception as e:
        logger.exception(f"Session {session_uuid} graph execution failed: {e}")
        with DBSession(engine) as db:
            session_service.update_session_status(db, session_uuid, SessionStatus.FAILED)
        await ws_manager.send_to_session(session_uuid, {
            "type": "error",
            "session_uuid": session_uuid,
            "timestamp": datetime.utcnow().isoformat(),
            "payload": {"message": f"Graph execution failed: {str(e)}"},
        })
