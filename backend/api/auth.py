from fastapi import HTTPException, Request, status
from core.config import settings


async def verify_api_key(request: Request) -> None:
    """FastAPI dependency: require X-API-Key header or api_key query param.

    If QUORUM_API_KEY is empty, auth is disabled (dev mode).
    """
    if not settings.QUORUM_API_KEY:
        return

    key = request.headers.get("X-API-Key") or request.query_params.get("api_key")
    if key != settings.QUORUM_API_KEY:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or missing API key",
        )