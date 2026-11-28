"""Who is calling. Dev sign-in works now; real sign-in (hosted OIDC provider) is yours to build - see README.

Dev mode (tests, local frontend, NEVER deployed): `Authorization: Bearer dev:<user id from config/users.yaml>`.
"""
import functools
import os

import yaml
from fastapi import HTTPException, Request

from lantern.api.models import User
from lantern.cases import ROOT

USERS_FILE = os.environ.get("LANTERN_USERS", os.path.join(ROOT, "config", "users.yaml"))


@functools.lru_cache(maxsize=1)
def users() -> dict:
    with open(USERS_FILE) as fh:
        return {u["id"]: User(**u) for u in yaml.safe_load(fh)["users"]}


def mode():
    m = os.environ.get("LANTERN_AUTH", "oidc")
    if m == "dev" and os.environ.get("LANTERN_ENV") == "production":
        raise RuntimeError("LANTERN_AUTH=dev is not allowed with LANTERN_ENV=production")
    return m


def current_user(request: Request) -> User:
    h = request.headers.get("authorization", "")
    if not h.lower().startswith("bearer "):
        raise HTTPException(401, "missing bearer token")
    token = h[7:].strip()
    if mode() == "dev":
        if not token.startswith("dev:") or token[4:] not in users():
            raise HTTPException(401, "dev token must be 'dev:<user id from users.yaml>'")
        return users()[token[4:]]
    # TODO(you): verify the provider's token (signature via its public keys, issuer, audience, expiry),
    # read the email claim, map it to users(); not on the list -> 403.
    raise HTTPException(501, "real sign-in not built yet - run with LANTERN_AUTH=dev")
