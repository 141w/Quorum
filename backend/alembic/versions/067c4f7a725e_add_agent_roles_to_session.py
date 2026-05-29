"""add_agent_roles_to_session

Revision ID: 067c4f7a725e
Revises: 91cf1f17b13a
Create Date: 2026-05-23 10:16:57.709924

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = '067c4f7a725e'
down_revision: Union[str, Sequence[str], None] = '91cf1f17b13a'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column('session', sa.Column('agent_roles', sa.String(), nullable=True))


def downgrade() -> None:
    op.drop_column('session', 'agent_roles')
