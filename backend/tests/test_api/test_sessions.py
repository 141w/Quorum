import pytest
from fastapi.testclient import TestClient
from models.session import SessionStatus


class TestSessionAPI:
    def test_health_check(self, client: TestClient):
        resp = client.get("/health")
        assert resp.status_code == 200
        assert resp.json()["status"] == "ok"

    def test_create_session(self, client: TestClient):
        resp = client.post("/api/sessions", json={
            "requirement": "设计一个用户登录系统，支持OAuth2",
            "scenario": "software_dev",
            "decision_mode": "weighted_vote",
        })
        assert resp.status_code == 201
        data = resp.json()
        assert data["session_uuid"] is not None
        assert data["status"] == "pending"
        assert "ws://" in data["websocket_url"]
        assert len(data["title"]) > 0

    def test_list_sessions(self, client: TestClient):
        client.post("/api/sessions", json={"requirement": "需求1"})
        client.post("/api/sessions", json={"requirement": "需求2"})

        resp = client.get("/api/sessions")
        assert resp.status_code == 200
        data = resp.json()
        assert len(data) >= 2

    def test_get_session_by_uuid(self, client: TestClient):
        create_resp = client.post("/api/sessions", json={"requirement": "查询测试"})
        uuid = create_resp.json()["session_uuid"]

        resp = client.get(f"/api/sessions/{uuid}")
        assert resp.status_code == 200
        assert resp.json()["session_uuid"] == uuid
        assert resp.json()["requirement"] == "查询测试"

    def test_get_session_not_found(self, client: TestClient):
        resp = client.get("/api/sessions/nonexistent-uuid")
        assert resp.status_code == 404

    def test_delete_session(self, client: TestClient):
        create_resp = client.post("/api/sessions", json={"requirement": "删除测试"})
        uuid = create_resp.json()["session_uuid"]

        resp = client.delete(f"/api/sessions/{uuid}")
        assert resp.status_code == 204

        resp = client.get(f"/api/sessions/{uuid}")
        assert resp.status_code == 404

    def test_start_session(self, client: TestClient):
        create_resp = client.post("/api/sessions", json={"requirement": "启动测试"})
        uuid = create_resp.json()["session_uuid"]

        resp = client.post(f"/api/sessions/{uuid}/start")
        assert resp.status_code == 200
        assert resp.json()["status"] == "running"

    def test_pause_and_resume_session(self, client: TestClient):
        create_resp = client.post("/api/sessions", json={"requirement": "暂停继续测试"})
        uuid = create_resp.json()["session_uuid"]

        client.post(f"/api/sessions/{uuid}/start")

        pause_resp = client.post(f"/api/sessions/{uuid}/pause")
        assert pause_resp.status_code == 200
        assert pause_resp.json()["status"] == "paused"

        resume_resp = client.post(f"/api/sessions/{uuid}/resume")
        assert resume_resp.status_code == 200
        assert resume_resp.json()["status"] == "running"

    def test_get_messages_empty(self, client: TestClient):
        create_resp = client.post("/api/sessions", json={"requirement": "消息测试"})
        uuid = create_resp.json()["session_uuid"]

        resp = client.get(f"/api/sessions/{uuid}/messages")
        assert resp.status_code == 200
        assert resp.json() == []

    def test_get_decisions_empty(self, client: TestClient):
        create_resp = client.post("/api/sessions", json={"requirement": "决策树测试"})
        uuid = create_resp.json()["session_uuid"]

        resp = client.get(f"/api/sessions/{uuid}/decisions")
        assert resp.status_code == 200
        assert resp.json() == []


class TestAgentAPI:
    def test_list_agents(self, client: TestClient):
        resp = client.get("/api/agents")
        assert resp.status_code == 200
        agents = resp.json()
        assert len(agents) >= 3
        role_keys = [a["role_key"] for a in agents]
        assert "architect" in role_keys
        assert "security_expert" in role_keys
        assert "summarizer" in role_keys

    def test_get_agent_by_role(self, client: TestClient):
        resp = client.get("/api/agents/architect")
        assert resp.status_code == 200
        assert resp.json()["name"] == "架构师"
        assert resp.json()["authority_score"] == 9.0

    def test_get_agent_not_found(self, client: TestClient):
        resp = client.get("/api/agents/nonexistent")
        assert resp.status_code == 404

    def test_create_custom_agent(self, client: TestClient):
        resp = client.post("/api/agents", json={
            "name": "测试Agent",
            "role_key": "test_agent",
            "description": "用于测试",
            "personality": "测试性格",
            "expertise": ["测试"],
            "authority_score": 5.0,
            "color_hex": "#888888",
            "icon": "?",
        })
        assert resp.status_code == 201
        assert resp.json()["role_key"] == "test_agent"
        assert resp.json()["is_builtin"] is False

    def test_create_duplicate_agent(self, client: TestClient):
        client.post("/api/agents", json={
            "name": "测试", "role_key": "dup_test",
            "description": "test", "personality": "test",
            "expertise": ["test"],
        })
        resp = client.post("/api/agents", json={
            "name": "测试2", "role_key": "dup_test",
            "description": "test", "personality": "test",
            "expertise": ["test"],
        })
        assert resp.status_code == 409


class TestSessionValidation:
    """Session 创建参数校验"""

    def test_create_session_empty_requirement(self, client: TestClient):
        """空 requirement 当前被接受（无 min_length 校验）"""
        resp = client.post("/api/sessions", json={
            "requirement": "",
            "agent_roles": ["architect"],
        })
        assert resp.status_code == 201

    def test_create_session_invalid_agent_role(self, client: TestClient):
        """不存在的 agent_role 当前被接受（无 role 校验）"""
        resp = client.post("/api/sessions", json={
            "requirement": "测试需求",
            "agent_roles": ["non_existent_agent"],
        })
        assert resp.status_code == 201

    def test_create_session_empty_agent_roles(self, client: TestClient):
        """空 agent_roles 当前被接受"""
        resp = client.post("/api/sessions", json={
            "requirement": "测试需求",
            "agent_roles": [],
        })
        assert resp.status_code == 201


class TestSessionLifecycle:
    """Session 生命周期状态冲突"""

    def test_start_running_session_returns_400(self, client: TestClient):
        """启动已运行中的会话返回 400（非 409）"""
        create_resp = client.post("/api/sessions", json={"requirement": "启动测试"})
        uuid = create_resp.json()["session_uuid"]
        client.post(f"/api/sessions/{uuid}/start")

        resp = client.post(f"/api/sessions/{uuid}/start")
        assert resp.status_code == 400

    def test_pause_pending_session_returns_200(self, client: TestClient):
        """暂停非运行中的会话当前返回 200（pause 未校验状态）"""
        create_resp = client.post("/api/sessions", json={"requirement": "暂停测试"})
        uuid = create_resp.json()["session_uuid"]

        resp = client.post(f"/api/sessions/{uuid}/pause")
        assert resp.status_code == 200
        assert resp.json()["status"] == "paused"

    def test_delete_session_orphans_messages(self, client: TestClient):
        """删除 session 后 messages 返回 404（session 已不存在）"""
        create_resp = client.post("/api/sessions", json={"requirement": "级联测试"})
        uuid = create_resp.json()["session_uuid"]

        resp = client.delete(f"/api/sessions/{uuid}")
        assert resp.status_code == 204

        msgs = client.get(f"/api/sessions/{uuid}/messages")
        assert msgs.status_code == 404


class TestHumanIntervention:
    """人类介入端点测试（当前为 stub）"""

    def test_intervene_with_running_session(self, client: TestClient):
        """介入端点当前只验证 session 存在且 running"""
        create_resp = client.post("/api/sessions", json={"requirement": "介入测试"})
        uuid = create_resp.json()["session_uuid"]
        client.post(f"/api/sessions/{uuid}/start")

        resp = client.post(f"/api/sessions/{uuid}/intervene", json={
            "content": "需要考虑多设备登录场景",
            "target_agent": "security_expert",
        })
        assert resp.status_code == 200

    def test_intervene_non_running_session_accepted(self, client: TestClient):
        """介入端点现在接受任意状态（存储消息即可）"""
        create_resp = client.post("/api/sessions", json={"requirement": "介入测试2"})
        uuid = create_resp.json()["session_uuid"]

        resp = client.post(f"/api/sessions/{uuid}/intervene", json={
            "content": "意见",
        })
        assert resp.status_code == 200

    def test_intervene_empty_content_accepted(self, client: TestClient):
        """空 content 当前通过 Pydantic 校验（无 min_length）"""
        create_resp = client.post("/api/sessions", json={"requirement": "空内容测试"})
        uuid = create_resp.json()["session_uuid"]
        client.post(f"/api/sessions/{uuid}/start")

        resp = client.post(f"/api/sessions/{uuid}/intervene", json={"content": ""})
        assert resp.status_code == 200
