from fastapi import WebSocket
from typing import Dict, Set
import json
import asyncio


class WebSocketManager:
    def __init__(self):
        self.active_connections: Dict[str, Set[WebSocket]] = {}

    async def connect(self, websocket: WebSocket, session_uuid: str):
        await websocket.accept()
        if session_uuid not in self.active_connections:
            self.active_connections[session_uuid] = set()
        self.active_connections[session_uuid].add(websocket)

    def disconnect(self, websocket: WebSocket, session_uuid: str):
        if session_uuid in self.active_connections:
            self.active_connections[session_uuid].discard(websocket)
            if not self.active_connections[session_uuid]:
                del self.active_connections[session_uuid]

    async def send_to_session(self, session_uuid: str, data: dict):
        if session_uuid not in self.active_connections:
            return
        message = json.dumps(data)
        disconnected = set()
        for ws in self.active_connections[session_uuid]:
            try:
                await ws.send_text(message)
            except Exception:
                disconnected.add(ws)
        for ws in disconnected:
            self.disconnect(ws, session_uuid)

    async def broadcast(self, data: dict):
        message = json.dumps(data)
        for session_uuid, connections in list(self.active_connections.items()):
            disconnected = set()
            for ws in connections:
                try:
                    await ws.send_text(message)
                except Exception:
                    disconnected.add(ws)
            for ws in disconnected:
                self.disconnect(ws, session_uuid)


ws_manager = WebSocketManager()
