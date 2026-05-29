from sqlmodel import Session as DBSession, select
from models.message import Message, MessageType, MessageSeverity
from typing import Optional


def create_message(db: DBSession, msg: Message) -> Message:
    max_seq = db.exec(
        select(Message.sequence).where(Message.session_uuid == msg.session_uuid).order_by(Message.sequence.desc()).limit(1)
    ).first()
    msg.sequence = (max_seq or 0) + 1
    db.add(msg)
    db.commit()
    db.refresh(msg)
    return msg


def get_messages_by_session(db: DBSession, session_uuid: str) -> list[Message]:
    return db.exec(
        select(Message).where(Message.session_uuid == session_uuid).order_by(Message.sequence)
    ).all()


def get_message_by_id(db: DBSession, message_id: int) -> Optional[Message]:
    return db.get(Message, message_id)
