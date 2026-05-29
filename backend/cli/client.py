"""Async HTTP + WebSocket client for the Quorum backend."""

import asyncio
import json
from dataclasses import dataclass, field
from typing import Callable, Optional

import httpx
import websockets


class BackendError(Exception):
    """Raised when the backend returns an error response."""


class SessionNotFoundError(BackendError):
    """Raised when a session UUID is not found."""


@dataclass
class SessionInfo:
    session_uuid: str
    title: str = ""
    status: str = "pending"
    websocket_url: str = ""
    created_at: str = ""


class APIClient:
    """Async context manager wrapping all REST + WebSocket communication."""

    def __init__(self, base_url: str = "http://localhost:8000"):
        self.base_url = base_url.rstrip("/")
        self.ws_base = self.base_url.replace("http://", "ws://").replace("https://", "wss://")
        self._http: Optional[httpx.AsyncClient] = None
        self._ws: Optional[websockets.WebSocketClientProtocol] = None
        self.agent_colors: dict[str, str] = {}

    async def __aenter__(self) -> "APIClient":
        self._http = httpx.AsyncClient(timeout=httpx.Timeout(120.0))
        return self

    async def __aexit__(self, *args) -> None:
        await self.disconnect_ws()
        if self._http:
            await self._http.aclose()

    # ?? helpers ???????????????????????????????????????????????????

    async def _request(self, method: str, path: str, **kwargs) -> dict:
        """Make an HTTP request and return JSON. Raises BackendError on failure."""
        if not self._http:
            raise BackendError("Client not open. Use 'async with APIClient() as client:'.")
        url = f"{self.base_url}{path}"
        try:
            resp = await self._http.request(method, url, **kwargs)
        except httpx.ConnectError:
            raise BackendError(f"Cannot connect to backend at {self.base_url}. Is the server running?")
        except httpx.TimeoutException:
            raise BackendError("Request timed out. Backend may be overloaded.")

        if resp.status_code == 404 and "sessions" in path:
            raise SessionNotFoundError("Session not found.")
        if resp.status_code >= 400:
            detail = ""
            try:
                detail = resp.json().get("detail", "")
            except Exception:
                pass
            raise BackendError(detail or f"HTTP {resp.status_code}: {resp.text[:200]}")

        return resp.json()

    async def health_check(self) -> bool:
        """Check if backend is reachable."""
        try:
            await self._request("GET", "/health")
            return True
        except BackendError:
            return False

    async def fetch_agent_colors(self) -> dict[str, str]:
        """Fetch agent list and build {role_key: color_hex} map."""
        try:
            agents = await self._request("GET", "/api/agents")
            for a in agents:
                if "role_key" in a and "color_hex" in a:
                    self.agent_colors[a["role_key"]] = a["color_hex"]
        except BackendError:
            pass
        return self.agent_colors

    # ?? REST: sessions ?????????????????????????????????????????????

    async def create_session(
        self,
        requirement: str,
        agent_roles: Optional[list[str]] = None,
    ) -> SessionInfo:
        body = {
            "requirement": requirement,
            "scenario": "software_dev",
            "decision_mode": "weighted_vote",
        }
        if agent_roles:
            body["agent_roles"] = agent_roles

        data = await self._request("POST", "/api/sessions", json=body)
        return SessionInfo(
            session_uuid=data["session_uuid"],
            title=data.get("title", ""),
            status=data.get("status", "pending"),
            websocket_url=data.get("websocket_url", ""),
            created_at=data.get("created_at", ""),
        )

    async def list_sessions(self, skip: int = 0, limit: int = 20) -> list[dict]:
        return await self._request("GET", f"/api/sessions?skip={skip}&limit={limit}")

    async def get_session(self, session_uuid: str) -> dict:
        return await self._request("GET", f"/api/sessions/{session_uuid}")

    async def start_session(self, session_uuid: str) -> dict:
        return await self._request("POST", f"/api/sessions/{session_uuid}/start")

    async def pause_session(self, session_uuid: str) -> dict:
        return await self._request("POST", f"/api/sessions/{session_uuid}/pause")

    async def resume_session(self, session_uuid: str) -> dict:
        return await self._request("POST", f"/api/sessions/{session_uuid}/resume")

    async def force_advance(self, session_uuid: str) -> dict:
        return await self._request("POST", f"/api/sessions/{session_uuid}/force-advance")

    async def send_chat(
        self, session_uuid: str, content: str, target_agent: Optional[str] = None
    ) -> dict:
        return await self._request(
            "POST",
            f"/api/sessions/{session_uuid}/chat",
            json={"content": content, "target_agent": target_agent},
        )

    async def get_messages(self, session_uuid: str) -> list[dict]:
        return await self._request("GET", f"/api/sessions/{session_uuid}/messages")

    async def get_output(self, session_uuid: str) -> dict:
        return await self._request("GET", f"/api/sessions/{session_uuid}/output")

    async def get_token_stats(self, session_uuid: Optional[str] = None) -> list[dict] | dict:
        if session_uuid:
            return await self._request("GET", f"/api/sessions/{session_uuid}/token-stats")
        return await self._request("GET", "/api/sessions/-/token-stats")

    # ?? REST: agents ???????????????????????????????????????????????

    async def list_agents(self) -> list[dict]:
        return await self._request("GET", "/api/agents")

    # ?? REST: project ??????????????????????????????????????????????

    async def open_project(self, path: str) -> dict:
        return await self._request("POST", f"/api/project/open?path={path}")

    # ?? WebSocket ??????????????????????????????????????????????????

    async def connect_ws(
        self,
        session_uuid: str,
        on_event: Callable[[dict], None],
    ) -> None:
        """
        Connect to the session WebSocket and loop receiving events.
        Calls on_event(dict) for each parsed JSON event.
        Runs until connection closes or an error occurs.
        """
        url = f"{self.ws_base}/ws/{session_uuid}"
        try:
            self._ws = await websockets.connect(url)
        except Exception as e:
            on_event({
                "type": "error",
                "session_uuid": session_uuid,
                "timestamp": "",
                "payload": {"message": f"WebSocket connection failed: {e}"},
            })
            return

        try:
            async for raw in self._ws:
                try:
                    event = json.loads(raw)
                except json.JSONDecodeError:
                    continue
                on_event(event)
        except websockets.ConnectionClosed:
            pass

    async def disconnect_ws(self) -> None:
        """Close the WebSocket connection gracefully."""
        if self._ws:
            try:
                await self._ws.close()
            except Exception:
                pass
            self._ws = None
