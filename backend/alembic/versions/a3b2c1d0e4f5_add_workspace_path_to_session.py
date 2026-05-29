"""add workspace_path to session

Revision ID: a3b2c1d0e4f5
Revises: 067c4f7a725e
Create Date: 2026-05-23 12:00:00.000000

"""
from alembic import op
import sqlalchemy as sa

revision = 'a3b2c1d0e4f5'
down_revision = '067c4f7a725e'
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column('session', sa.Column('workspace_path', sa.String(), nullable=True))


def downgrade() -> None:
    op.drop_column('session', 'workspace_path')
