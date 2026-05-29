import pytest
from datetime import datetime
from sqlmodel import Session, select
from models.decision_node import DecisionNode, NodeStatus, NodeType


class TestDecisionNodeModel:
    def test_create_decision_node(self, db_session: Session):
        node = DecisionNode(
            node_id="node_001",
            session_uuid="test-uuid-001",
            agent_role_key="architect",
            node_type=NodeType.PROPOSAL,
            title="使用JWT认证方案",
            summary="建议使用JWT进行用户认证，有效期24小时",
            confidence=70.0,
        )
        db_session.add(node)
        db_session.commit()

        saved = db_session.exec(
            select(DecisionNode).where(DecisionNode.node_id == "node_001")
        ).first()
        assert saved is not None
        assert saved.node_type == NodeType.PROPOSAL
        assert saved.status == NodeStatus.PENDING
        assert saved.confidence == 70.0
        assert saved.vote_for == 0
        assert saved.vote_against == 0

    def test_node_status_flow(self, db_session: Session):
        node = DecisionNode(
            node_id="node_002",
            session_uuid="test-uuid-001",
            agent_role_key="security_expert",
            node_type=NodeType.CHALLENGE,
            title="安全质疑",
            summary="JWT有效期7天存在风险",
        )
        db_session.add(node)
        db_session.commit()

        node.status = NodeStatus.ACTIVE
        node.confidence = 45.0
        node.resolved_at = datetime.utcnow()
        db_session.add(node)
        db_session.commit()

        saved = db_session.get(DecisionNode, node.id)
        assert saved.status == NodeStatus.ACTIVE
        assert saved.confidence == 45.0
        assert saved.resolved_at is not None

    def test_vote_tracking(self, db_session: Session):
        node = DecisionNode(
            node_id="node_003",
            session_uuid="test-uuid-001",
            agent_role_key="architect",
            node_type=NodeType.VOTE,
            title="投票",
            summary="是否采用JWT方案",
            vote_for=3,
            vote_against=1,
        )
        db_session.add(node)
        db_session.commit()

        assert node.vote_for == 3
        assert node.vote_against == 1

    def test_node_parent_relationship(self, db_session: Session):
        parent = DecisionNode(
            node_id="node_010",
            session_uuid="test-uuid-002",
            agent_role_key="architect",
            node_type=NodeType.PROPOSAL,
            title="父节点",
            summary="初始提案",
        )
        db_session.add(parent)
        db_session.commit()

        child = DecisionNode(
            node_id="node_011",
            session_uuid="test-uuid-002",
            parent_node_id="node_010",
            agent_role_key="security_expert",
            node_type=NodeType.CHALLENGE,
            title="子节点",
            summary="对父提案的质疑",
        )
        db_session.add(child)
        db_session.commit()

        assert child.parent_node_id == "node_010"

        children = db_session.exec(
            select(DecisionNode).where(DecisionNode.parent_node_id == "node_010")
        ).all()
        assert len(children) == 1
        assert children[0].node_id == "node_011"
