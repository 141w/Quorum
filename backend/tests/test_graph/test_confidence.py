"""
置信度计算边界值测试

补充 test_graph_flow.py::TestConfidenceDelta 未覆盖的边界情况：
- SUPPORT without assessment ? default +5
- CHALLENGE without severity ? default MEDIUM (-15)
- CHALLENGE with unknown severity ? -10
- 置信度钳位 [0, 100]
- 多轮完整场景
"""
import pytest
from unittest.mock import AsyncMock, patch, MagicMock
from graph.state import AgentState
from graph.nodes import _calc_confidence_delta, run_agent_response


class TestConfidenceDeltaEdgeCases:
    """补充 _calc_confidence_delta 的边界值"""

    def test_support_without_assessment_defaults_to_5(self):
        """SUPPORT 无 confidence_assessment 时默认 +5"""
        delta = _calc_confidence_delta({
            "message_type": "SUPPORT",
        })
        assert delta == 5.0

    def test_challenge_default_severity_is_medium(self):
        """CHALLENGE 无 severity 时默认 MEDIUM (-15)"""
        delta = _calc_confidence_delta({
            "message_type": "CHALLENGE",
        })
        assert delta == -15

    def test_challenge_unknown_severity_returns_minus_10(self):
        """CHALLENGE 未知 severity 返回 -10"""
        delta = _calc_confidence_delta({
            "message_type": "CHALLENGE",
            "severity": "UNKNOWN_SEVERITY",
        })
        assert delta == -10

    def test_challenge_medium_severity(self):
        delta = _calc_confidence_delta({
            "message_type": "CHALLENGE",
            "severity": "MEDIUM",
        })
        assert delta == -15

    def test_challenge_low_severity(self):
        delta = _calc_confidence_delta({
            "message_type": "CHALLENGE",
            "severity": "LOW",
        })
        assert delta == -5

    def test_propose_does_not_change_confidence(self):
        """PROPOSE 不改变置信度"""
        delta = _calc_confidence_delta({
            "message_type": "PROPOSE",
            "confidence_assessment": 72,
        })
        assert delta == 0

    def test_unknown_type_returns_zero(self):
        delta = _calc_confidence_delta({"message_type": "HUMAN"})
        assert delta == 0

    def test_empty_message_type_returns_zero(self):
        delta = _calc_confidence_delta({})
        assert delta == 0


class TestConfidenceClamping:
    """置信度钳位在 run_agent_response 中生效"""

    @pytest.mark.asyncio
    async def test_confidence_clamped_to_100(self):
        """置信度到达 100 后不再增长"""
        state = _make_state(confidence_score=95.0, current_agent="architect")

        mock_response = {
            "message_type": "RESPOND",
            "content": "回应",
            "evidence": None,
            "severity": None,
            "requires_response": False,
            "confidence_assessment": 80,
            "reasoning": "ok",
        }

        with _mock_graph_deps(mock_response):
            result = await run_agent_response(state)

        assert result["confidence_score"] == 100.0

    @pytest.mark.asyncio
    async def test_confidence_clamped_to_0(self):
        """置信度到达 0 后不再下降"""
        state = _make_state(confidence_score=10.0, current_agent="security_expert")

        mock_response = {
            "message_type": "CHALLENGE",
            "content": "严重质疑",
            "evidence": "证据",
            "severity": "CRITICAL",
            "requires_response": True,
            "confidence_assessment": 10,
            "reasoning": "严重问题",
        }

        with _mock_graph_deps(mock_response):
            result = await run_agent_response(state)

        assert result["confidence_score"] == 0.0

    @pytest.mark.asyncio
    async def test_confidence_approaches_100(self):
        """SUPPORT 后置信度增长（受 cap 限制）"""
        state = _make_state(confidence_score=80.0, current_agent="architect")

        mock_response = {
            "message_type": "SUPPORT",
            "content": "强烈支持",
            "evidence": None,
            "severity": None,
            "requires_response": False,
            "confidence_assessment": 99,
            "reasoning": "很好",
        }

        with _mock_graph_deps(mock_response):
            result = await run_agent_response(state)

        assert result["confidence_score"] == 90.0  # 80 + capped 10


class TestFullScenarioConfidenceFlow:
    """完整多轮置信度变化场景"""

    def test_flow_propose_challenge_respond_support_conclude(self):
        """提案 ? 质疑 ? 回应 ? 支持 ? 结论"""
        confidence = 50.0

        # 架构师提案 (PROPOSE ? 不变)
        confidence += _calc_confidence_delta({
            "message_type": "PROPOSE", "confidence_assessment": 72,
        })
        assert confidence == 50.0

        # 安全专家 HIGH 质疑
        confidence += _calc_confidence_delta({
            "message_type": "CHALLENGE", "severity": "HIGH",
        })
        assert confidence == 30.0

        # 架构师回应
        confidence += _calc_confidence_delta({
            "message_type": "RESPOND",
        })
        assert confidence == 45.0

        # 安全专家 SUPPORT
        confidence += _calc_confidence_delta({
            "message_type": "SUPPORT", "confidence_assessment": 80,
        })
        assert confidence == 55.0  # 45 + min(10, max(5, 80-50)) = 45 + 10 = 55

        # 总结员 CONCLUDE
        confidence += _calc_confidence_delta({
            "message_type": "CONCLUDE",
        })
        assert confidence == 65.0  # 55 + 10 = 65

    def test_flow_escalating_challenges_crash_confidence(self):
        """连续 CRITICAL 质疑快速降低置信度"""
        confidence = 70.0

        confidence += _calc_confidence_delta({
            "message_type": "CHALLENGE", "severity": "CRITICAL",
        })
        assert confidence == 45.0

        confidence += _calc_confidence_delta({
            "message_type": "CHALLENGE", "severity": "CRITICAL",
        })
        assert confidence == 20.0

    def test_flow_strong_consensus_reaches_auto_approve(self):
        """高置信度提案 + SUPPORT 快速达成共识"""
        confidence = 70.0

        confidence += _calc_confidence_delta({
            "message_type": "SUPPORT", "confidence_assessment": 90,
        })
        assert confidence == 80.0  # 70 + capped 10 = 80


# --- helpers ---

def _make_state(confidence_score=50.0, current_agent="architect"):
    return {
        "session_uuid": "test-clamp-uuid",
        "requirement": "设计登录系统",
        "decision_mode": "weighted_vote",
        "current_phase": "planning",
        "conversation_history": [],
        "current_proposal": "",
        "confidence_score": confidence_score,
        "pending_challenges": [],
        "active_agents": ["architect", "security_expert"],
        "node_sequence": 1,
        "final_output": None,
        "human_intervention": None,
        "should_pause": False,
        "iteration_count": 0,
        "last_agent_response": None,
        "current_agent": current_agent,
        "last_speaker": None,
    }


def _mock_graph_deps(mock_response):
    """Context manager that patches graph.nodes dependencies for run_agent_response"""
    from contextlib import ExitStack
    stack = ExitStack()

    mock_agent = MagicMock()
    mock_agent.respond = AsyncMock(return_value=mock_response)
    mock_agent.role_key = "architect"
    mock_agent.should_activate = MagicMock(return_value=True)

    stack.enter_context(patch("graph.nodes.AgentRegistry.get", return_value=mock_agent))
    stack.enter_context(patch("graph.nodes.ws_manager.send_to_session", new=AsyncMock()))
    stack.enter_context(patch("services.message_service.create_message", new=MagicMock()))
    stack.enter_context(patch("services.decision_service.create_decision_node", new=MagicMock()))
    return stack
