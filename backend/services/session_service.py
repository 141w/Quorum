from sqlmodel import Session, select
from models.session import Session as SessionModel, SessionStatus
from schemas.session import SessionCreate
from typing import Optional
import json
import uuid
from datetime import datetime


def create_session(db: Session, req: SessionCreate) -> SessionModel:
    session_uuid = str(uuid.uuid4())
    title = req.requirement[:30] + ("..." if len(req.requirement) > 30 else "")
    agent_roles_json = json.dumps(req.agent_roles) if req.agent_roles else None
    session = SessionModel(
        session_uuid=session_uuid,
        title=title,
        requirement=req.requirement,
        scenario=req.scenario,
        decision_mode=req.decision_mode,
        agent_roles=agent_roles_json,
        workspace_path=req.workspace_path,
        status=SessionStatus.PENDING,
    )
    db.add(session)
    db.commit()
    db.refresh(session)
    return session


def get_session_by_uuid(db: Session, session_uuid: str) -> Optional[SessionModel]:
    return db.exec(select(SessionModel).where(SessionModel.session_uuid == session_uuid)).first()


def list_sessions(db: Session, skip: int = 0, limit: int = 20) -> list[SessionModel]:
    return db.exec(
        select(SessionModel).order_by(SessionModel.created_at.desc()).offset(skip).limit(limit)
    ).all()


def update_session_status(db: Session, session_uuid: str, status: SessionStatus) -> Optional[SessionModel]:
    session = get_session_by_uuid(db, session_uuid)
    if not session:
        return None
    session.status = status
    session.updated_at = datetime.utcnow()
    if status in (SessionStatus.COMPLETED, SessionStatus.FAILED):
        session.completed_at = datetime.utcnow()
    db.add(session)
    db.commit()
    db.refresh(session)
    return session


def delete_session(db: Session, session_uuid: str) -> bool:
    session = get_session_by_uuid(db, session_uuid)
    if not session:
        return False
    db.delete(session)
    db.commit()
    return True
