"""One place that knows how to reach the database."""
import os

from dotenv import load_dotenv
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from lantern.cases import ROOT


def database_url():
    load_dotenv(os.path.join(ROOT, ".env"))
    url = os.environ.get("DATABASE_URL")
    if not url:
        raise RuntimeError("No DATABASE_URL - add it to .env (see .env.example) and run: docker compose up -d")
    # hosts (Railway, Heroku) hand out postgres:// or postgresql://; SQLAlchemy needs the driver we install
    for prefix in ("postgres://", "postgresql://"):
        if url.startswith(prefix):
            return "postgresql+psycopg://" + url[len(prefix):]
    return url


def make_engine(url=None):
    return create_engine(url or database_url(), pool_pre_ping=True)


def make_sessionmaker(engine):
    return sessionmaker(engine, expire_on_commit=False)
