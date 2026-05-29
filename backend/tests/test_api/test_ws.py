"""
WebSocket 连接与事件测试
"""
import pytest
from fastapi.testclient import TestClient
from core.websocket_manager import ws_manager


class TestWebSocketConnection:
    """WS 连接/断开基础测试"""

    def test_ws_connect_valid_session(self, client: TestClient):
        """合法 session_uuid 可建立 WS 连接"""
        create_resp = client.post("/api/sessions", json={"requirement": "WS测试"})
        uuid = create_resp.json()["session_uuid"]

        with client.websocket_connect(f"/ws/{uuid}") as ws:
            assert ws  # 连接成功

    def test_ws_connect_invalid_session_connects(self, client: TestClient):
        """无效 session_uuid 也能连接（WS 端点不校验 session 是否存在）"""
        with client.websocket_connect("/ws/nonexistent-uuid") as ws:
            assert ws  # 连接成功，不做校验

    def test_ws_multiple_clients_same_session(self, client: TestClient):
        """同一 session 支持多个 WS 客户端"""
        create_resp = client.post("/api/sessions", json={"requirement": "多客户端"})
        uuid = create_resp.json()["session_uuid"]

        with client.websocket_connect(f"/ws/{uuid}") as ws1:
            with client.websocket_connect(f"/ws/{uuid}") as ws2:
                assert ws1 is not None
                assert ws2 is not None


class TestWebSocketManager:
    """WebSocketManager 直接测试"""

    def test_send_to_session_no_connections(self):
        """无连接时 send_to_session 不报错"""
        # 不应该抛异常
        import asyncio
        async def _send():
            await ws_manager.send_to_session("no-such-session", {"type": "test"})

        asyncio.run(_send())

    def test_send_to_session_with_connection(self, client: TestClient):
        """有连接时 send_to_session 发送消息"""
        create_resp = client.post("/api/sessions", json={"requirement": "WS发送测试"})
        uuid = create_resp.json()["session_uuid"]

        with client.websocket_connect(f"/ws/{uuid}") as ws:
            import asyncio
            async def _send():
                await ws_manager.send_to_session(uuid, {
                    "type": "test.event",
                    "session_uuid": uuid,
                    "timestamp": "2025-01-01T00:00:00Z",
                    "payload": {"msg": "hello"},
                })

            asyncio.run(_send())
            data = ws.receive_json()
            assert data["type"] == "test.event"
            assert data["payload"]["msg"] == "hello"


class TestWebSocketEventSchema:
    """WS 事件格式合规性"""

    def test_event_has_required_fields(self, client: TestClient):
        """事件包含 type / session_uuid / timestamp / payload"""
        create_resp = client.post("/api/sessions", json={"requirement": "Schema测试"})
        uuid = create_resp.json()["session_uuid"]

        with client.websocket_connect(f"/ws/{uuid}") as ws:
            import asyncio
            async def _send():
                await ws_manager.send_to_session(uuid, {
                    "type": "agent.message.done",
                    "session_uuid": uuid,
                    "timestamp": "2025-01-01T00:00:00Z",
                    "payload": {"from_agent": "architect", "content": "test"},
                })

            asyncio.run(_send())
            event = ws.receive_json()

            assert "type" in event
            assert "session_uuid" in event
            assert "timestamp" in event
            assert "payload" in event
            assert event["type"] == "agent.message.done"
            assert event["session_uuid"] == uuid

    def test_agent_message_done_payload_structure(self, client: TestClient):
        """agent.message.done 事件 payload 包含必要字段"""
        create_resp = client.post("/api/sessions", json={"requirement": "Payload测试"})
        uuid = create_resp.json()["session_uuid"]

        with client.websocket_connect(f"/ws/{uuid}") as ws:
            import asyncio
            async def _send():
                await ws_manager.send_to_session(uuid, {
                    "type": "agent.message.done",
                    "session_uuid": uuid,
                    "timestamp": "2025-01-01T00:00:00Z",
                    "payload": {
                        "from_agent": "security_expert",
                        "message_type": "CHALLENGE",
                        "content": "安全风险",
                        "node_id": "node_002",
                        "confidence_score": 65.0,
                    },
                })

            asyncio.run(_send())
            event = ws.receive_json()

            payload = event["payload"]
            assert payload["from_agent"] == "security_expert"
            assert payload["message_type"] == "CHALLENGE"
            assert payload["content"] == "安全风险"
            assert payload["node_id"] == "node_002"
