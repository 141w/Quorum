from fastapi import APIRouter
from api.sessions import router as sessions_router
from api.agents import router as agents_router
from api.ws import router as ws_router
from api.admin import router as admin_router
from api.knowledge import router as knowledge_router
from api.files import router as files_router
from api.commands import router as commands_router

router = APIRouter()
router.include_router(sessions_router)
router.include_router(agents_router)
router.include_router(admin_router)
router.include_router(knowledge_router)
router.include_router(files_router)
router.include_router(commands_router)

# ws_router is mounted separately in main.py (WebSocket auth uses query params, not headers)
ws_router_ref = ws_router
