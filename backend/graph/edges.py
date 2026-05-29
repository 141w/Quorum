from agents.registry import AgentRegistry
from graph.state import AgentState
from core.config import settings
from typing import Literal


def route_after_proposal(state: AgentState) -> Literal["conclude", "review", "normal_review"]:
    """架构师提出方案后，根据置信度路由"""
    if state["confidence_score"] > settings.CONFIDENCE_AUTO_APPROVE:
        return "conclude"
    elif state["confidence_score"] < settings.CONFIDENCE_ESCALATE:
        return "review"
    else:
        return "normal_review"


def check_consensus(state: AgentState) -> Literal["conclude", "force_conclude", "continue"]:
    """检查是否达成共识"""
    decision_mode = state.get("decision_mode", "threshold")

    # 执行阶段已完成，直接结束
    if state.get("current_phase") in ("verifying", "concluded") and state.get("execution_tasks"):
        return "conclude"

    # 投票阶段中，始终继续（让投票逻辑自行处理）
    if state.get("voting_phase"):
        return "continue"

    # 辩论阶段中，始终继续
    if state.get("debate_active"):
        return "continue"

    # 置信度达标或已选 summarizer ? 视为共识达成
    if state.get("current_agent") == "summarizer":
        return "conclude"

    if state["confidence_score"] > settings.CONFIDENCE_AUTO_APPROVE:
        return "conclude"

    if state["iteration_count"] > settings.MAX_ITERATIONS:
        # threshold 模式直接强制结束，其他模式触发投票
        if decision_mode == "threshold":
            return "force_conclude"
        return "continue"

    if not state["pending_challenges"] and state["iteration_count"] >= 4:
        # threshold 模式至少 4 轮后再考虑共识，其他模式需走投票
        if decision_mode == "threshold":
            return "conclude"
        return "continue"

    return "continue"


def route_after_response(state: AgentState) -> str:
    """Agent 回应后，决定路由到哪个节点"""
    last_speaker = state.get("last_speaker")

    if last_speaker == "summarizer" or not state.get("current_agent"):
        return "conclude"

    return "review"


def route_after_execution(state: AgentState) -> Literal["next_task", "verify"]:
    """执行完一个任务后，决定执行下一个还是进入验证"""
    tasks = state.get("execution_tasks", [])
    index = state.get("execution_task_index", 0)

    if index < len(tasks):
        return "next_task"
    return "verify"


def route_after_verify(state: AgentState) -> Literal["retry", "conclude"]:
    """验证后，决定是否重试失败任务还是结束"""
    phase = state.get("current_phase", "")
    if phase == "executing":
        # 验证失败触发了重试
        return "retry"
    return "conclude"


def route_by_complexity(state: AgentState) -> str:
    """根据复杂度分流：simple?单Agent直接回答，medium/complex?辩论流程"""
    c = state.get("complexity", "complex")
    return {
        "simple":  "single_response",
        "medium":  "agent_response",
        "complex": "agent_response",
    }.get(c, "agent_response")


def route_after_single_response(state: AgentState) -> str:
    """single_response 完成后：有执行需求?执行，否则?结论"""
    if state.get("current_phase") == "concluded":
        return "conclude"
    if should_enter_execution(state):
        return "execute"
    return "conclude"


def should_enter_execution(state: AgentState) -> bool:
    """判断是否应该进入执行阶段而非直接结束

    条件：
    - 有工作区（execution_project_root 或 file_tools.get_workspace）
    - 非 threshold 模式 或 ENABLE_EXECUTION_PHASE=true
    - 尚未进入过执行阶段
    - 有讨论内容（current_proposal 非空）
    """
    from core.config import settings as cfg

    # 已经执行过或正在执行
    if state.get("execution_tasks"):
        return False

    decision_mode = state.get("decision_mode", "threshold")
    if decision_mode == "threshold" and not getattr(cfg, 'ENABLE_EXECUTION_PHASE', False):
        return False

    # 需要工作区
    project_root = state.get("execution_project_root")
    if not project_root:
        from tools.file_tools import get_workspace
        ws = get_workspace()
        project_root = str(ws) if ws else None
    if not project_root:
        return False

    # 需要有讨论内容（避免空方案进入执行）
    proposal = state.get("current_proposal", "")
    if not proposal.strip():
        # 尝试从对话历史中获取
        for msg in reversed(state.get("conversation_history", [])):
            if msg.get("message_type") in ("PROPOSE", "CONCLUDE") and msg.get("content", "").strip():
                proposal = msg["content"]
                break
    if not proposal.strip():
        return False

    return True
