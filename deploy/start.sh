#!/bin/sh
# Container start (Dockerfile CMD): migrate, load the demo once, serve API + frontend on $PORT.
set -e
alembic upgrade head
python tools/demo_reset.py "runs/${LANTERN_DEMO_RUN:-baseline-v4}" --if-empty
# no --reload: a reload would kill PCP referrals being processed in this process
exec uvicorn lantern.api.app:app --host 0.0.0.0 --port "${PORT:-8000}" --proxy-headers --forwarded-allow-ips='*'
