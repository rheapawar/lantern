#!/usr/bin/env python3
"""Write schemas/openapi.json (the API, including the Card) for the frontend's TypeScript types.

    python3 tools/export_schemas.py
    npx openapi-typescript schemas/openapi.json -o frontend/src/api/types.ts

tests/test_api.py fails if the committed file is out of date, so a contract change can't slip by silently.
"""
import json
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
os.environ.setdefault("LANTERN_AUTH", "dev")
from lantern.api.app import app  # noqa: E402

OUT = os.path.join(ROOT, "schemas", "openapi.json")


def spec():
    return json.dumps(app.openapi(), indent=2, sort_keys=True) + "\n"


if __name__ == "__main__":
    with open(OUT, "w") as fh:
        fh.write(spec())
    print(f"wrote {OUT}")
