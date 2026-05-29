import asyncio
import logging
from datetime import datetime
from graph.state import AgentState
from agents.registry import AgentRegistry
from models.message import Message, MessageType, MessageSeverity
from models.decision_node import DecisionNode, NodeType, NodeStatus
from core.database import engine
from sqlmodel import Session as DBSession
from core.websocket_manager import ws_manager
from services import message_service, decision_service

logger = logging.getLogger(__name__)


# ---------------------------------------------------------------------------
# 蹇參鍒嗘祦
# ---------------------------------------------------------------------------

async def classify_intent(state: AgentState) -> AgentState:
    """鐢?fast model 鍒?柇闇?姹傚鏉傚害锛屽垎娴佸埌涓嶅悓澶勭悊璺緞"""
    from core.config import settings
    from langchain_openai import ChatOpenAI

    fast_llm = ChatOpenAI(
        model=settings.LLM_MODEL_FAST,
        temperature=0,
        api_key=settings.LLM_API_KEY,
        base_url=settings.get_llm_base_url(),
        max_tokens=10,
    )

    prompt = f"""Judge requirement complexity. Return one word (simple/medium/complex):

simple  = casual chat, single question, no multi-person discussion
medium  = clear scope design, 2-3 experts
complex = system design, multi-module, high risk, full debate
闇?姹傦細{state['requirement']}

Return: simple or medium or complex"""

    try:
        resp = await fast_llm.ainvoke(prompt)
        complexity = resp.content.strip().lower()
        if complexity not in ("simple", "medium", "complex"):
            complexity = "complex"
    except Exception:
        complexity = "complex"

    agent_count_map = {"simple": 1, "medium": 3, "complex": 6}

    session_uuid = state["session_uuid"]
    await ws_manager.send_to_session(session_uuid, {
        "type": "phase.changed",
        "session_uuid": session_uuid,
        "timestamp": datetime.utcnow().isoformat(),
        "payload": {"old_phase": "planning", "new_phase": f"classified:{complexity}"},
    })

    # medium 鏃剁缉鍑?active_agents 鍒板墠3涓紙architect + 涓嬩袱涓級
    active_agents = state.get("active_agents", [])
    agent_count = agent_count_map[complexity]
    if complexity == "medium" and len(active_agents) > agent_count:

        trimmed = ["architect"]
        for a in active_agents:
            if a not in trimmed and a != "summarizer" and len(trimmed) < agent_count:
                trimmed.append(a)
        trimmed.append("summarizer")
        active_agents = trimmed


    memory_context = ""
    try:
        from services.memory_service import memory_service
        from core.database import engine as _engine
        with DBSession(_engine) as db:
            memory_context = memory_service.get_relevant(state["requirement"], db)
    except Exception:
        pass

    return {
        **state,
        "complexity": complexity,
        "active_agent_count": agent_count,
        "active_agents": active_agents,
        "memory_context": memory_context,
    }


async def single_response(state: AgentState) -> AgentState:
    """simple 澶嶆潅搴?細鏋舵瀯甯堢洿鎺?洖绛旓紝涓嶈蛋杈?娴佺?"""
    agent = AgentRegistry.get("architect")
    if not agent:
        return {**state, "current_phase": "concluded", "final_output": "鏃犲彲鐢?Agent"}

    session_uuid = state["session_uuid"]

    await ws_manager.send_to_session(session_uuid, {
        "type": "agent.thinking",
        "session_uuid": session_uuid,
        "timestamp": datetime.utcnow().isoformat(),
        "payload": {"agent": "architect"},
    })

    result = await agent.respond(
        session_context=state["requirement"],
        current_proposal="",
        conversation_history=[],
        session_uuid=session_uuid,
        workspace_path=state.get("execution_project_root", ""),
    )

    # 鍙戦?佸伐鍏疯皟鐢?簨浠?
    tool_calls = getattr(agent, '_last_tool_calls', [])
    if tool_calls:
        for tc in tool_calls:
            await ws_manager.send_to_session(session_uuid, {
                "type": "agent.tool_call",
                "session_uuid": session_uuid,
                "timestamp": datetime.utcnow().isoformat(),
                "payload": {
                    "from_agent": "architect",
                    "tool": tc.get("tool", "?"),
                    "input": tc.get("input", ""),
                    "output": tc.get("output", ""),
                },
            })
        agent._last_tool_calls = []

    content = result.get("content", "")

    # send message
    await ws_manager.send_to_session(session_uuid, {
        "type": "agent.message.start",
        "session_uuid": session_uuid,
        "timestamp": datetime.utcnow().isoformat(),
        "payload": {"from_agent": "architect", "message_type": result.get("message_type", "PROPOSE")},
    })
    words = content.split(" ")
    chunk_size = max(1, len(words) // 8) or 3
    for i in range(0, len(words), chunk_size):
        chunk = " ".join(words[i:i + chunk_size])
        await ws_manager.send_to_session(session_uuid, {
            "type": "agent.message.chunk",
            "session_uuid": session_uuid,
            "timestamp": datetime.utcnow().isoformat(),
            "payload": {"from_agent": "architect", "chunk": chunk},
        })
        await asyncio.sleep(0.03)

    await ws_manager.send_to_session(session_uuid, {
        "type": "agent.message.done",
        "session_uuid": session_uuid,
        "timestamp": datetime.utcnow().isoformat(),
        "payload": {
            "from_agent": "architect",
            "message_type": result.get("message_type", "PROPOSE"),
            "content": content,
            "node_id": "",
            "confidence_score": 90.0,
        },
    })

    # 瀛?DB
    from models.message import Message, MessageType
    usage = result.get("_usage", {})
    msg = Message(
        session_uuid=session_uuid,
        from_agent="architect",
        message_type=MessageType(result.get("message_type", "PROPOSE")),
        content=content,
        evidence=result.get("evidence"),
    )
    with DBSession(engine) as db:
        db.add(msg)
        db.commit()


    should_execute = False
    project_root = state.get("execution_project_root")
    if not project_root:
        from tools.file_tools import get_workspace
        ws = get_workspace()
        project_root = str(ws) if ws else None

    from graph.edges import should_enter_execution
    exec_state = {**state, "confidence_score": 90.0, "current_proposal": content, "execution_project_root": project_root}
    should_execute = should_enter_execution(exec_state)

    if should_execute:
        return {
            **state,
            "current_proposal": content,
            "confidence_score": 90.0,
            "iteration_count": 1,
            "execution_project_root": project_root,
        }

    return {
        **state,
        "current_proposal": content,
        "confidence_score": 90.0,
        "current_phase": "concluded",
        "final_output": content,
        "iteration_count": 1,
    }


session_pause_flags: dict[str, bool] = {}


async def run_agent_response(state: AgentState) -> AgentState:
    """鎵?褰撳墠 Agent 鐨勫洖搴旓細璁?/鎶曠?/杈?"""
    agent_key = state.get("current_agent")
    if not agent_key:
        return state

    agent = AgentRegistry.get(agent_key)
    if not agent:
        return state

    # Check pause flag
    while session_pause_flags.get(state["session_uuid"]):
        state["should_pause"] = True
        await asyncio.sleep(0.5)

    # 鎶曠?闃舵
    if state.get("voting_phase"):
        return await _run_vote_response(state, agent_key, agent)

    await ws_manager.send_to_session(state["session_uuid"], {
        "type": "agent.thinking",
        "session_uuid": state["session_uuid"],
        "timestamp": datetime.utcnow().isoformat(),
        "payload": {"agent": agent_key},
    })

    response = await _run_agent_response_inner(agent, state)

    # Forward tool call events (if any)
    tool_calls = getattr(agent, '_last_tool_calls', [])
    if tool_calls:
        for tc in tool_calls:
            await ws_manager.send_to_session(state["session_uuid"], {
                "type": "agent.tool_call",
                "session_uuid": state["session_uuid"],
                "timestamp": datetime.utcnow().isoformat(),
                "payload": {
                    "from_agent": agent_key,
                    "tool": tc.get("tool", "?"),
                    "input": tc.get("input", ""),
                    "output": tc.get("output", ""),
                },
            })
        agent._last_tool_calls = []

    # 浼祦寮忚緭鍑?
    content = response.get("content", "")
    await ws_manager.send_to_session(state["session_uuid"], {
        "type": "agent.message.start",
        "session_uuid": state["session_uuid"],
        "timestamp": datetime.utcnow().isoformat(),
        "payload": {"from_agent": agent_key, "message_type": response.get("message_type", "PROPOSE")},
    })
    words = content.split(" ")
    chunk_size = max(1, len(words) // 8) or 3
    for i in range(0, len(words), chunk_size):
        chunk = " ".join(words[i:i + chunk_size])
        await ws_manager.send_to_session(state["session_uuid"], {
            "type": "agent.message.chunk",
            "session_uuid": state["session_uuid"],
            "timestamp": datetime.utcnow().isoformat(),
            "payload": {"from_agent": agent_key, "chunk": chunk},
        })
        await asyncio.sleep(0.03)

    state["last_agent_response"] = response
    state["iteration_count"] += 1

    usage = response.get("_usage", {})
    msg = Message(
        session_uuid=state["session_uuid"],
        from_agent=agent_key,
        message_type=MessageType(response.get("message_type", "PROPOSE")),
        content=response.get("content", ""),
        evidence=response.get("evidence"),
        severity=MessageSeverity(response["severity"]) if response.get("severity") else None,
        requires_response=response.get("requires_response", False),
        confidence_delta=_calc_confidence_delta(response),
        prompt_tokens=usage.get("prompt_tokens", 0),
        completion_tokens=usage.get("completion_tokens", 0),
        total_tokens=usage.get("total_tokens", 0),
        model_name=response.get("_model_name"),
    )

    short_uuid = state["session_uuid"].split("-")[0]
    node_id = f"{short_uuid}-{state['node_sequence']:03d}"
    state["node_sequence"] += 1
    msg.node_id = node_id
    confidence_delta = msg.confidence_delta or 0

    with DBSession(engine) as db:
        message_service.create_message(db, msg)

        node_type = _map_node_type(response.get("message_type", "PROPOSE"))
        node = DecisionNode(
            node_id=node_id,
            session_uuid=state["session_uuid"],
            agent_role_key=agent_key,
            node_type=node_type,
            title=response.get("content", "")[:50],
            summary=response.get("content", ""),
            confidence=state["confidence_score"] + confidence_delta,
            status=NodeStatus.ACTIVE,
        )
        decision_service.create_decision_node(db, node)

    await ws_manager.send_to_session(state["session_uuid"], {
        "type": "decision.node.created",
        "session_uuid": state["session_uuid"],
        "timestamp": datetime.utcnow().isoformat(),
        "payload": {
            "node_id": node_id,
            "agent_role_key": agent_key,
            "node_type": node_type.value if hasattr(node_type, 'value') else str(node_type),
            "title": node.title,
            "confidence": node.confidence,
            "status": node.status.value if hasattr(node.status, 'value') else str(node.status),
        },
    })

    old_confidence = state["confidence_score"]
    state["confidence_score"] = max(0, min(100, state["confidence_score"] + confidence_delta))

    if abs(state["confidence_score"] - old_confidence) > 0.01:
        await ws_manager.send_to_session(state["session_uuid"], {
            "type": "confidence.updated",
            "session_uuid": state["session_uuid"],
            "timestamp": datetime.utcnow().isoformat(),
            "payload": {
                "old_confidence": old_confidence,
                "new_confidence": state["confidence_score"],
                "delta": confidence_delta,
                "triggered_by": agent_key,
            },
        })
    state["conversation_history"].append({
        "from_agent": agent_key,
        "message_type": response.get("message_type", "PROPOSE"),
        "content": response.get("content", ""),
        "node_id": node_id,
    })

    msg_type = response.get("message_type")
    if msg_type == "CHALLENGE":
        state["pending_challenges"].append(node_id)
    elif msg_type == "RESPOND" and state.get("pending_challenges"):
        state["pending_challenges"].pop(0)

    await _resolve_node_statuses(state, agent_key, msg_type, node_id)

    # 杈?妯?紡锛氭娴嬫槸鍚?簲杩涘叆杈?
    decision_mode = state.get("decision_mode", "threshold")
    if decision_mode == "debate" and not state.get("debate_active"):
        if _should_start_debate(state, response):
            state["debate_active"] = True
            state["debate_challenger"] = agent_key
            state["debate_round"] = 1
            state["debate_turn"] = "proposer"

    old_phase = state.get("current_phase")
    state["last_speaker"] = agent_key
    _determine_next_agent(state, agent_key)

    # 妫?娴嬫姇绁?垰寮?濮?鈫?鍙戦??vote.started 浜嬩欢
    if state.pop("_vote_just_started", False):
        active_voters = [k for k in state.get("active_agents", []) if k != "summarizer"]
        await ws_manager.send_to_session(state["session_uuid"], {
            "type": "vote.started",
            "session_uuid": state["session_uuid"],
            "timestamp": datetime.utcnow().isoformat(),
            "payload": {
                "voters": active_voters,
                "vote_round": state.get("vote_round", 1),
            },
        })

    if state.get("current_phase") != old_phase:
        await ws_manager.send_to_session(state["session_uuid"], {
            "type": "phase.changed",
            "session_uuid": state["session_uuid"],
            "timestamp": datetime.utcnow().isoformat(),
            "payload": {
                "old_phase": old_phase,
                "new_phase": state["current_phase"],
            },
        })

    await ws_manager.send_to_session(state["session_uuid"], {
        "type": "agent.message.done",
        "session_uuid": state["session_uuid"],
        "timestamp": datetime.utcnow().isoformat(),
        "payload": {
            "from_agent": agent_key,
            "message_type": response.get("message_type", "PROPOSE"),
            "content": response.get("content", ""),
            "node_id": node_id,
            "confidence_score": state["confidence_score"],
        },
    })

    return state


# ---------------------------------------------------------------------------
# 鎶曠?閫昏緫
# ---------------------------------------------------------------------------

def _should_trigger_vote(state: AgentState) -> bool:
    """Should trigger vote (weighted_vote or debate mode)?"""
    from core.config import settings as cfg

    if state.get("voting_phase"):
        return False  # 宸插湪鎶曠?涓?
    # 瀹夊叏闃?锛氳凯浠ｈ?楀敖
    if state["iteration_count"] >= cfg.MAX_ITERATIONS:
        return True

    # Confidence threshold met
    if state["confidence_score"] >= cfg.CONFIDENCE_AUTO_APPROVE:
        return True

    # 涓?杞腑鎵?鏈夋椿璺?Agent 閮藉彂瑷?浜?涓?鏃犳湭鍥炲簲璐?枒
    history = state.get("conversation_history", [])
    if not history:
        return False

    active = [k for k in state.get("active_agents", []) if k != "summarizer"]
    round_spoken = set()
    for h in reversed(history):
        agent = h.get("from_agent", "")
        round_spoken.add(agent)
        if agent == "architect":
            break

    all_spoken = all(a in round_spoken for a in active)
    no_pending = not state.get("pending_challenges")

    return all_spoken and no_pending and state["iteration_count"] >= 2


async def _run_vote_response(state: AgentState, agent_key: str, agent) -> AgentState:
    """Vote phase: current agent votes on proposal"""
    response = await _run_agent_response_inner(agent, state)

    vote = response.get("vote", "for")
    if vote not in ("for", "against"):
        vote = "for" if response.get("message_type") in ("SUPPORT", "CONCLUDE") else "against"

    state["votes"][agent_key] = vote
    state["iteration_count"] += 1

    # 鍙戦?佹姇绁?秷鎭?
    content = f"鎶曠?: {vote.upper()} 鈥?{response.get('reasoning', response.get('content', ''))}"
    await ws_manager.send_to_session(state["session_uuid"], {
        "type": "agent.message.done",
        "session_uuid": state["session_uuid"],
        "timestamp": datetime.utcnow().isoformat(),
        "payload": {
            "from_agent": agent_key,
            "message_type": "CONCLUDE",
            "content": content,
            "vote": vote,
            "confidence_score": state["confidence_score"],
        },
    })

    # 鍒涘缓 VOTE 绫诲瀷鐨?DecisionNode
    short_uuid = state["session_uuid"].split("-")[0]
    node_id = f"{short_uuid}-v{state['vote_round']}-{state['node_sequence']:03d}"
    state["node_sequence"] += 1

    with DBSession(engine) as db:
        node = DecisionNode(
            node_id=node_id,
            session_uuid=state["session_uuid"],
            agent_role_key=agent_key,
            node_type=NodeType.VOTE,
            title=f"{agent_key}: {vote.upper()}",
            summary=response.get("reasoning", ""),
            confidence=state["confidence_score"],
            status=NodeStatus.ACTIVE,
            vote_for=1 if vote == "for" else 0,
            vote_against=1 if vote == "against" else 0,
        )
        decision_service.create_decision_node(db, node)

    await ws_manager.send_to_session(state["session_uuid"], {
        "type": "decision.node.created",
        "session_uuid": state["session_uuid"],
        "timestamp": datetime.utcnow().isoformat(),
        "payload": {
            "node_id": node_id,
            "agent_role_key": agent_key,
            "node_type": "vote",
            "title": node.title,
            "confidence": node.confidence,
            "status": "active",
            "vote": vote,
        },
    })

    # 妫?鏌?槸鍚?墍鏈夋椿璺?Agent 閮芥姇绁?簡
    active = [k for k in state.get("active_agents", []) if k != "summarizer"]
    all_voted = all(a in state["votes"] for a in active)

    if all_voted:
        await _finalize_vote(state)
    else:
        # 鎵句笅涓?涓湭鎶曠?鐨?Agent
        for a in active:
            if a not in state["votes"]:
                state["current_agent"] = a
                break

    return state


async def _finalize_vote(state: AgentState):
    """璁＄畻鎶曠?缁撴灉锛屽彂閫?vote.result 浜嬩欢"""
    from core.config import settings as cfg

    votes = state["votes"]
    active = [k for k in state.get("active_agents", []) if k != "summarizer"]

    # 鍔犳潈璁＄畻
    total_weight = 0.0
    for_weight = 0.0
    for a in active:
        agent = AgentRegistry.get(a)
        weight = agent.authority_score if agent else 1.0
        total_weight += weight
        if votes.get(a) == "for":
            for_weight += weight

    weighted_for = for_weight / total_weight if total_weight > 0 else 0
    passed = weighted_for >= cfg.VOTE_PASS_THRESHOLD
    vote_round = state.get("vote_round", 1)

    await ws_manager.send_to_session(state["session_uuid"], {
        "type": "vote.result",
        "session_uuid": state["session_uuid"],
        "timestamp": datetime.utcnow().isoformat(),
        "payload": {
            "for": round(weighted_for, 4),
            "against": round(1 - weighted_for, 4),
            "passed": passed,
            "votes": dict(votes),
            "weighted_for": round(weighted_for, 4),
            "vote_round": vote_round,
        },
    })

    # Update all VOTE node statuses
    with DBSession(engine) as db:
        nodes = decision_service.get_nodes_by_session(db, state["session_uuid"])
        for n in nodes:
            if n.node_type == NodeType.VOTE and n.status == NodeStatus.ACTIVE:
                new_status = NodeStatus.APPROVED if passed else NodeStatus.REJECTED
                decision_service.update_node_status(db, n.node_id, new_status)
                await ws_manager.send_to_session(state["session_uuid"], {
                    "type": "decision.node.updated",
                    "session_uuid": state["session_uuid"],
                    "timestamp": datetime.utcnow().isoformat(),
                    "payload": {
                        "node_id": n.node_id,
                        "old_status": "active",
                        "new_status": new_status.value,
                        "confidence": n.confidence,
                    },
                })

    if passed or vote_round >= cfg.MAX_VOTE_ROUNDS:
        # 閫氳繃 鎴?瓒呰繃鏈?澶?姇绁?疆娆?鈫?鎬荤粨
        state["current_agent"] = "summarizer"
# 涓嶈缃?current_phase="concluded"鈥斺?旇 route_next 鍒?柇鏄惁搴旇繘鍏?墽琛岄樁娈?
        state["voting_phase"] = False
    else:
# 涓嶉?氳繃 鈫?鏋舵瀯甯堜慨鏀规柟妗堬紝杩涘叆鏂颁竴杞璁?
        state["vote_round"] = vote_round + 1
        state["votes"] = {}
        state["voting_phase"] = False
        state["debate_active"] = False
        state["current_agent"] = "architect"
        state["current_phase"] = "reviewing"


# ---------------------------------------------------------------------------
# 杈?閫昏緫
# ---------------------------------------------------------------------------

def _should_start_debate(state: AgentState, response: dict) -> bool:
    """杈?妯?紡锛欻IGH/CRITICAL CHALLENGE 瑙?彂杈?"""
    msg_type = response.get("message_type")
    severity = response.get("severity")
    return msg_type == "CHALLENGE" and severity in ("HIGH", "CRITICAL")


def _start_voting(state: AgentState):
    """杩涘叆鎶曠?闃舵锛氳缃爣璁帮紝鐢?run_agent_response 鍙戦??WS 浜嬩欢"""
    state["voting_phase"] = True
    state["votes"] = {}
    state["_vote_just_started"] = True
    active = [k for k in state.get("active_agents", []) if k != "summarizer"]
    state["current_agent"] = active[0] if active else "summarizer"


def _handle_debate_turn(state: AgentState, last_agent: str):
    """Agent selection in debate mode: proposer/challenger alternate"""
    _handle_debate_turn_sync(state, last_agent)


# ---------------------------------------------------------------------------
# Agent 閫夋嫨
# ---------------------------------------------------------------------------

def _determine_next_agent(state: AgentState, last_agent: str):
    """鍐冲畾涓嬩竴涓彂瑷?鐨?Agent锛屾敮鎸?threshold/weighted_vote/debate 涓夌妯?紡"""
    from core.config import settings as cfg

    decision_mode = state.get("decision_mode", "threshold")

    # 鎬荤粨鍛樺彂瑷?鍚?鈫?缁撴潫
    if last_agent == "summarizer":
        return

    # --- threshold 妯?紡锛氬師鏈夐?昏緫 ---
    if decision_mode == "threshold":
        _determine_next_agent_threshold(state, last_agent)
        return

    # --- weighted_vote / debate 鍏辨湁閫昏緫 ---
    # Threshold met -> vote
    if state["confidence_score"] > cfg.CONFIDENCE_AUTO_APPROVE:
        if decision_mode in ("weighted_vote", "debate") and not state.get("voting_phase"):
            _start_voting(state)
            return
        state["current_agent"] = "summarizer"
        return

    # Max iterations -> vote
    if state["iteration_count"] >= cfg.MAX_ITERATIONS:
        if decision_mode in ("weighted_vote", "debate") and not state.get("voting_phase"):
            _start_voting(state)
            return
        state["current_agent"] = "summarizer"
        return

    # --- debate 妯?紡锛氳京璁洪厤瀵?---
    if decision_mode == "debate" and state.get("debate_active"):
        _handle_debate_turn_sync(state, last_agent)
        return

    # --- weighted_vote / debate 璁?闃舵 ---
    # 妫?鏌?槸鍚?簲瑙?彂鎶曠?
    if _should_trigger_vote(state):
        _start_voting(state)
        return

    # 鏅?氳璁洪樁娈碉細涓?threshold 鐩稿悓鐨勮疆娆￠?昏緫
    _determine_next_agent_threshold(state, last_agent)


def _determine_next_agent_threshold(state: AgentState, last_agent: str):
    """Original threshold mode agent selection logic

    娉?剰锛氫笉鍦?澶勮缃?current_phase="concluded"锛岃璺敱鍑芥暟 route_next
    """
    from core.config import settings as cfg

    if state["confidence_score"] > cfg.CONFIDENCE_AUTO_APPROVE:
        state["current_agent"] = "summarizer"
        # Don't set current_phase=concluded, let route_next decide
        return

    if state["iteration_count"] >= cfg.MAX_ITERATIONS:
        state["current_agent"] = "summarizer"
        # 鍚屼笂
        return

    all_agents = AgentRegistry.list_all()
    active = []
    for a in all_agents:
        if a.role_key == "summarizer":
            continue
        if a.should_activate(state.get("requirement", "")):
            active.append(a)

    active.sort(key=lambda a: a.authority_score, reverse=True)
    active_keys = [a.role_key for a in active]

    if "architect" not in active_keys:
        active_keys.insert(0, "architect")

    state["active_agents"] = active_keys + ["summarizer"]

    history = state.get("conversation_history", [])
    round_spoken = []
    for h in reversed(history):
        agent = h.get("from_agent", "")
        if agent == "architect":
            round_spoken.append(agent)
            break
        if agent not in round_spoken:
            round_spoken.append(agent)

    pending = state.get("pending_challenges", [])
    if pending:
        if last_agent == "architect" and "architect" in round_spoken:
            pass
        elif last_agent != "architect":
            state["current_agent"] = "architect"
            return

    for role_key in active_keys:
        if role_key not in round_spoken and role_key != last_agent:
            state["current_agent"] = role_key
            if state["current_phase"] == "planning":
                state["current_phase"] = "reviewing"
            return


    decision_mode = state.get("decision_mode", "threshold")
    if decision_mode != "threshold":
        # Let architect start new round
        state["current_agent"] = "architect"
        return

    state["current_agent"] = "summarizer"
    # 涓嶈缃?current_phase="concluded"鈥斺?旇 route_next 鍒?柇鏄惁搴旇繘鍏?墽琛岄樁娈?

def _handle_debate_turn_sync(state: AgentState, last_agent: str):
    """杈?閰嶅锛歱roposer/challenger 浜?浛锛堝悓姝?増鏈級"""
    from core.config import settings as cfg

    turn = state.get("debate_turn", "proposer")
    challenger = state.get("debate_challenger")

    if turn == "proposer":
        state["current_agent"] = "architect"
        state["debate_turn"] = "challenger"
    elif turn == "challenger":
        state["current_agent"] = challenger
        new_round = state.get("debate_round", 1) + 1
        if new_round > cfg.DEBATE_MAX_ROUNDS:
            state["debate_active"] = False
            state["voting_phase"] = True
            state["votes"] = {}
            state["current_agent"] = _first_voter(state)
        else:
            state["debate_round"] = new_round
            state["debate_turn"] = "proposer"


def _first_voter(state: AgentState) -> str:
    """杩斿洖绗竴涓簲鎶曠?鐨?Agent"""
    active = [k for k in state.get("active_agents", []) if k != "summarizer"]
    return active[0] if active else "summarizer"


# ---------------------------------------------------------------------------
# Agent 鎵?
# ---------------------------------------------------------------------------

async def _run_agent_response_inner(agent, state: dict) -> dict:
    """Agent 鍥炲簲锛氫紭鍏堣蛋 CrewAI锛堝甫宸?叿锛夛紝闄嶇骇璧?LangChain"""
    from core.config import settings as cfg

    # Build responding_to context when there are pending challenges
    responding_to = None
    if state.get("pending_challenges"):
        history = state.get("conversation_history", [])
        for h in reversed(history):
            if h.get("message_type") == "CHALLENGE":
                responding_to = {"from_agent": h.get("from_agent", ""), "content": h.get("content", "")}
                break

    if getattr(cfg, 'ENABLE_AGENT_TOOLS', False) and agent.crew_agent:
        return await _run_with_crewai(agent, state, responding_to=responding_to)

    return await agent.respond(
        session_context=state["requirement"],
        current_proposal=state.get("current_proposal", ""),
        conversation_history=state.get("conversation_history", []),
        responding_to=responding_to,
        voting_phase=state.get("voting_phase", False),
        session_uuid=state.get("session_uuid", ""),
        confidence_score=state.get("confidence_score", 50.0),
        pending_challenges=state.get("pending_challenges", []),
        memory_context=state.get("memory_context", ""),
        workspace_path=state.get("execution_project_root", ""),
    )


async def _run_with_crewai(agent, state: dict, responding_to: dict | None = None) -> dict:
    """Execute via CrewAI (with tool calls), return compatible dict. Falls back to LangChain on failure."""
    import json as _json

    try:
        from crewai import Task as CrewTask, Crew as CrewCrew
    except ImportError:
        return await agent.respond(
            session_context=state["requirement"],
            current_proposal=state.get("current_proposal", ""),
            conversation_history=state.get("conversation_history", []),
            responding_to=responding_to,
            voting_phase=state.get("voting_phase", False),
            confidence_score=state.get("confidence_score", 50.0),
            pending_challenges=state.get("pending_challenges", []),
            memory_context=state.get("memory_context", ""),
            workspace_path=state.get("execution_project_root", ""),
        )

    prompt = agent._build_user_prompt(
        state["requirement"],
        state.get("current_proposal", ""),
        state.get("conversation_history", []),
        responding_to=responding_to,
        voting_phase=state.get("voting_phase", False),
        confidence_score=state.get("confidence_score", 50.0),
        pending_challenges=state.get("pending_challenges", []),
            memory_context=state.get("memory_context", ""),
            workspace_path=state.get("execution_project_root", ""),
        )

    try:
        task = CrewTask(
            description=prompt,
            expected_output="鎸?JSON 鏍煎紡杈撳嚭浣犵殑涓撲笟鍒嗘瀽缁撹",
            agent=agent.crew_agent,
        )

        mini_crew = CrewCrew(agents=[agent.crew_agent], tasks=[task], verbose=False)
        result = mini_crew.kickoff()

        raw = str(result.raw) if result and hasattr(result, 'raw') else str(result or "")

        try:
            parsed = _json.loads(raw)
            parsed.setdefault("message_type", "PROPOSE")
            parsed.setdefault("confidence_assessment", 50)
            parsed.setdefault("reasoning", "")
            return parsed
        except (_json.JSONDecodeError, TypeError):
            return {
                "message_type": "PROPOSE",
                "content": raw,
                "evidence": None,
                "severity": None,
                "requires_response": False,
                "confidence_assessment": 50,
                "reasoning": "CrewAI 杈撳嚭",
            }
    except Exception as e:
        logger.warning(f"CrewAI failed, falling back to LangChain: {e}")
        return await agent.respond(
            session_context=state["requirement"],
            current_proposal=state.get("current_proposal", ""),
            conversation_history=state.get("conversation_history", []),
            responding_to=responding_to,
            voting_phase=state.get("voting_phase", False),
            confidence_score=state.get("confidence_score", 50.0),
            pending_challenges=state.get("pending_challenges", []),
            memory_context=state.get("memory_context", ""),
            workspace_path=state.get("execution_project_root", ""),
        )


# ---------------------------------------------------------------------------
# 杈呭姪鍑芥暟
# ---------------------------------------------------------------------------

def _calc_confidence_delta(response: dict) -> float:
    msg_type = response.get("message_type", "")
    if msg_type == "SUPPORT":
        assessment = response.get("confidence_assessment")
        if assessment is None:
            return 5
        raw = assessment - 50
        return max(5.0, min(10.0, raw))
    elif msg_type == "CHALLENGE":
        severity = response.get("severity", "MEDIUM")
        deltas = {"LOW": -5, "MEDIUM": -15, "HIGH": -20, "CRITICAL": -25}
        return deltas.get(severity, -10)
    elif msg_type == "RESPOND":
        return 15
    elif msg_type == "CONCLUDE":
        return 10
    return 0


async def _resolve_node_statuses(state: AgentState, current_agent: str, msg_type: str, current_node_id: str):
    """鏍规嵁瀵硅瘽杩涘睍鏇存柊鑺傜偣鐘舵?? 鍙戦??decision.node.updated 浜嬩欢"""
    session_uuid = state["session_uuid"]
    from core.config import settings as cfg

    updates: list[tuple[str, NodeStatus]] = []

    if msg_type == "RESPOND" and state.get("pending_challenges"):
        resolved_challenge = state["pending_challenges"][-1] if state["pending_challenges"] else None
        if resolved_challenge:
            updates.append((resolved_challenge, NodeStatus.REJECTED))
        history = state.get("conversation_history", [])
        for h in reversed(history[:-1]):
            if h.get("message_type") == "PROPOSE" and h.get("node_id"):
                updates.append((h["node_id"], NodeStatus.MODIFIED))
                break

    if msg_type == "SUPPORT" and state["confidence_score"] >= cfg.CONFIDENCE_AUTO_APPROVE:
        updates.append((current_node_id, NodeStatus.APPROVED))

    if msg_type == "CONCLUDE":
        with DBSession(engine) as db:
            active_nodes = decision_service.get_nodes_by_session(db, session_uuid)
            for n in active_nodes:
                if n.status == NodeStatus.ACTIVE:
                    updates.append((n.node_id, NodeStatus.APPROVED))

    if not updates:
        return

    with DBSession(engine) as db:
        for node_id, new_status in updates:
            node = decision_service.update_node_status(db, node_id, new_status)
            if not node:
                continue
            await ws_manager.send_to_session(session_uuid, {
                "type": "decision.node.updated",
                "session_uuid": session_uuid,
                "timestamp": datetime.utcnow().isoformat(),
                "payload": {
                    "node_id": node_id,
                    "old_status": "active",
                    "new_status": new_status.value,
                    "confidence": node.confidence,
                    "triggered_by": current_agent,
                },
            })


def _map_node_type(message_type: str) -> NodeType:
    mapping = {
        "PROPOSE": NodeType.PROPOSAL,
        "CHALLENGE": NodeType.CHALLENGE,
        "SUPPORT": NodeType.REVISION,
        "RESPOND": NodeType.REVISION,
        "QUESTION": NodeType.CHALLENGE,
        "CONCLUDE": NodeType.OUTPUT,
    }
    return mapping.get(message_type, NodeType.PROPOSAL)


# ---------------------------------------------------------------------------
# 鎵?闃舵鑺傜偣
# ---------------------------------------------------------------------------

async def run_decompose_tasks(state: AgentState) -> AgentState:
    """Decompose approved proposal into executable task list"""
    from services.task_decomposer import TaskDecomposer
    from services import task_service
    import json as _json

    session_uuid = state["session_uuid"]

    # 浠?current_proposal 鎴栧璇濆巻鍙蹭腑鎻愬彇宸查?氳繃鐨勬柟妗?
    proposal = state.get("current_proposal", "")
    if not proposal:
        for msg in reversed(state.get("conversation_history", [])):
            if msg.get("message_type") in ("PROPOSE", "CONCLUDE"):
                proposal = msg.get("content", "")
                break
        if not proposal:
            proposal = state.get("requirement", "")

    agent_keys = [k for k in state.get("active_agents", []) if k != "summarizer"]

    with DBSession(engine) as db:
        decomposer = TaskDecomposer()
        tasks = await decomposer.decompose(
            requirement=proposal,
            available_agents=agent_keys,
            db=db,
            mode="execution",
        )

        # Empty task list protection
        if not tasks:
            import uuid as _uuid
            from models.task import AgentTask
            tasks = [AgentTask(
                task_id=str(_uuid.uuid4()),
                session_uuid=session_uuid,
                title="瀹炵幇鏂规",
                description=proposal[:500],
                assigned_agent="architect",
                expected_output="Write code and create files according to the proposal",
                depends_on="[]",
            )]

        for t in tasks:
            t.session_uuid = session_uuid
        task_service.create_tasks(db, tasks)

        task_dicts = []
        for t in tasks:
            task_dicts.append({
                "task_id": t.task_id,
                "title": t.title,
                "description": t.description,
                "assigned_agent": t.assigned_agent,
                "expected_output": t.expected_output,
                "depends_on": _json.loads(t.depends_on) if t.depends_on else [],
                "status": "pending",
            })


    project_root = state.get("execution_project_root")
    if not project_root:
        from tools.file_tools import get_workspace
        ws = get_workspace()
        project_root = str(ws) if ws else None

    # 鏃犲伐浣滃尯鍒欒烦杩囨墽琛岋紝鐩存帴缁撴潫
    if not project_root:
        return {**state, "current_phase": "concluded", "final_output": "No workspace, skip execution phase"}

    old_phase = state.get("current_phase", "reviewing")
    new_state = {
        **state,
        "execution_tasks": task_dicts,
        "execution_task_index": 0,
        "execution_results": {},
        "execution_current_task_id": None,
        "execution_project_root": project_root,
        "execution_retry_count": 0,
        "verification_result": None,
        "current_phase": "executing",
    }

    await ws_manager.send_to_session(session_uuid, {
        "type": "phase.changed",
        "session_uuid": session_uuid,
        "timestamp": datetime.utcnow().isoformat(),
        "payload": {"old_phase": old_phase, "new_phase": "executing"},
    })
    await ws_manager.send_to_session(session_uuid, {
        "type": "execution.started",
        "session_uuid": session_uuid,
        "timestamp": datetime.utcnow().isoformat(),
        "payload": {"proposal": proposal[:500], "task_count": len(task_dicts)},
    })
    await ws_manager.send_to_session(session_uuid, {
        "type": "session.tasks_decomposed",
        "session_uuid": session_uuid,
        "timestamp": datetime.utcnow().isoformat(),
        "payload": {"tasks": task_dicts},
    })

    return new_state


async def run_execute_task(state: AgentState) -> AgentState:
    """鎵?鍗曚釜浠诲姟锛欰gent 鍒囨崲鍒版墽琛屾?寮忥紝浣跨敤 CrewAI 澶氳疆宸?叿寰幆"""
    import json as _json
    from models.task import TaskStatus
    from services import task_service, artifact_service

    session_uuid = state["session_uuid"]
    tasks = state.get("execution_tasks", [])
    index = state.get("execution_task_index", 0)

    # 鎵?鏈変换鍔?墽琛屽畬姣曪紝杩涘叆楠岃瘉闃舵
    if index >= len(tasks):
        return {**state, "current_phase": "verifying"}

    task = tasks[index]
    task_id = task["task_id"]


    depends_on = task.get("depends_on", [])
    results = state.get("execution_results", {})
    for dep_title in depends_on:
        dep_id = None
        for t in tasks:
            if t["title"] == dep_title:
                dep_id = t["task_id"]
                break
        if dep_id and dep_id in results:
            if not results[dep_id].get("success", True):
                # 渚濊禆浠诲姟澶辫触锛屾爣璁板綋鍓嶄换鍔?篃澶辫触
                results[task_id] = {"output": f"Dependency task '{dep_title}' failed, skip", "files_modified": [], "commands_run": [], "success": False}
                task["status"] = "failed"
                tasks[index] = task
                with DBSession(engine) as db:
                    task_service.update_task_status(db, task_id, TaskStatus.FAILED, output=results[task_id]["output"])
                await ws_manager.send_to_session(session_uuid, {
                    "type": "task.failed",
                    "session_uuid": session_uuid,
                    "timestamp": datetime.utcnow().isoformat(),
                    "payload": {"task_id": task_id, "error": results[task_id]["output"]},
                })
                return {**state, "execution_task_index": index + 1, "execution_results": results, "execution_tasks": tasks}

    agent_key = task.get("assigned_agent", "architect")
    agent = AgentRegistry.get(agent_key)
    if not agent:
        agent = AgentRegistry.get("architect")
        agent_key = "architect"

    project_root = state.get("execution_project_root", "")

    # Update DB status + send events
    with DBSession(engine) as db:
        task_service.update_task_status(db, task_id, TaskStatus.RUNNING)

    await ws_manager.send_to_session(session_uuid, {
        "type": "task.started",
        "session_uuid": session_uuid,
        "timestamp": datetime.utcnow().isoformat(),
        "payload": {"task_id": task_id, "title": task["title"], "assigned_agent": agent_key},
    })
    await ws_manager.send_to_session(session_uuid, {
        "type": "agent.thinking",
        "session_uuid": session_uuid,
        "timestamp": datetime.utcnow().isoformat(),
        "payload": {"agent": agent_key},
    })

    # 鏋勫缓涓婁笅鏂囷細宸查?氳繃鐨勬柟妗?+ 宸插畬鎴愮殑浠诲姟缁撴灉
    context_parts = [f"褰撳墠浠诲姟: {task['title']}"]
    if state.get("current_proposal"):
        context_parts.append(f"鏂规鎽樿: {state['current_proposal'][:500]}")
    for prev_id, prev_result in results.items():
        if prev_result.get("success"):
            context_parts.append(f"宸插畬鎴? {prev_result.get('output', '')[:200]}")
    context = "\n".join(context_parts)

    # 璋冪敤 Agent 鐨勬墽琛屾?寮忥紙甯?秴鏃朵繚鎶?級
    from core.config import settings as cfg
    try:
        result = await asyncio.wait_for(
            agent.execute(
                task_description=task["description"],
                expected_output=task["expected_output"],
                context=context,
                project_root=project_root,
            ),
            timeout=cfg.EXECUTION_TASK_TIMEOUT,
        )
    except asyncio.TimeoutError:
        logger.error(f"Task {task_id} timed out after {cfg.EXECUTION_TASK_TIMEOUT}s")
        result = {"output": f"浠诲姟瓒呮椂 ({cfg.EXECUTION_TASK_TIMEOUT}s)", "files_modified": [], "commands_run": [], "success": False}
    except Exception as e:
        logger.error(f"Task execution failed: {e}", exc_info=True)
        result = {"output": f"鎵?寮傚父: {str(e)}", "files_modified": [], "commands_run": [], "success": False}

    # 瀛樺偍缁撴灉
    results[task_id] = result
    task["status"] = "completed" if result.get("success", True) else "failed"
    tasks[index] = task

    status = TaskStatus.COMPLETED if result.get("success", True) else TaskStatus.FAILED
    with DBSession(engine) as db:
        task_service.update_task_status(db, task_id, status, output=result.get("output", ""))

    # 涓轰慨鏀圭殑鏂囦欢鍒涘缓 Artifact 璁板綍
    if result.get("files_modified"):
        with DBSession(engine) as db:
            for fpath in result["files_modified"]:
                try:
                    artifact_service.create_artifact(
                        db=db,
                        session_uuid=session_uuid,
                        filename=fpath.split("/")[-1].split("\\")[-1],
                        content=f"Generated by {agent_key}",
                        file_type=fpath.rsplit(".", 1)[-1] if "." in fpath else "txt",
                        generated_by=agent_key,
                        task_id=task_id,
                    )
                except Exception:
                    pass

    # Send file.changed event
    if result.get("files_modified") and project_root:
        from services.file_change_service import build_file_change_events
        change_events = await build_file_change_events(
            session_uuid, project_root, result["files_modified"],
        )
        for evt in change_events:
            await ws_manager.send_to_session(session_uuid, evt)

    # 鍙戦?佸畬鎴?澶辫触浜嬩欢
    event_type = "task.completed" if result.get("success", True) else "task.failed"
    await ws_manager.send_to_session(session_uuid, {
        "type": event_type,
        "session_uuid": session_uuid,
        "timestamp": datetime.utcnow().isoformat(),
        "payload": {
            "task_id": task_id,
            "output": result.get("output", "")[:500],
            "files_modified": result.get("files_modified", []),
            "success": result.get("success", True),
        },
    })

    return {
        **state,
        "execution_task_index": index + 1,
        "execution_results": results,
        "execution_tasks": tasks,
        "execution_current_task_id": task_id,
        "current_agent": agent_key,
    }


async def run_verify(state: AgentState) -> AgentState:
    """Verify execution results: run tests with code_reviewer, check code"""
    from services import task_service
    from core.config import settings as cfg

    session_uuid = state["session_uuid"]
    results = state.get("execution_results", {})
    project_root = state.get("execution_project_root", "")

    # 鍙戦??phase.changed
    old_phase = state.get("current_phase", "executing")
    await ws_manager.send_to_session(session_uuid, {
        "type": "phase.changed",
        "session_uuid": session_uuid,
        "timestamp": datetime.utcnow().isoformat(),
        "payload": {"old_phase": old_phase, "new_phase": "verifying"},
    })


    reviewer = AgentRegistry.get("code_reviewer") or AgentRegistry.get("architect")
    if reviewer and project_root:
        # Build verification context
        completed = [r for r in results.values() if r.get("success")]
        files = []
        for r in completed:
            files.extend(r.get("files_modified", []))
        files_str = ", ".join(files[:20]) if files else "none"

        try:
            verify_result = await reviewer.execute(
                task_description=f"楠岃瘉浠?笅鏂囦欢鐨勪唬鐮佽川閲忥紝杩愯鍙敤鐨勬祴璇曪細{files_str}",
                expected_output="楠岃瘉鎶?憡锛氭槸鍚??氳繃銆佸彂鐜扮殑闂鍒楄〃",
                context=f"Completed {len(completed)} tasks, modified {len(files)} files",
                project_root=project_root,
            )
            passed = verify_result.get("success", True)
        except Exception as e:
            logger.error(f"Verification failed: {e}", exc_info=True)
            verify_result = {"output": f"楠岃瘉寮傚父: {str(e)}", "files_modified": [], "success": False}
            passed = False
    else:
        verify_result = {"output": "No workspace, skip verification", "files_modified": [], "success": True}
        passed = True

    state["verification_result"] = {"passed": passed, "summary": verify_result.get("output", ""), "errors": []}
    state["current_phase"] = "concluded"

    # 楠岃瘉澶辫触涓斿彲閲嶈瘯
    if not passed and state.get("execution_retry_count", 0) < cfg.EXECUTION_MAX_RETRIES:

        failed_ids = set()
        for t in state.get("execution_tasks", []):
            if t.get("status") == "failed":
                t["status"] = "pending"
                failed_ids.add(t["task_id"])
        if failed_ids:
            state["execution_retry_count"] = state.get("execution_retry_count", 0) + 1
            state["current_phase"] = "executing"
            # 娓呴櫎澶辫触缁撴灉
            for tid in failed_ids:
                results.pop(tid, None)
            state["execution_results"] = results

            tasks_list = state.get("execution_tasks", [])
            next_idx = 0
            for i, t in enumerate(tasks_list):
                if t.get("status") == "pending":
                    next_idx = i
                    break
                next_idx = i + 1
            state["execution_task_index"] = next_idx

    # 鏋勫缓 final_output
    if state["current_phase"] == "concluded":
        output_parts = ["## Execution Results\n"]
        for tid, r in results.items():
            status = "OK" if r.get("success") else "FAIL"
            output_parts.append(f"- {status} {r.get('output', '')[:200]}")
        all_files = []
        for r in results.values():
            all_files.extend(r.get("files_modified", []))
        if all_files:
            output_parts.append(f"\n## Modified Files\n" + "\n".join(f"- {f}" for f in all_files))
        if verify_result.get("output"):
            output_parts.append(f"\n## 楠岃瘉\n{verify_result['output'][:500]}")
        state["final_output"] = "\n".join(output_parts)

    await ws_manager.send_to_session(session_uuid, {
        "type": "execution.completed",
        "session_uuid": session_uuid,
        "timestamp": datetime.utcnow().isoformat(),
        "payload": {
            "passed": passed,
            "summary": verify_result.get("output", "")[:500],
            "files_modified": list(set(f for r in results.values() for f in r.get("files_modified", []))),
        },
    })

    return state


