import pytest
from unittest.mock import MagicMock
from fastapi import HTTPException


def make_request(api_key_header=None, api_key_query=None):
    """Build a mock Request with the given auth parameters."""
    request = MagicMock()
    request.headers = {}
    request.query_params = {}
    if api_key_header:
        request.headers["X-API-Key"] = api_key_header
    if api_key_query:
        request.query_params = {"api_key": api_key_query}
    return request


@pytest.mark.asyncio
async def test_no_key_required_when_empty():
    """When QUORUM_API_KEY is empty, verify_api_key passes without checking."""
    from core.config import settings
    from api.auth import verify_api_key

    original = settings.QUORUM_API_KEY
    settings.QUORUM_API_KEY = ""
    try:
        await verify_api_key(make_request())
    finally:
        settings.QUORUM_API_KEY = original


@pytest.mark.asyncio
async def test_reject_without_key_when_set():
    """When QUORUM_API_KEY is set, requests without a key get 401."""
    from core.config import settings
    from api.auth import verify_api_key

    original = settings.QUORUM_API_KEY
    settings.QUORUM_API_KEY = "test-secret"
    try:
        with pytest.raises(HTTPException) as exc_info:
            await verify_api_key(make_request())
        assert exc_info.value.status_code == 401
    finally:
        settings.QUORUM_API_KEY = original


@pytest.mark.asyncio
async def test_reject_wrong_key():
    """When QUORUM_API_KEY is set, wrong key gets 401."""
    from core.config import settings
    from api.auth import verify_api_key

    original = settings.QUORUM_API_KEY
    settings.QUORUM_API_KEY = "test-secret"
    try:
        with pytest.raises(HTTPException) as exc_info:
            await verify_api_key(make_request(api_key_header="wrong"))
        assert exc_info.value.status_code == 401
    finally:
        settings.QUORUM_API_KEY = original


@pytest.mark.asyncio
async def test_accept_header_key():
    """When QUORUM_API_KEY is set, correct X-API-Key header succeeds."""
    from core.config import settings
    from api.auth import verify_api_key

    original = settings.QUORUM_API_KEY
    settings.QUORUM_API_KEY = "test-secret"
    try:
        await verify_api_key(make_request(api_key_header="test-secret"))
    finally:
        settings.QUORUM_API_KEY = original


@pytest.mark.asyncio
async def test_accept_query_key():
    """When QUORUM_API_KEY is set, correct api_key query param succeeds."""
    from core.config import settings
    from api.auth import verify_api_key

    original = settings.QUORUM_API_KEY
    settings.QUORUM_API_KEY = "test-secret"
    try:
        await verify_api_key(make_request(api_key_query="test-secret"))
    finally:
        settings.QUORUM_API_KEY = original


@pytest.mark.asyncio
async def test_header_takes_precedence_over_query():
    """X-API-Key header is checked before api_key query param."""
    from core.config import settings
    from api.auth import verify_api_key

    original = settings.QUORUM_API_KEY
    settings.QUORUM_API_KEY = "test-secret"
    try:
        # Header has the right key, query has wrong key — should succeed
        await verify_api_key(make_request(api_key_header="test-secret", api_key_query="wrong"))
    finally:
        settings.QUORUM_API_KEY = original