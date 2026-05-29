import pytest
from unittest.mock import AsyncMock, patch, MagicMock
from graph.state import AgentState
from graph.nodes import run_agent_response, architect_propose, _calc_confidence_delta
from graph.builder import build_graph
from graph.runner import run_session_graph


class TestConfidenceDelta:
    def test_support_delta_positive(self):
        delta = _calc_confidence_delta({
            "message_type": "SUPPORT",
            "confidence_assessment": 75,
        })
        assert delta == 10.0  # capped at 10 per spec

    def test_challenge_high_severity(self):
        delta = _calc_confidence_delta({
            "message_type": "CHALLENGE",
            "severity": "HIGH",
        })
        assert delta == -20

    def test_challenge_critical_severity(self):
        delta = _calc_confidence_delta({
            "message_type": "CHALLENGE",
            "severity": "CRITICAL",
        })
        assert delta == -25

    def test_respond_delta(self):
        delta = _calc_confidence_delta({"message_type": "RESPOND"})
        assert delta == 15

    def test_conclude_delta(self):
        delta = _calc_confidence_delta({"message_type": "CONCLUDE"})
        assert delta == 10

    def test_unknown_type_delta(self):
        delta = _calc_confidence_delta({"message_type": "UNKNOWN"})
        assert delta == 0


@pytest.mark.asyncio
async def test_architect_propose_stub():
    """architect_propose 节点正确设置 state"""
    from agents.registry import AgentRegistry
    from agents.architect import ArchitectAgent

    AgentRegistry.register(ArchitectAgent())

    state: AgentState = {
        "session_uuid": "test-uuid",
        "requirement": "设计登录系统",
        "decision_mode": "weighted_vote",
        "current_phase": "planning",
        "conversation_history": [],
        "current_proposal": "",
        "confidence_score": 50.0,
        "pending_challenges": [],
        "active_agents": ["architect"],
        "node_sequence": 1,
        "final_output": None,
        "human_intervention": None,
        "should_pause": False,
        "iteration_count": 0,
        "last_agent_response": None,
        "current_agent": None,
        "last_speaker": None,
    }

    result = architect_propose(state)
    assert result["current_agent"] == "architect"
    assert result["iteration_count"] == 1


@pytest.mark.asyncio
async def test_run_agent_response_with_mock():
    """run_agent_response 使用 mock LLM 和 mock DB"""
    state: AgentState = {
        "session_uuid": "test-uuid-001",
        "requirement": "设计一个用户登录系统",
        "decision_mode": "weighted_vote",
        "current_phase": "planning",
        "conversation_history": [],
        "current_proposal": "",
        "confidence_score": 50.0,
        "pending_challenges": [],
        "active_agents": ["architect", "security_expert"],
        "node_sequence": 1,
        "final_output": None,
        "human_intervention": None,
        "should_pause": False,
        "iteration_count": 0,
        "last_agent_response": None,
        "current_agent": "architect",
        "last_speaker": None,
    }

    mock_response = {
        "message_type": "PROPOSE",
        "content": "使用JWT进行用户认证，有效期24小时",
        "evidence": "JWT是行业标准方案",
        "severity": None,
        "requires_response": False,
        "confidence_assessment": 75,
        "reasoning": "成熟的认证方案",
    }

    with patch("graph.nodes.AgentRegistry.get") as mock_get:
        mock_agent = MagicMock()
        mock_agent.respond = AsyncMock(return_value=mock_response)
        mock_agent.role_key = "architect"
        mock_get.return_value = mock_agent

        with patch("graph.nodes.ws_manager.send_to_session", new=AsyncMock()):
            with patch("services.message_service.create_message", new=MagicMock()):
                with patch("services.decision_service.create_decision_node", new=MagicMock()):
                    result = await run_agent_response(state)

    assert result["last_speaker"] == "architect"
    assert result["iteration_count"] == 1
    assert result["confidence_score"] == 50.0  # PROPOSE doesn't change confidence
    assert len(result["conversation_history"]) == 1
    assert result["conversation_history"][0]["from_agent"] == "architect"
    assert result["conversation_history"][0]["message_type"] == "PROPOSE"


@pytest.mark.asyncio
async def test_graph_build_and_compile():
    """build_graph 能正常编译"""
    graph = build_graph()
    assert graph is not None


@pytest.mark.asyncio
async def test_graph_routes_to_conclude():
    """高置信度时直接走向结"""
    state: AgentState = {
        "session_uuid": "test-uuid-002",
        "requirement": "简单需求",
        "decision_mode": "weighted_vote",
        "current_phase": "planning",
        "conversation_history": [],
        "current_proposal": "",
        "confidence_score": 95.0,
        "pending_challenges": [],
        "active_agents": ["architect", "summarizer"],
        "node_sequence": 1,
        "final_output": None,
        "human_intervention": None,
        "should_pause": False,
        "iteration_count": 0,
        "last_agent_response": None,
        "current_agent": "architect",
        "last_speaker": None,
    }

    mock_architect_resp = {
        "message_type": "PROPOSE",
        "content": "简单方案",
        "evidence": None, "severity": None,
        "requires_response": False,
        "confidence_assessment": 95,
        "reasoning": "足够好",
    }
    mock_summarizer_resp = {
        "message_type": "CONCLUDE",
        "content": "总结：方案已通过",
        "evidence": None, "severity": None,
        "requires_response": False,
        "confidence_assessment": 95,
        "reasoning": "达成一致",
    }

    call_count = 0

    async def mock_respond(**kwargs):
        nonlocal call_count
        call_count += 1
        if call_count == 1:
            return mock_architect_resp
        return mock_summarizer_resp

    with patch("graph.nodes.AgentRegistry.get") as mock_get:
        mock_architect = MagicMock()
        mock_architect.respond = mock_respond
        mock_architect.role_key = "architect"

        mock_summarizer = MagicMock()
        mock_summarizer.respond = mock_respond
        mock_summarizer.role_key = "summarizer"

        def get_agent(key):
            return {"architect": mock_architect, "summarizer": mock_summarizer}.get(key)
        mock_get.side_effect = get_agent

        with patch("graph.nodes.ws_manager.send_to_session", new=AsyncMock()):
            with patch("services.message_service.create_message", new=MagicMock()):
                with patch("services.decision_service.create_decision_node", new=MagicMock()):
                    graph = build_graph()
                    result = await graph.ainvoke(state)

    assert result["current_phase"] == "concluded"
    assert call_count >= 1


@pytest.mark.asyncio
async def test_security_challenge_flow():
    """安全专家质疑 ? 置信度下降 ? 架构师回应"""
    state: AgentState = {
        "session_uuid": "test-uuid-003",
        "requirement": "设计登录系统，使用JWT",
        "decision_mode": "weighted_vote",
        "current_phase": "planning",
        "conversation_history": [],
        "current_proposal": "",
        "confidence_score": 70.0,
        "pending_challenges": [],
        "active_agents": ["architect", "security_expert", "summarizer"],
        "node_sequence": 1,
        "final_output": None,
        "human_intervention": None,
        "should_pause": False,
        "iteration_count": 0,
        "last_agent_response": None,
        "current_agent": "architect",
    }

    responses = {
        "architect_1": {
            "message_type": "PROPOSE",
            "content": "使用JWT认证，有效期7天",
            "evidence": None, "severity": None,
            "requires_response": False,
            "confidence_assessment": 70,
            "reasoning": "方案合理",
        },
        "security_1": {
            "message_type": "CHALLENGE",
            "content": "7天有效期存在安全风险",
            "evidence": "OWASP建议24小时",
            "severity": "HIGH",
            "requires_response": True,
            "confidence_assessment": 35,
            "reasoning": "安全风险较高",
        },
        "architect_2": {
            "message_type": "RESPOND",
            "content": "修改为24小时有效期，添加refresh token机制",
            "evidence": None, "severity": None,
            "requires_response": False,
            "confidence_assessment": 80,
            "reasoning": "采纳安全建议",
        },
        "summarizer_1": {
            "message_type": "CONCLUDE",
            "content": "最终方案：JWT认证，24小时有效期，refresh token轮换",
            "evidence": None, "severity": None,
            "requires_response": False,
            "confidence_assessment": 90,
            "reasoning": "所有问题已解决",
        },
    }

    call_log = []

    async def mock_respond(**kwargs):
        agent_key = kwargs.get("responding_to", {}).get("from_agent", None)
        if not call_log:
            resp = responses["architect_1"]
        elif len(call_log) == 1:
            resp = responses["security_1"]
        elif len(call_log) == 2:
            resp = responses["architect_2"]
        else:
            resp = responses["summarizer_1"]
        call_log.append(1)
        return resp

    with patch("graph.nodes.AgentRegistry.get") as mock_get:
        mock_architect = MagicMock()
        mock_architect.respond = mock_respond
        mock_architect.role_key = "architect"

        mock_security = MagicMock()
        mock_security.respond = mock_respond
        mock_security.role_key = "security_expert"
        mock_security.should_activate.return_value = True

        mock_summarizer = MagicMock()
        mock_summarizer.respond = mock_respond
        mock_summarizer.role_key = "summarizer"

        def get_agent(key):
            return {"architect": mock_architect, "security_expert": mock_security, "summarizer": mock_summarizer}.get(key)
        mock_get.side_effect = get_agent

        with patch("graph.nodes.ws_manager.send_to_session", new=AsyncMock()):
            with patch("services.message_service.create_message", new=MagicMock()):
                with patch("services.decision_service.create_decision_node", new=MagicMock()):
                    graph = build_graph()
                    result = await graph.ainvoke(state)

    assert result["current_phase"] == "concluded"
    assert len(result["conversation_history"]) >= 2


@pytest.mark.asyncio
async def test_run_session_graph_with_mock():
    """run_session_graph 完整流程"""
    with patch("graph.runner.build_graph") as mock_build:
        mock_graph = MagicMock()
        mock_graph.ainvoke = AsyncMock(return_value={
            "session_uuid": "test-uuid-004",
            "current_phase": "concluded",
            "confidence_score": 90.0,
            "final_output": "最终方案：JWT认证",
        })
        mock_build.return_value = mock_graph

        with patch("graph.runner.ws_manager.send_to_session", new=AsyncMock()):
            with patch("graph.runner.session_service") as mock_service:
                mock_service.get_session_by_uuid.return_value = None

                await run_session_graph(
                    session_uuid="test-uuid-004",
                    requirement="设计登录系统",
                    decision_mode="weighted_vote",
                )

                mock_graph.ainvoke.assert_called_once()
