#!/bin/sh
set -e
if [ "$#" -gt 0 ]; then
  exec "$@"
fi
alembic upgrade head
if [ "$SEED_DEMO" = "true" ]; then
  python -m app.seed
fi
exec uvicorn app.main:app --host 0.0.0.0 --port 8000 --proxy-headers --forwarded-allow-ips="*"
