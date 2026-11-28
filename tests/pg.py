"""Postgres for tests: a separate database 'lantern_test' on the DATABASE_URL server (never the dev database),
created if missing, migrated to head with Alembic, emptied between tests. Skips if no server is reachable."""
import os
import unittest

from sqlalchemy import create_engine, text
from sqlalchemy.engine import make_url

from lantern.cases import ROOT

TABLES = ("jobs", "events", "sends", "suggestions", "comments", "tags", "cards", "referrals")
_ready = {}


def test_url():
    from lantern.db.engine import database_url
    return make_url(database_url()).set(database="lantern_test")


def engine_or_skip():
    """Engine on lantern_test, migrated to head - or SkipTest if Postgres isn't running."""
    if "engine" in _ready:
        return _ready["engine"]
    try:
        url = test_url()
        admin = create_engine(url.set(database="postgres"), isolation_level="AUTOCOMMIT")
        with admin.connect() as c:
            if not c.execute(text("SELECT 1 FROM pg_database WHERE datname='lantern_test'")).scalar():
                c.execute(text("CREATE DATABASE lantern_test"))
        admin.dispose()
    except Exception as e:                                   # no DATABASE_URL, or the container isn't up
        raise unittest.SkipTest(f"Postgres not available ({type(e).__name__}) - run: docker compose up -d")
    from alembic import command
    from alembic.config import Config
    cfg = Config(os.path.join(ROOT, "alembic.ini"))
    cfg.set_main_option("sqlalchemy.url", url.render_as_string(hide_password=False).replace("%", "%%"))
    command.upgrade(cfg, "head")
    _ready["engine"] = create_engine(url)
    return _ready["engine"]


def wipe(engine):
    with engine.begin() as c:
        c.execute(text(f"TRUNCATE {', '.join(TABLES)} RESTART IDENTITY CASCADE"))
