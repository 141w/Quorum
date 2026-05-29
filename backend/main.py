import os

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from core.database import create_db_and_tables
from core.config import settings
from api.router import router as api_router, ws_router_ref
from agents.registry import AgentRegistry

app = FastAPI(title="Quorum", version="0.1.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=[settings.FRONTEND_URL, "http://localhost:18473", "http://127.0.0.1:18473", "http://localhost:5173", "http://127.0.0.1:5173"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(api_router)
app.include_router(ws_router_ref)


@app.get("/health")
def health():
    return {"status": "ok"}


@app.get("/health/models")
async def health_models():
    """æµè¯ææéç½®ç LLM æ¨¡åæ¯å¦å¯ç¨"""
    from langchain_openai import ChatOpenAI
    import time

    models_to_test = [
        ("primary", settings.LLM_MODEL),
        ("fast", settings.LLM_MODEL_FAST),
        ("reasoning", settings.LLM_MODEL_REASONING),
    ]

    base_url = settings.get_llm_base_url()
    api_key = settings.LLM_API_KEY
    provider = settings.LLM_PROVIDER

    results = {"provider": provider, "base_url": base_url or "default", "models": []}

    for label, model_name in models_to_test:
        if not model_name:
            results["models"].append({"label": label, "model": "not configured", "ok": False, "ms": 0, "error": "no model configured"})
            continue

        t0 = time.time()
        try:
            llm = ChatOpenAI(
                model=model_name,
                temperature=0,
                api_key=api_key,
                base_url=base_url,
                max_tokens=5,
                timeout=15,
                max_retries=0,
            )
            resp = await llm.ainvoke("ping")
            elapsed = int((time.time() - t0) * 1000)
            results["models"].append({
                "label": label,
                "model": model_name,
                "ok": True,
                "ms": elapsed,
            })
        except Exception as e:
            elapsed = int((time.time() - t0) * 1000)
            results["models"].append({
                "label": label,
                "model": model_name,
                "ok": False,
                "ms": elapsed,
                "error": str(e)[:300],
            })

    return results


# ââ éææä»¶æå¡ï¼æåæ¨¡å¼ä¸ç± SERVE_STATIC=1 å¯ç¨ï¼ââââââââââââââ
if os.environ.get("SERVE_STATIC") == "1":
    from starlette.staticfiles import StaticFiles
    from starlette.responses import FileResponse

    _static_dir = os.environ.get("STATIC_DIR", "")
    if _static_dir and os.path.isdir(_static_dir):
        _assets_dir = os.path.join(_static_dir, "assets")
        if os.path.isdir(_assets_dir):
            app.mount("/assets", StaticFiles(directory=_assets_dir), name="static-assets")

        @app.get("/{full_path:path}")
        async def serve_spa(full_path: str):
            file_path = os.path.join(_static_dir, full_path)
            if os.path.isfile(file_path):
                resp = FileResponse(file_path)
                if full_path == 'index.html' or not '.' in full_path:
                    resp.headers['Cache-Control'] = 'no-cache, no-store, must-revalidate'
                return resp
            resp = FileResponse(os.path.join(_static_dir, 'index.html'))
            resp.headers['Cache-Control'] = 'no-cache, no-store, must-revalidate'
            return resp


@app.on_event("startup")
def on_startup():
    from core.database import engine
    from sqlmodel import Session as DBSession
    create_db_and_tables()
    AgentRegistry.register_builtin()
    # å è½½ç¨æ·èªå®ä¹?Agent
    with DBSession(engine) as db:
        AgentRegistry.load_custom_from_db(db)

