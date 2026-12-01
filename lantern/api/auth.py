"""Who is calling.

Two modes, chosen by LANTERN_AUTH (read from the environment or .env):

  oidc (default)  Real sign-in through a hosted OIDC provider (Auth0, Okta, Google, a hospital's SSO).
                  The frontend gets an access token from the provider and sends `Authorization: Bearer <token>`.
                  Here we check the token is genuine - signed with the provider's published keys, issued by
                  OIDC_ISSUER, meant for OIDC_AUDIENCE, not expired - then read the email claim (OIDC_EMAIL_CLAIM)
                  and look the email up in the user list. Not on the list -> 403. Roles come from the list,
                  never from the token.
  dev             Tests and local work only, refused when LANTERN_ENV=production:
                  `Authorization: Bearer dev:<user id from the user list>`.

User list: config/users.local.yaml if it exists (gitignored: real emails), else config/users.yaml (examples),
or whatever LANTERN_USERS points to.
"""
import functools
import logging
import os

import jwt
import yaml
from dotenv import load_dotenv
from fastapi import HTTPException, Request

from lantern.api.models import User
from lantern.cases import ROOT

load_dotenv(os.path.join(ROOT, ".env"))       # existing environment variables win over .env (tests rely on this)

log = logging.getLogger("uvicorn.error")     # shows in the uvicorn terminal / host logs

ALGORITHMS = ["RS256"]                        # what hosted providers sign access tokens with
LEEWAY_SECONDS = 60                           # small clock differences between machines


def users_file():
    if os.environ.get("LANTERN_USERS"):
        return os.environ["LANTERN_USERS"]
    local = os.path.join(ROOT, "config", "users.local.yaml")
    return local if os.path.exists(local) else os.path.join(ROOT, "config", "users.yaml")


@functools.lru_cache(maxsize=1)
def users() -> dict:
    """LANTERN_USERS_YAML (the list itself, e.g. a host secret) wins; otherwise the file from users_file()."""
    text = os.environ.get("LANTERN_USERS_YAML", "").strip()
    if not text:
        with open(users_file()) as fh:
            text = fh.read()
    return {u["id"]: User(**u) for u in yaml.safe_load(text)["users"]}


def users_by_email() -> dict:
    return {u.email.strip().lower(): u for u in users().values()}


def mode():
    m = os.environ.get("LANTERN_AUTH", "oidc")
    if m not in ("oidc", "dev"):
        raise RuntimeError(f"LANTERN_AUTH must be 'oidc' or 'dev', not {m!r}")
    if m == "dev" and os.environ.get("LANTERN_ENV") == "production":
        raise RuntimeError("LANTERN_AUTH=dev is not allowed with LANTERN_ENV=production")
    return m


def oidc_settings():
    """{'issuer', 'audience', 'email_claim', 'jwks_url'} from the environment; RuntimeError if incomplete."""
    issuer, audience = os.environ.get("OIDC_ISSUER", "").strip(), os.environ.get("OIDC_AUDIENCE", "").strip()
    missing = [n for n, v in (("OIDC_ISSUER", issuer), ("OIDC_AUDIENCE", audience)) if not v]
    if missing:
        raise RuntimeError(f"real sign-in needs {', '.join(missing)} in .env (see lantern/api/README.md), "
                           "or run with LANTERN_AUTH=dev for local work")
    if not issuer.endswith("/"):
        issuer += "/"                         # Auth0 issuers end with '/', and tokens carry it that way
    return {"issuer": issuer, "audience": audience,
            "email_claim": os.environ.get("OIDC_EMAIL_CLAIM", "email").strip() or "email",
            "jwks_url": os.environ.get("OIDC_JWKS_URL", "").strip() or None}


def check_config():
    """Called at startup: a misconfiguration stops the server with a clear message, not 500s on every request."""
    m = mode()
    users()
    if m == "oidc":
        oidc_settings()
    return m


# --- verifying a provider's token ---------------------------------------------------------------------

_jwks = {}


def jwks_client(settings):
    """The provider's public signing keys (fetched once, cached; refetched when a new key id appears).
    Location from OIDC_JWKS_URL, else the issuer's standard discovery document."""
    key = settings["jwks_url"] or settings["issuer"]
    if key not in _jwks:
        url = settings["jwks_url"]
        if url is None:
            import json
            import urllib.request
            with urllib.request.urlopen(settings["issuer"] + ".well-known/openid-configuration", timeout=10) as r:
                url = json.load(r)["jwks_uri"]
        _jwks[key] = jwt.PyJWKClient(url, cache_keys=True, lifespan=3600)
    return _jwks[key]


def verify_token(token, settings=None, signing_key=None):
    """The token's claims if it is genuine, else HTTPException 401. `signing_key` is for tests."""
    settings = settings or oidc_settings()
    try:
        key = signing_key or jwks_client(settings).get_signing_key_from_jwt(token).key
        return jwt.decode(token, key, algorithms=ALGORITHMS, audience=settings["audience"],
                          issuer=settings["issuer"], leeway=LEEWAY_SECONDS,
                          options={"require": ["exp", "iss", "aud"]})
    except jwt.ExpiredSignatureError:
        raise HTTPException(401, "sign-in expired - please sign in again")
    except jwt.InvalidAudienceError:
        raise HTTPException(401, "token is not for this API (check OIDC_AUDIENCE and the frontend's audience)")
    except jwt.InvalidIssuerError:
        raise HTTPException(401, "token is from a different sign-in provider (check OIDC_ISSUER)")
    except (jwt.PyJWKClientError, jwt.InvalidTokenError) as e:
        raise HTTPException(401, f"invalid sign-in token ({type(e).__name__})")


def user_from_claims(claims, settings):
    email = claims.get(settings["email_claim"])
    if not email:
        raise HTTPException(401, f"token has no '{settings['email_claim']}' claim - add the email to the access "
                                 "token in the provider (see lantern/api/README.md) or fix OIDC_EMAIL_CLAIM")
    user = users_by_email().get(str(email).strip().lower())
    if user is None:
        raise HTTPException(403, "you're signed in, but your email isn't on Lantern's user list")
    return user


# --- the dependency every route uses --------------------------------------------------------------------

def current_user(request: Request) -> User:
    try:
        return _current_user(request)
    except HTTPException as e:
        # the reason only (never the token or the email), so sign-in problems can be read from the server log
        log.warning("sign-in refused (%s) on %s: %s", e.status_code, request.url.path, e.detail)
        raise


def _current_user(request: Request) -> User:
    h = request.headers.get("authorization", "")
    if not h.lower().startswith("bearer "):
        raise HTTPException(401, "missing bearer token")
    token = h[7:].strip()
    if mode() == "dev":
        if not token.startswith("dev:") or token[4:] not in users():
            raise HTTPException(401, "dev token must be 'dev:<user id from the user list>'")
        return users()[token[4:]]
    settings = oidc_settings()
    return user_from_claims(verify_token(token, settings), settings)
