import os
import sys
import pytest
from fastapi.testclient import TestClient
from sqlmodel import SQLModel, create_engine, Session
from unittest.mock import patch

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

# Force import all models so SQLModel.metadata has all tables
import models.session  # noqa: F401, E402
import models.agent  # noqa: F401, E402
import models.message  # noqa: F401, E402
import models.decision_node  # noqa: F401, E402
import models.system_config  # noqa: F401, E402
import models.task  # noqa: F401, E402
import models.artifact  # noqa: F401, E402

TEST_DB_PATH = os.path.join(os.path.dirname(__file__), "test_multi_agent.db")
TEST_DB_URL = f"sqlite:///{TEST_DB_PATH}"

test_engine = create_engine(TEST_DB_URL, echo=False)


def override_get_session():
    with Session(test_engine) as session:
        yield session


@pytest.fixture(autouse=True)
def setup_test_db():
    SQLModel.metadata.create_all(test_engine)
    _seed_test_agents()
    yield
    test_engine.dispose()
    SQLModel.metadata.drop_all(test_engine)
    if os.path.exists(TEST_DB_PATH):
        try:
            os.remove(TEST_DB_PATH)
        except PermissionError:
            pass


def _seed_test_agents():
    import json
    from models.agent import AgentProfile

    with Session(test_engine) as db:
        existing = db.exec(
            __import__("sqlmodel").select(AgentProfile).limit(1)
        ).first()
        if existing:
            return

        builtins = [
            {"name": "架构师", "role_key": "architect",
             "description": "给出整体技术方案", "personality": "系统性思维",
             "expertise": ["系统设计", "微服务", "数据库选型"],
             "authority_score": 9.0, "color_hex": "#4F6BFF", "icon": "??",
             "trigger_keywords": ["*"]},
            {"name": "安全专家", "role_key": "security_expert",
             "description": "审查安全漏洞", "personality": "保守多疑",
             "expertise": ["认证与授权", "加密", "OWASP Top 10"],
             "authority_score": 8.0, "color_hex": "#F59E0B", "icon": "?",
             "trigger_keywords": ["登录", "密码", "token"]},
            {"name": "总结员", "role_key": "summarizer",
             "description": "汇总最终交付物", "personality": "中立客观",
             "expertise": ["文档编写", "总结提炼"],
             "authority_score": 6.0, "color_hex": "#6B7280", "icon": "?",
             "trigger_keywords": ["总结", "完成"]},
        ]
        for b in builtins:
            db.add(AgentProfile(
                name=b["name"], role_key=b["role_key"],
                description=b["description"], personality=b["personality"],
                expertise_json=json.dumps(b["expertise"]),
                authority_score=b["authority_score"],
                color_hex=b["color_hex"], icon=b["icon"],
                is_builtin=True,
                trigger_keywords_json=json.dumps(b["trigger_keywords"]),
            ))
        db.commit()


@pytest.fixture
def client():
    from core.database import get_session
    from api.auth import verify_api_key
    from main import app

    app.dependency_overrides[get_session] = override_get_session
    app.dependency_overrides[verify_api_key] = lambda: None
    with TestClient(app) as c:
        yield c
    app.dependency_overrides.clear()


@pytest.fixture
def db_session():
    with Session(test_engine) as session:
        yield session


@pytest.fixture
def mock_nodes_engine():
    with patch("graph.nodes.engine", test_engine):
        yield
