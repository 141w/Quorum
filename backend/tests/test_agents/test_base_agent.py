import pytest
import json
from unittest.mock import AsyncMock, patch
from agents.base_agent import BaseAgent
from agents.architect import ArchitectAgent
from agents.security_expert import SecurityExpertAgent
from agents.summarizer import SummarizerAgent


class TestAgentParsing:
    def test_parse_valid_json(self):
        agent = ArchitectAgent()
        raw = json.dumps({
            "message_type": "PROPOSE",
            "content": "测试方案",
            "evidence": "测试证据",
            "severity": None,
            "requires_response": False,
            "confidence_assessment": 80,
            "reasoning": "这是一个好方案",
        })
        result = agent._parse_response(raw)
        assert result["message_type"] == "PROPOSE"
        assert result["content"] == "测试方案"
        assert result["confidence_assessment"] == 80

    def test_parse_json_with_code_fence(self):
        agent = ArchitectAgent()
        raw = f"""```json
{json.dumps({"message_type": "SUPPORT", "content": "支持方案"})}
```"""
        result = agent._parse_response(raw)
        assert result["message_type"] == "SUPPORT"
        assert result["content"] == "支持方案"

    def test_parse_invalid_json_fallback(self):
        agent = ArchitectAgent()
        raw = "这不是合法 JSON"
        result = agent._parse_response(raw)
        assert result["message_type"] == "PROPOSE"
        assert result["content"] == "这不是合法 JSON"


class TestAgentActivation:
    def test_architect_always_active(self):
        agent = ArchitectAgent()
        assert agent.should_activate("任何内容") is True

    def test_security_expert_triggered_by_keywords(self):
        agent = SecurityExpertAgent()
        assert agent.should_activate("用户登录系统") is True
        assert agent.should_activate("密码重置功能") is True
        assert agent.should_activate("token刷新机制") is True

    def test_security_expert_not_triggered(self):
        agent = SecurityExpertAgent()
        assert agent.should_activate("页面布局设计") is False

    def test_summarizer_triggered_by_keywords(self):
        agent = SummarizerAgent()
        assert agent.should_activate("请总结以上讨论") is True
        assert agent.should_activate("讨论完成") is True


class TestAgentIdentity:
    def test_architect_identity(self):
        agent = ArchitectAgent()
        assert agent.role_key == "architect"
        assert agent.name == "架构师"
        assert agent.authority_score == 9.0
        assert "系统设计" in agent.expertise

    def test_security_expert_identity(self):
        agent = SecurityExpertAgent()
        assert agent.role_key == "security_expert"
        assert agent.name == "安全专家"
        assert agent.authority_score == 8.0

    def test_summarizer_identity(self):
        agent = SummarizerAgent()
        assert agent.role_key == "summarizer"
        assert agent.name == "总结员"
        assert agent.authority_score == 6.0


class TestAgentSystemPrompt:
    def test_system_prompt_contains_identity(self):
        agent = ArchitectAgent()
        prompt = agent._build_system_prompt()
        assert "架构师" in prompt
        assert "系统设计" in prompt

    def test_system_prompt_contains_json_format(self):
        agent = SecurityExpertAgent()
        prompt = agent._build_system_prompt()
        assert "message_type" in prompt
        assert "PROPOSE|CHALLENGE|SUPPORT" in prompt


class TestAgentRespond:
    @pytest.mark.asyncio
    async def test_respond_with_mock_llm(self):
        agent = ArchitectAgent()
        mock_response = json.dumps({
            "message_type": "PROPOSE",
            "content": "使用JWT进行用户认证",
            "evidence": "JWT是无状态认证的行业标准",
            "severity": None,
            "requires_response": False,
            "confidence_assessment": 75,
            "reasoning": "成熟的技术方案",
        })

        mock_llm_instance = AsyncMock()
        mock_llm_instance.ainvoke = AsyncMock(return_value=type("obj", (), {"content": mock_response})())
        agent._llm_instance = mock_llm_instance

        result = await agent.respond(
            session_context="设计登录系统",
            current_proposal="",
            conversation_history=[],
        )

        assert result["message_type"] == "PROPOSE"
        assert "JWT" in result["content"]
        assert result["confidence_assessment"] == 75

    @pytest.mark.asyncio
    async def test_respond_with_history(self):
        agent = SecurityExpertAgent()
        mock_response = json.dumps({
            "message_type": "CHALLENGE",
            "content": "JWT有效期7天存在安全风险",
            "evidence": "OWASP建议不超过24小时",
            "severity": "HIGH",
            "requires_response": True,
            "confidence_assessment": 30,
            "reasoning": "安全风险较高",
        })

        mock_llm_instance = AsyncMock()
        mock_llm_instance.ainvoke = AsyncMock(return_value=type("obj", (), {"content": mock_response})())
        agent._llm_instance = mock_llm_instance

        result = await agent.respond(
            session_context="设计登录系统",
            current_proposal="使用JWT认证，有效期7天",
            conversation_history=[
                {"from_agent": "architect", "message_type": "PROPOSE", "content": "使用JWT认证，有效期7天"}
            ],
        )

        assert result["message_type"] == "CHALLENGE"
        assert result["severity"] == "HIGH"
        assert result["requires_response"] is True


class TestAgentParseEdgeCases:
    """_parse_response 边界情况"""

    def test_parse_empty_string(self):
        agent = ArchitectAgent()
        result = agent._parse_response("")
        assert result["message_type"] == "PROPOSE"
        assert result["content"] == ""
        assert result["confidence_assessment"] == 50

    def test_parse_partial_json(self):
        agent = ArchitectAgent()
        raw = '{"message_type": "PROPOSE"'
        result = agent._parse_response(raw)
        assert result["message_type"] == "PROPOSE"
        assert result["content"] == raw  # 原始文本作为 content

    def test_parse_code_fence_only(self):
        agent = ArchitectAgent()
        raw = "```\n```"
        result = agent._parse_response(raw)
        assert result["message_type"] == "PROPOSE"  # fallback
        assert result["confidence_assessment"] == 50

    def test_parse_json_with_extra_whitespace(self):
        agent = ArchitectAgent()
        raw = '\n\n  {"message_type": "CHALLENGE", "content": "test"}\n\n'
        result = agent._parse_response(raw)
        assert result["message_type"] == "CHALLENGE"
        assert result["content"] == "test"

    def test_parse_none_as_string(self):
        """json.loads("null") 返回 None — 当前代码不处理此情况"""
        agent = ArchitectAgent()
        result = agent._parse_response("null")
        assert result is None


class TestAgentRespondErrors:
    """Agent respond 异常处理 — 现在有 try/except 兜底"""

    @pytest.mark.asyncio
    async def test_respond_llm_timeout_returns_fallback(self):
        """LLM 超时返回 fallback 消息，不抛异常"""
        import asyncio
        agent = ArchitectAgent()

        mock_llm_instance = AsyncMock()
        mock_llm_instance.ainvoke.side_effect = asyncio.TimeoutError("LLM timeout")
        agent._llm_instance = mock_llm_instance

        result = await agent.respond(
            session_context="测试",
            current_proposal="",
            conversation_history=[],
        )
        assert result["message_type"] == "QUESTION"
        assert "无响应" in result["content"]

    @pytest.mark.asyncio
    async def test_respond_llm_runtime_error_returns_fallback(self):
        """LLM RuntimeError 返回 fallback"""
        agent = ArchitectAgent()

        mock_llm_instance = AsyncMock()
        mock_llm_instance.ainvoke.side_effect = RuntimeError("API connection failed")
        agent._llm_instance = mock_llm_instance

        result = await agent.respond(
            session_context="测试",
            current_proposal="",
            conversation_history=[],
        )
        assert result["message_type"] == "QUESTION"
        assert "无响应" in result["content"]
