from fastapi import APIRouter, Depends
from api.auth import verify_api_key
from sqlmodel import Session as DBSession
from typing import Annotated
from core.database import get_session
from core.config import settings
from services import config_service

router = APIRouter(prefix="/api/admin", tags=["admin"], dependencies=[Depends(verify_api_key)])

SessionDep = Annotated[DBSession, Depends(get_session)]

PROVIDER_PRESETS = {
    "openai": "https://api.openai.com/v1",
    "anthropic": "https://api.anthropic.com/v1",
    "openrouter": "https://openrouter.ai/api/v1",
    "deepseek": "https://api.deepseek.com/v1",
    "siliconflow": "https://api.siliconflow.cn/v1",
    "together": "https://api.together.xyz/v1",
    "groq": "https://api.groq.com/openai/v1",
    "ollama": "http://localhost:11434/v1",
    "lmstudio": "http://localhost:1234/v1",
    "vllm": "http://localhost:8000/v1",
    "custom": "",
}

DEFAULT_CONFIG = {
    "llm_provider": settings.LLM_PROVIDER,
    "llm_api_key": settings.LLM_API_KEY,
    "llm_base_url": settings.get_llm_base_url() or "",
    "llm_model": settings.LLM_MODEL,
    "llm_model_fast": settings.LLM_MODEL_FAST,
    "llm_model_reasoning": settings.LLM_MODEL_REASONING,
    "agent_architect_model": "primary",
    "agent_security_expert_model": "primary",
    "agent_summarizer_model": "primary",
    "enable_agent_tools": "false",
    "enable_task_decompose": "false",
    "enable_memory": "false",
    "enable_artifacts": "false",
    "input_price_per_1k": "0.005",
    "output_price_per_1k": "0.015",
}


@router.get("/config")
def get_admin_config(db: SessionDep):
    """返回完整配置（API Key 仅显示后4位）"""
    saved = config_service.get_all_config(db)
    result = {
        "providers": PROVIDER_PRESETS,
        "config": {},
        "env": {
            "llm_provider": settings.LLM_PROVIDER,
            "llm_model": settings.LLM_MODEL,
            "llm_model_fast": settings.LLM_MODEL_FAST,
            "llm_model_reasoning": settings.LLM_MODEL_REASONING,
            "llm_base_url": settings.get_llm_base_url() or "",
        },
    }

    for key, default in DEFAULT_CONFIG.items():
        value = saved.get(key, default)
        result["config"][key] = value

    # Mask API key: only show last 4 chars
    raw_key = result["config"].get("llm_api_key", "")
    if raw_key and len(raw_key) > 4:
        result["config"]["llm_api_key"] = "????" + raw_key[-4:]
    result["config"]["has_api_key"] = bool(raw_key)

    return result


@router.put("/config")
def put_admin_config(data: dict, db: SessionDep):
    """保存配置（API Key 为空字符串时不覆盖已有 key）"""
    cleaned = {}
    for key, value in data.items():
        if isinstance(value, str):
            cleaned[key] = value.strip()

    if cleaned.get("llm_api_key", "").startswith("????"):
        del cleaned["llm_api_key"]

    if "llm_api_key" in cleaned and cleaned["llm_api_key"] == "":
        del cleaned["llm_api_key"]

    if "llm_provider" in cleaned and "llm_base_url" not in data:
        cleaned["llm_base_url"] = PROVIDER_PRESETS.get(cleaned["llm_provider"], "")

    config_service.set_all_config(db, cleaned)

    reload_runtime_config(db)

    return {"ok": True, "saved": list(cleaned.keys())}


def reload_runtime_config(db: DBSession):
    """将 DB 配置注入到 settings 对象，并更新已注册 Agent 的 model_slot"""
    from agents.registry import AgentRegistry

    saved = config_service.get_all_config(db)
    if not saved:
        return

    attr_map = {
        "llm_provider": "LLM_PROVIDER",
        "llm_api_key": "LLM_API_KEY",
        "llm_base_url": "LLM_BASE_URL",
        "llm_model": "LLM_MODEL",
        "llm_model_fast": "LLM_MODEL_FAST",
        "llm_model_reasoning": "LLM_MODEL_REASONING",
        "enable_agent_tools": "ENABLE_AGENT_TOOLS",
        "enable_task_decompose": "ENABLE_TASK_DECOMPOSE",
        "enable_memory": "ENABLE_MEMORY",
        "enable_artifacts": "ENABLE_ARTIFACTS",
        "input_price_per_1k": "INPUT_PRICE_PER_1K",
        "output_price_per_1k": "OUTPUT_PRICE_PER_1K",
    }

    for db_key, attr_name in attr_map.items():
        if db_key in saved and saved[db_key]:
            value = saved[db_key]
            # bool fields are stored as strings in DB
            if attr_name in ("ENABLE_AGENT_TOOLS", "ENABLE_TASK_DECOMPOSE", "ENABLE_MEMORY", "ENABLE_ARTIFACTS"):
                value = value.lower() in ("true", "1", "yes")
            elif attr_name in ("INPUT_PRICE_PER_1K", "OUTPUT_PRICE_PER_1K"):
                value = float(value)
            object.__setattr__(settings, attr_name, value)

    for agent in AgentRegistry.list_all():
        slot_key = f"agent_{agent.role_key}_model"
        if slot_key in saved:
            agent.model_slot = saved[slot_key]
