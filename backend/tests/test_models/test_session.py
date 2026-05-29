import pytest
from datetime import datetime
from sqlmodel import Session, select
from models.session import Session as SessionModel, SessionStatus


class TestSessionModel:
    def test_create_session(self, db_session: Session):
        session = SessionModel(
            session_uuid="test-uuid-001",
            title="登录系统设计",
            requirement="设计一个用户登录系统",
            status=SessionStatus.PENDING,
        )
        db_session.add(session)
        db_session.commit()

        saved = db_session.exec(
            select(SessionModel).where(SessionModel.session_uuid == "test-uuid-001")
        ).first()
        assert saved is not None
        assert saved.title == "登录系统设计"
        assert saved.status == SessionStatus.PENDING
        assert saved.created_at is not None

    def test_session_status_transitions(self, db_session: Session):
        session = SessionModel(
            session_uuid="test-uuid-002",
            title="测试状态流转",
            requirement="test",
        )
        db_session.add(session)
        db_session.commit()

        session.status = SessionStatus.RUNNING
        session.updated_at = datetime.utcnow()
        db_session.add(session)
        db_session.commit()

        saved = db_session.get(SessionModel, session.id)
        assert saved.status == SessionStatus.RUNNING

    def test_session_defaults(self, db_session: Session):
        session = SessionModel(
            session_uuid="test-uuid-003",
            title="默认值测试",
            requirement="test",
        )
        db_session.add(session)
        db_session.commit()

        assert session.status == SessionStatus.PENDING
        assert session.scenario == "software_dev"
        assert session.decision_mode == "weighted_vote"
        assert session.confidence_score is None
        assert session.final_output is None

    def test_session_completed_sets_timestamp(self, db_session: Session):
        session = SessionModel(
            session_uuid="test-uuid-004",
            title="完成测试",
            requirement="test",
        )
        db_session.add(session)
        db_session.commit()

        session.status = SessionStatus.COMPLETED
        session.completed_at = datetime.utcnow()
        session.final_output = "最终方案：JWT认证"
        session.confidence_score = 92.5
        db_session.add(session)
        db_session.commit()

        saved = db_session.exec(
            select(SessionModel).where(SessionModel.session_uuid == "test-uuid-004")
        ).first()
        assert saved.status == SessionStatus.COMPLETED
        assert saved.completed_at is not None
        assert saved.final_output == "最终方案：JWT认证"
        assert saved.confidence_score == 92.5
