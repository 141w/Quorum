from pydantic_settings import BaseSettings
from typing import Optional
import os

# 确保 .env 和数据库路径相对于 backend 目录
def _get_backend_dir() -> str:
    """Get the backend directory path"""
    return os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


class Settings(BaseSettings):
    # LLM - OpenAI 兼容格式
    LLM_PROVIDER: str = "openai"
    LLM_BASE_URL: Optional[str] = None
    LLM_API_KEY: str = ""
    LLM_MODEL: str = "gpt-4o"
    LLM_MODEL_FAST: str = "gpt-4o-mini"
    LLM_MODEL_REASONING: str = "o1"

    # 数据库 - 使用绝对路径确保无论从哪里启动都在 backend 目录
    DATABASE_URL: str = f"sqlite:///{os.path.join(_get_backend_dir(), 'quorum.db')}"

    # 服务
    BACKEND_HOST: str = "0.0.0.0"
    BACKEND_PORT: int = 8000
    FRONTEND_URL: str = "http://localhost:5173"
    REDIS_URL: Optional[str] = None

    # API 认证
    QUORUM_API_KEY: str = ""  # 留空=无需认证(开发模式), 填入任意字符串启用认证

    # Agent 调参
    CONFIDENCE_AUTO_APPROVE: float = 85.0
    CONFIDENCE_ESCALATE: float = 40.0
    MAX_ITERATIONS: int = 15
    AGENT_RESPONSE_TIMEOUT: int = 30
    MAX_RETRIES: int = 3
    ENABLE_AGENT_TOOLS: bool = True
    ENABLE_TASK_DECOMPOSE: bool = False
    ENABLE_MEMORY: bool = True
    ENABLE_ARTIFACTS: bool = False

    # 投票/辩论
    VOTE_PASS_THRESHOLD: float = 0.6
    MAX_VOTE_ROUNDS: int = 3
    DEBATE_MAX_ROUNDS: int = 3

    # 执行阶段
    ENABLE_EXECUTION_PHASE: bool = True    # threshold 模式下是否启用执行阶段
    EXECUTION_MAX_RETRIES: int = 1         # 验证失败最多重试次数
    EXECUTION_TASK_TIMEOUT: int = 300      # 单任务执行超时(秒)

    class Config:
        env_file = os.path.join(_get_backend_dir(), ".env")

    def get_llm_base_url(self) -> Optional[str]:
        """返回正确的 base_url, 如果留空则根据 provider 返回默认值"""
        if self.LLM_BASE_URL:
            return self.LLM_BASE_URL
        provider_defaults = {
            "openai": None,
            "anthropic": "https://api.anthropic.com/v1",
            "openrouter": "https://openrouter.ai/api/v1",
            "deepseek": "https://api.deepseek.com/v1",
            "siliconflow": "https://api.siliconflow.cn/v1",
            "together": "https://api.together.xyz/v1",
            "groq": "https://api.groq.com/openai/v1",
            "ollama": "http://localhost:11434/v1",
            "lmstudio": "http://localhost:1234/v1",
            "vllm": "http://localhost:8000/v1",
        }
        return provider_defaults.get(self.LLM_PROVIDER.lower())


settings = Settings()
