from langgraph.graph import StateGraph, END
from graph.state import AgentState
from graph.nodes import (
    classify_intent, single_response,
    run_agent_response, run_decompose_tasks, run_execute_task, run_verify,
)
from graph.edges import (
    route_by_complexity, route_after_single_response,
    route_after_proposal, check_consensus, should_enter_execution,
)


def route_next(state: AgentState) -> str:
    """组合路由函数，决定下一步：继续讨论 / 进入执行 / 直接结束"""
    consensus = check_consensus(state)
    if consensus in ("conclude", "force_conclude"):
        if should_enter_execution(state):
            return "execute"
        return "conclude"

    proposal = route_after_proposal(state)
    if proposal == "conclude":
        if should_enter_execution(state):
            return "execute"
        return "conclude"

    return "review"


def build_graph():
    workflow = StateGraph(AgentState)

    # 快慢分流节点
    workflow.add_node("classify_intent", classify_intent)
    workflow.add_node("single_response", single_response)

    # 讨论阶段节点
    workflow.add_node("agent_response", run_agent_response)
    workflow.add_node("conclude", lambda state: {**state, "current_phase": "concluded"})

    # 执行阶段节点
    workflow.add_node("decompose_tasks", run_decompose_tasks)
    workflow.add_node("execute_task", run_execute_task)
    workflow.add_node("verify", run_verify)

    # 入口：先分类
    workflow.set_entry_point("classify_intent")

    # 分类后分流
    workflow.add_conditional_edges(
        "classify_intent",
        route_by_complexity,
        {
            "single_response": "single_response",
            "agent_response":  "agent_response",
        },
    )

    # simple 路径：单Agent回答后 ? 执行或结论
    workflow.add_conditional_edges(
        "single_response",
        route_after_single_response,
        {
            "conclude": "conclude",
            "execute": "decompose_tasks",
        },
    )

    # medium/complex 路径：多Agent辩论
    workflow.add_conditional_edges(
        "agent_response",
        route_next,
        {
            "review": "agent_response",
            "conclude": "conclude",
            "execute": "decompose_tasks",
        },
    )

    # 执行阶段流
    workflow.add_edge("decompose_tasks", "execute_task")
    workflow.add_conditional_edges(
        "execute_task",
        _route_after_execution,
        {
            "next_task": "execute_task",
            "verify": "verify",
        },
    )
    workflow.add_conditional_edges(
        "verify",
        _route_after_verify,
        {
            "retry": "execute_task",
            "conclude": "conclude",
        },
    )

    workflow.add_edge("conclude", END)

    return workflow.compile()


def _route_after_execution(state: AgentState) -> str:
    from graph.edges import route_after_execution
    return route_after_execution(state)


def _route_after_verify(state: AgentState) -> str:
    from graph.edges import route_after_verify
    return route_after_verify(state)
