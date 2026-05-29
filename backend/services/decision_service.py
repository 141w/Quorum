from sqlmodel import Session as DBSession, select
from models.decision_node import DecisionNode, NodeStatus, NodeType
from typing import Optional


def create_decision_node(db: DBSession, node: DecisionNode) -> DecisionNode:
    db.add(node)
    db.commit()
    db.refresh(node)
    return node


def get_nodes_by_session(db: DBSession, session_uuid: str) -> list[DecisionNode]:
    return db.exec(
        select(DecisionNode).where(DecisionNode.session_uuid == session_uuid).order_by(DecisionNode.created_at)
    ).all()


def get_node_by_id(db: DBSession, node_id: str) -> Optional[DecisionNode]:
    return db.exec(
        select(DecisionNode).where(DecisionNode.node_id == node_id)
    ).first()


def update_node_status(db: DBSession, node_id: str, status: NodeStatus, confidence: Optional[float] = None) -> Optional[DecisionNode]:
    node = get_node_by_id(db, node_id)
    if not node:
        return None
    node.status = status
    if confidence is not None:
        node.confidence = confidence
    db.add(node)
    db.commit()
    db.refresh(node)
    return node
