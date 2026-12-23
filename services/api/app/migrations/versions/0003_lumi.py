"""Lumi desktop companion: meetings noticed by the companion (detections).

Revision ID: 0003
Revises: 0002
Create Date: 2026-12-23
"""
import sqlalchemy as sa
from alembic import op

revision = "0003"
down_revision = "0002"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "detections",
        sa.Column("id", sa.String(32), primary_key=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("data", sa.JSON, nullable=False),
    )
    op.create_index("ix_detections_created_at", "detections", ["created_at"])


def downgrade() -> None:
    op.drop_table("detections")
