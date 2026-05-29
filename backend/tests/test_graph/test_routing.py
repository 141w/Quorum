"""
Graph 路由逻辑测试

覆盖：
- _determine_next_agent：Agent 轮流发言决策
- _map_node_type：消息类型到决策节点类型映射
- edges 路由函数：route_after_proposal / check_consensus / route_after_response
"""
import pytest
from graph.nodes import _determine_next_agent, _map_node_type
from graph.edges import route_after_proposal, check_consensus, route_after_response
from models.decision_node import NodeType
from agents.registry import AgentRegistry
from agents.architect import ArchitectAgent
from agents.security_expert import SecurityExpertAgent
from agents.summarizer import SummarizerAgent


@pytest.fixture(autouse=True)
def _register_agents():
    """确保测试环境中 AgentRegistry 有基础 agent"""
    if not AgentRegistry.get("architect"):
        AgentRegistry.register(ArchitectAgent())
    if not AgentRegistry.get("security_expert"):
        AgentRegistry.register(SecurityExpertAgent())
    if not AgentRegistry.get("summarizer"):
        AgentRegistry.register(SummarizerAgent())


def _make_state(**overrides):
    state = {
        "session_uuid": "test-routing-uuid",
        "requirement": "设计用户登录系统",
        "decision_mode": "weighted_vote",
        "current_phase": "planning",
        "conversation_history": [],
        "current_proposal": "",
        "confidence_score": 50.0,
        "pending_challenges": [],
        "active_agents": ["architect", "security_expert", "summarizer"],
        "node_sequence": 1,
        "final_output": None,
        "human_intervention": None,
        "should_pause": False,
        "iteration_count": 0,
        "last_agent_response": None,
        "current_agent": "architect",
        "last_speaker": None,
    }
    state.update(overrides)
    return state


# ============================================================
# _determine_next_agent
# ============================================================

class TestDetermineNextAgent:
    """_determine_next_agent 路由逻辑"""

    def test_summarizer_speaks_then_no_next_agent(self):
        """总结员发言后 current_agent 不变（graph 走 conclude）"""
        state = _make_state(current_agent="summarizer", last_speaker="summarizer")
        prev = state["current_agent"]
        _determine_next_agent(state, "summarizer")
        assert state["current_agent"] == prev  # 没有被设置（函数直接 return）

    def test_high_confidence_routes_to_summarizer(self):
        """置信度 > 85 时路由到总结员"""
        state = _make_state(confidence_score=88.0, current_agent="architect")
        _determine_next_agent(state, "architect")
        assert state["current_agent"] == "summarizer"

    def test_max_iterations_forces_summarizer(self):
        """超过最大轮次强制总结"""
        state = _make_state(iteration_count=20, confidence_score=50.0,
                            pending_challenges=[{"id": 1}])
        _determine_next_agent(state, "architect")
        assert state["current_agent"] == "summarizer"

    def test_architect_with_pending_challenges_stays_architect(self):
        """有未回应质疑时架构师继续回应（新逻辑：被质疑方优先回应）"""
        state = _make_state(
            current_agent="security_expert",
            requirement="需要用户登录功能",
            pending_challenges=["node_002"],
            conversation_history=[
                {"from_agent": "architect", "message_type": "PROPOSE", "content": "方案"},
                {"from_agent": "security_expert", "message_type": "CHALLENGE", "content": "质疑"},
            ],
        )
        _determine_next_agent(state, "security_expert")
        assert state["current_agent"] == "architect"

    def test_architect_no_challenge_security_not_spoken_triggers_security(self):
        """安全专家未发言且关键词匹配 ? 路由到安全专家"""
        state = _make_state(
            current_agent="architect",
            requirement="需要用户登录功能",
            conversation_history=[
                {"from_agent": "architect", "message_type": "PROPOSE", "content": "方案"},
            ],
        )
        _determine_next_agent(state, "architect")
        assert state["current_agent"] == "security_expert"

    def test_architect_no_challenge_security_already_spoken_routes_to_summarizer(self):
        """安全专家已发言且无质疑 ? 总结员"""
        state = _make_state(
            current_agent="architect",
            conversation_history=[
                {"from_agent": "architect", "message_type": "PROPOSE", "content": "方案"},
                {"from_agent": "security_expert", "message_type": "SUPPORT", "content": "支持"},
            ],
        )
        prev = state["current_agent"]
        _determine_next_agent(state, "architect")
        assert state["current_agent"] == "summarizer"

    def test_architect_only_agent_active_routes_to_summarizer(self):
        """只有架构师激活 ? 一轮后直达总结员"""
        state = _make_state(
            current_agent="architect",
            requirement="讨论一下技术方案",
            conversation_history=[
                {"from_agent": "architect", "message_type": "PROPOSE", "content": "方案"},
            ],
        )
        _determine_next_agent(state, "architect")
        assert state["current_agent"] == "summarizer"

    def test_security_with_pending_challenge_routes_to_architect(self):
        """安全专家发言后有未回应质疑 ? 架构师回应"""
        state = _make_state(
            current_agent="security_expert",
            last_speaker="security_expert",
            pending_challenges=["node_002"],
        )
        _determine_next_agent(state, "security_expert")
        assert state["current_agent"] == "architect"

    def test_security_no_challenge_routes_to_summarizer(self):
        """安全专家发言后无质疑 ? 所有 agent 已发言，路由到总结员"""
        state = _make_state(
            current_agent="security_expert",
            last_speaker="security_expert",
            requirement="需要用户登录功能",
            pending_challenges=[],
            conversation_history=[
                {"from_agent": "architect", "message_type": "PROPOSE", "content": "方案"},
                {"from_agent": "security_expert", "message_type": "SUPPORT", "content": "支持"},
            ],
        )
        _determine_next_agent(state, "security_expert")
        assert state["current_agent"] == "summarizer"

    def test_unknown_last_agent_defaults_to_architect(self):
        """未知 last_agent ? 默认架构师"""
        state = _make_state(current_agent="unknown_role")
        _determine_next_agent(state, "unknown_role")
        assert state["current_agent"] == "architect"


# ============================================================
# _map_node_type
# ============================================================

class TestMapNodeType:
    """_map_node_type 消息类型到节点类型映射"""

    def test_propose_maps_to_proposal(self):
        assert _map_node_type("PROPOSE") == NodeType.PROPOSAL

    def test_challenge_maps_to_challenge(self):
        assert _map_node_type("CHALLENGE") == NodeType.CHALLENGE

    def test_support_maps_to_revision(self):
        assert _map_node_type("SUPPORT") == NodeType.REVISION

    def test_respond_maps_to_revision(self):
        assert _map_node_type("RESPOND") == NodeType.REVISION

    def test_question_maps_to_challenge(self):
        assert _map_node_type("QUESTION") == NodeType.CHALLENGE

    def test_conclude_maps_to_output(self):
        assert _map_node_type("CONCLUDE") == NodeType.OUTPUT

    def test_unknown_type_defaults_to_proposal(self):
        assert _map_node_type("NONEXISTENT") == NodeType.PROPOSAL

    def test_human_type_defaults_to_proposal(self):
        assert _map_node_type("HUMAN") == NodeType.PROPOSAL


# ============================================================
# edges 路由函数（目前仅 route_after_response 接入 graph）
# ============================================================

class TestEdgeRouteAfterProposal:
    """route_after_proposal: 按置信度路由"""

    def test_high_confidence_returns_conclude(self):
        state = _make_state(confidence_score=90.0)
        assert route_after_proposal(state) == "conclude"

    def test_low_confidence_returns_review(self):
        state = _make_state(confidence_score=30.0)
        assert route_after_proposal(state) == "review"

    def test_threshold_confidence_returns_normal_review(self):
        state = _make_state(confidence_score=85.0)
        assert route_after_proposal(state) == "normal_review"


class TestEdgeCheckConsensus:
    """check_consensus: 检查是否达成共识"""

    def test_no_pending_challenges_returns_conclude(self):
        state = _make_state(pending_challenges=[], iteration_count=3)
        assert check_consensus(state) == "conclude"

    def test_max_iterations_exceeded_returns_force_conclude(self):
        state = _make_state(pending_challenges=[{"id": 1}], iteration_count=20)
        assert check_consensus(state) == "force_conclude"

    def test_with_pending_and_not_max_returns_continue(self):
        state = _make_state(pending_challenges=[{"id": 1}], iteration_count=5)
        assert check_consensus(state) == "continue"


class TestEdgeRouteAfterResponse:
    """route_after_response: graph 实际使用的路由"""

    def test_summarizer_last_speaker_returns_conclude(self):
        state = _make_state(last_speaker="summarizer", current_agent=None)
        assert route_after_response(state) == "conclude"

    def test_no_current_agent_returns_conclude(self):
        state = _make_state(current_agent=None, last_speaker="architect")
        assert route_after_response(state) == "conclude"

    def test_normal_agent_returns_review(self):
        state = _make_state(current_agent="architect", last_speaker="architect")
        assert route_after_response(state) == "review"
