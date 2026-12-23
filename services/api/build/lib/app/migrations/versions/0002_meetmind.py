"""MeetMind AI: meeting mode/policy/participants, interaction status/grounding, searches,
activity, settings and semantic memory tables.

Revision ID: 0002
Revises: 0001
Create Date: 2026-12-23
"""
import sqlalchemy as sa
from alembic import op

revision = "0002"
down_revision = "0001"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("meetings") as b:
        b.add_column(sa.Column("mode", sa.String(12), nullable=False, server_default="bot"))
        b.add_column(sa.Column("response_policy", sa.String(10), nullable=False, server_default="auto"))
        b.add_column(sa.Column("participants", sa.JSON, nullable=True))
    with op.batch_alter_table("interactions") as b:
        b.add_column(sa.Column("status", sa.String(12), nullable=False, server_default="answered"))
        b.add_column(sa.Column("grounded", sa.Boolean, nullable=False, server_default=sa.false()))
    op.create_table(
        "searches",
        sa.Column("id", sa.Integer, primary_key=True, autoincrement=True),
        sa.Column("meeting_id", sa.String(32), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("query", sa.Text, nullable=False),
        sa.Column("cached", sa.Boolean, nullable=False),
        sa.Column("latency_ms", sa.Integer, nullable=False),
        sa.Column("results", sa.JSON, nullable=False),
    )
    op.create_index("ix_searches_meeting_id", "searches", ["meeting_id"])
    op.create_index("ix_searches_created_at", "searches", ["created_at"])
    op.create_table(
        "activity",
        sa.Column("id", sa.Integer, primary_key=True, autoincrement=True),
        sa.Column("meeting_id", sa.String(32), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("agent", sa.String(20), nullable=False),
        sa.Column("action", sa.String(60), nullable=False),
        sa.Column("detail", sa.Text, nullable=False),
        sa.Column("duration_ms", sa.Integer, nullable=False),
        sa.Column("status", sa.String(10), nullable=False),
    )
    op.create_index("ix_activity_meeting_id", "activity", ["meeting_id"])
    op.create_index("ix_activity_created_at", "activity", ["created_at"])
    op.create_table(
        "settings",
        sa.Column("key", sa.String(60), primary_key=True),
        sa.Column("value", sa.JSON, nullable=True),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_table(
        "memory_chunks",
        sa.Column("id", sa.Integer, primary_key=True, autoincrement=True),
        sa.Column("meeting_id", sa.String(32), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("offset_s", sa.Float, nullable=False),
        sa.Column("text", sa.Text, nullable=False),
        sa.Column("model", sa.String(120), nullable=False),
        sa.Column("dim", sa.Integer, nullable=False),
        sa.Column("embedding", sa.JSON, nullable=True),
    )
    op.create_index("ix_memory_chunks_meeting_id", "memory_chunks", ["meeting_id"])


def downgrade() -> None:
    op.drop_table("memory_chunks")
    op.drop_table("settings")
    op.drop_table("activity")
    op.drop_table("searches")
    with op.batch_alter_table("interactions") as b:
        b.drop_column("grounded")
        b.drop_column("status")
    with op.batch_alter_table("meetings") as b:
        b.drop_column("participants")
        b.drop_column("response_policy")
        b.drop_column("mode")
