"""Alembic environment. Used programmatically by :func:`app.db.upgrade_schema` (which passes an open
connection) and from the command line: ``alembic -c alembic.ini upgrade head`` (uses MA_DATABASE_URL)."""
from __future__ import annotations

from alembic import context
from sqlalchemy import create_engine

from app.db import Base

config = context.config
target_metadata = Base.metadata


def _run(connection) -> None:  # noqa: ANN001
    context.configure(connection=connection, target_metadata=target_metadata,
                      render_as_batch=connection.dialect.name == "sqlite")
    with context.begin_transaction():
        context.run_migrations()


connection = config.attributes.get("connection")
if connection is not None:
    _run(connection)
else:
    from app.config import get_settings

    engine = create_engine(get_settings().resolved_database_url)
    with engine.begin() as conn:
        _run(conn)
