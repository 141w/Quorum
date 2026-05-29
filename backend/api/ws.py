from fastapi import APIRouter, WebSocket, WebSocketDisconnect, Path, Query
from core.websocket_manager import ws_manager
from core.config import settings

router = APIRouter(tags=["websocket"])


@router.websocket("/ws/{session_uuid}")
async def websocket_endpoint(
    websocket: WebSocket,
    session_uuid: str = Path(...),
    api_key: str | None = Query(default=None),
):
    if settings.QUORUM_API_KEY and api_key != settings.QUORUM_API_KEY:
        await websocket.accept()
        await websocket.close(code=4001, reason="Invalid or missing API key")
        return

    await ws_manager.connect(websocket, session_uuid)
    try:
        while True:
            await websocket.receive_text()
    except WebSocketDisconnect:
        ws_manager.disconnect(websocket, session_uuid)