import pytest
from sqlmodel import Session, select
from models.message import Message, MessageType, MessageSeverity


class TestMessageModel:
    def test_create_message(self, db_session: Session):
        msg = Message(
            session_uuid="test-uuid-001",
            from_agent="architect",
            message_type=MessageType.PROPOSE,
            content="建议使用JWT进行用户认证",
            sequence=1,
        )
        db_session.add(msg)
        db_session.commit()

        saved = db_session.get(Message, msg.id)
        assert saved is not None
        assert saved.from_agent == "architect"
        assert saved.message_type == MessageType.PROPOSE
        assert saved.sequence == 1

    def test_message_with_challenge(self, db_session: Session):
        msg = Message(
            session_uuid="test-uuid-001",
            from_agent="security_expert",
            to_agent="architect",
            message_type=MessageType.CHALLENGE,
            content="JWT有效期建议不超过24小时",
            evidence="OWASP建议",
            severity=MessageSeverity.HIGH,
            requires_response=True,
            sequence=2,
        )
        db_session.add(msg)
        db_session.commit()

        assert msg.severity == MessageSeverity.HIGH
        assert msg.requires_response is True
        assert msg.evidence == "OWASP建议"

    def test_message_enum_values(self):
        assert MessageType.PROPOSE.value == "PROPOSE"
        assert MessageType.CHALLENGE.value == "CHALLENGE"
        assert MessageType.SUPPORT.value == "SUPPORT"
        assert MessageType.CONCLUDE.value == "CONCLUDE"
        assert MessageType.HUMAN.value == "HUMAN"

    def test_message_ordering(self, db_session: Session):
        for i in range(3):
            db_session.add(Message(
                session_uuid="test-uuid-002",
                from_agent="architect",
                message_type=MessageType.PROPOSE,
                content=f"Message {i}",
                sequence=i + 1,
            ))
        db_session.commit()

        messages = db_session.exec(
            select(Message)
            .where(Message.session_uuid == "test-uuid-002")
            .order_by(Message.sequence)
        ).all()
        assert len(messages) == 3
        assert messages[0].sequence == 1
        assert messages[2].sequence == 3
