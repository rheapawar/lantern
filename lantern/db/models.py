"""Database tables. These are STORAGE, not the API contract: lantern/card.py and lantern/api/models.py stay the
contract, and PostgresStore converts between the two. Change a table here, then:
    .venv/bin/alembic revision --autogenerate -m "what changed"   (review the file it writes)
    .venv/bin/alembic upgrade head
"""
from sqlalchemy.orm import DeclarativeBase


class Base(DeclarativeBase):
    pass
