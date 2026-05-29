import json
from fastapi import APIRouter, Depends, HTTPException
from api.auth import verify_api_key
from sqlmodel import Session as DBSession, select
from core.database import get_session
from models.agent import AgentProfile
from schemas.agent import AgentResponse, AgentCreate
from agents.registry import AgentRegistry
from agents.dynamic_agent import DynamicAgent
from agents.registry import AgentRegistry
import json

router = APIRouter(prefix="/api/agents", tags=["agents"], dependencies=[Depends(verify_api_key)])


@router.get("", response_model=list[AgentResponse])
def list_agents(db: DBSession = Depends(get_session)):
    agents = db.exec(select(AgentProfile)).all()
    if not agents:
        _seed_builtin_agents(db)
        agents = db.exec(select(AgentProfile)).all()
    return agents


@router.get("/{role_key}", response_model=AgentResponse)
def get_agent(role_key: str, db: DBSession = Depends(get_session)):
    agent = db.exec(select(AgentProfile).where(AgentProfile.role_key == role_key)).first()
    if not agent:
        raise HTTPException(status_code=404, detail="Agent not found")
    return agent


@router.post("", response_model=AgentResponse, status_code=201)
def create_agent(req: AgentCreate, db: DBSession = Depends(get_session)):
    existing = db.exec(select(AgentProfile).where(AgentProfile.role_key == req.role_key)).first()
    if existing:
        raise HTTPException(status_code=409, detail="Agent with this role_key already exists")
    agent = AgentProfile(
        name=req.name,
        role_key=req.role_key,
        description=req.description,
        personality=req.personality,
        expertise_json=json.dumps(req.expertise),
        authority_score=req.authority_score,
        color_hex=req.color_hex,
        icon=req.icon,
        is_builtin=False,
        trigger_keywords_json=json.dumps(req.trigger_keywords or []),
    )
    db.add(agent)
    db.commit()
    db.refresh(agent)
    AgentRegistry.register(DynamicAgent(agent))
    return agent


@router.put("/{role_key}", response_model=AgentResponse)
def update_agent(role_key: str, req: AgentCreate, db: DBSession = Depends(get_session)):
    agent = db.exec(select(AgentProfile).where(AgentProfile.role_key == role_key)).first()
    if not agent:
        raise HTTPException(status_code=404, detail="Agent not found")
    if agent.is_builtin:
        raise HTTPException(status_code=400, detail="Cannot modify builtin agents")
    agent.name = req.name
    agent.description = req.description
    agent.personality = req.personality
    agent.expertise_json = json.dumps(req.expertise)
    agent.authority_score = req.authority_score
    agent.color_hex = req.color_hex
    agent.icon = req.icon
    agent.trigger_keywords_json = json.dumps(req.trigger_keywords or [])
    db.add(agent)
    db.commit()
    db.refresh(agent)
    return agent


@router.delete("/{role_key}", status_code=204)
def delete_agent(role_key: str, db: DBSession = Depends(get_session)):
    agent = db.exec(select(AgentProfile).where(AgentProfile.role_key == role_key)).first()
    if not agent:
        raise HTTPException(status_code=404, detail="Agent not found")
    if agent.is_builtin:
        raise HTTPException(status_code=400, detail="Cannot delete builtin agents")
    db.delete(agent)
    db.commit()
    AgentRegistry.unregister(role_key)


@router.get("/{role_key}/prompt")
def get_agent_prompt(role_key: str, db: DBSession = Depends(get_session)):
    """预览 Agent 的完整 system prompt"""
    agent = db.exec(select(AgentProfile).where(AgentProfile.role_key == role_key)).first()
    if not agent:
        raise HTTPException(status_code=404, detail="Agent not found")

    # 构建一个临时 DynamicAgent 来生成 prompt
    da = DynamicAgent(agent)
    return {
        "role_key": role_key,
        "system_prompt": da._build_system_prompt(),
    }


def _seed_builtin_agents(db: DBSession):
    builtins = [
        {
            "name": "架构师", "role_key": "architect",
            "description": "给出整体技术方案", "personality": "系统性思维，善于权衡取舍",
            "expertise": ["系统设计", "微服务", "数据库选型", "API设计"],
            "authority_score": 9.0, "color_hex": "#4F6BFF", "icon": "??",
            "trigger_keywords": ["*"],
        },
        {
            "name": "安全专家", "role_key": "security_expert",
            "description": "审查安全漏洞", "personality": "保守、多疑、倾向于否定不严谨的方案",
            "expertise": ["认证与授权", "加密", "OWASP Top 10", "JWT/OAuth2"],
            "authority_score": 8.0, "color_hex": "#F59E0B", "icon": "?",
            "trigger_keywords": ["用户", "登录", "认证", "密码", "token", "jwt", "oauth", "权限", "数据"],
        },
        {
            "name": "前端工程师", "role_key": "frontend_dev",
            "description": "编写 UI 组件代码", "personality": "实用主义者，关注用户体验",
            "expertise": ["Vue", "React", "HTML/CSS", "UX设计"],
            "authority_score": 7.0, "color_hex": "#10B981", "icon": "?",
            "trigger_keywords": ["界面", "组件", "前端", "UI", "用户体验", "表单"],
        },
        {
            "name": "性能专家", "role_key": "performance_expert",
            "description": "评估性能影响", "personality": "关注效率、延迟、资源利用",
            "expertise": ["数据库优化", "缓存策略", "并发处理", "性能分析"],
            "authority_score": 7.5, "color_hex": "#8B5CF6", "icon": "?",
            "trigger_keywords": ["性能", "缓存", "并发", "数据库", "延迟", "优化"],
        },
        {
            "name": "代码审查员", "role_key": "code_reviewer",
            "description": "review 生成的代码", "personality": "严谨、注重代码质量和可维护性",
            "expertise": ["代码规范", "设计模式", "测试覆盖", "重构"],
            "authority_score": 7.0, "color_hex": "#EF4444", "icon": "?",
            "trigger_keywords": ["代码", "实现", "函数", "类", "模块"],
        },
        {
            "name": "总结员", "role_key": "summarizer",
            "description": "汇总最终交付物", "personality": "中立、客观、善于提炼要点",
            "expertise": ["文档编写", "总结提炼", "交付物整理"],
            "authority_score": 6.0, "color_hex": "#6B7280", "icon": "?",
            "trigger_keywords": ["总结", "完成"],
        },
    ]
    for b in builtins:
        agent = AgentProfile(
            name=b["name"], role_key=b["role_key"],
            description=b["description"], personality=b["personality"],
            expertise_json=json.dumps(b["expertise"]),
            authority_score=b["authority_score"], color_hex=b["color_hex"],
            icon=b["icon"], is_builtin=True,
            trigger_keywords_json=json.dumps(b["trigger_keywords"]),
        )
        db.add(agent)
    db.commit()
