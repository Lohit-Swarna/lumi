"""v3 "work like Claude Meetings": editable notes and action items, guests, tool grants, artifacts.

Revision ID: 0004
Revises: 0003
Create Date: 2026-12-24
"""
import sqlalchemy as sa
from alembic import op

revision = "0004"
down_revision = "0003"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("meetings") as b:
        b.add_column(sa.Column("notes_locked", sa.Boolean, nullable=False, server_default=sa.false()))
        b.add_column(sa.Column("action_items", sa.JSON, nullable=True))
        b.add_column(sa.Column("guests", sa.JSON, nullable=True))
        b.add_column(sa.Column("guest_mode", sa.String(12), nullable=False, server_default="notes_only"))
        b.add_column(sa.Column("tool_grants", sa.JSON, nullable=True))
    op.create_table(
        "artifacts",
        sa.Column("id", sa.String(40), primary_key=True),
        sa.Column("meeting_id", sa.String(32), sa.ForeignKey("meetings.id", ondelete="CASCADE"), nullable=False),
        sa.Column("kind", sa.String(12), nullable=False),
        sa.Column("title", sa.String(200), nullable=False),
        sa.Column("status", sa.String(12), nullable=False),
        sa.Column("request", sa.Text, nullable=False),
        sa.Column("requested_by", sa.String(120), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("version", sa.Integer, nullable=False),
        sa.Column("error", sa.Text, nullable=False),
        sa.Column("content", sa.JSON, nullable=True),
    )
    op.create_index("ix_artifacts_meeting_id", "artifacts", ["meeting_id"])


def downgrade() -> None:
    op.drop_index("ix_artifacts_meeting_id", table_name="artifacts")
    op.drop_table("artifacts")
    with op.batch_alter_table("meetings") as b:
        b.drop_column("tool_grants")
        b.drop_column("guest_mode")
        b.drop_column("guests")
        b.drop_column("action_items")
        b.drop_column("notes_locked")
