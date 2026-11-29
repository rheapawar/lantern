"""Real sign-in (OIDC) checks with tokens signed by a throwaway key standing in for the provider. No network.
Uses the committed example user list (config/users.yaml), never config/users.local.yaml."""
import os
import time
import unittest
from unittest import mock

import jwt
from cryptography.hazmat.primitives.asymmetric import rsa
from fastapi import HTTPException

from lantern.api import auth
from lantern.cases import ROOT

ISSUER, AUDIENCE, CLAIM = "https://lantern-test.example.auth0.com/", "https://lantern-api", "https://lantern/email"
SETTINGS = {"issuer": ISSUER, "audience": AUDIENCE, "email_claim": CLAIM, "jwks_url": None}
PROVIDER_KEY = rsa.generate_private_key(public_exponent=65537, key_size=2048)
OTHER_KEY = rsa.generate_private_key(public_exponent=65537, key_size=2048)


def token(key=PROVIDER_KEY, **over):
    now = int(time.time())
    claims = {"iss": ISSUER, "aud": AUDIENCE, "sub": "auth0|123", "iat": now, "exp": now + 600,
              CLAIM: "okafor@example.org", **over}
    claims = {k: v for k, v in claims.items() if v is not None}
    return jwt.encode(claims, key, algorithm="RS256", headers={"kid": "k1"})


def verify(tok):
    return auth.verify_token(tok, SETTINGS, signing_key=PROVIDER_KEY.public_key())


class Auth(unittest.TestCase):
    def setUp(self):
        self.env = mock.patch.dict(os.environ, {"LANTERN_USERS": os.path.join(ROOT, "config", "users.yaml")})
        self.env.start()
        auth.users.cache_clear()

    def tearDown(self):
        self.env.stop()
        auth.users.cache_clear()

    def status(self, fn):
        with self.assertRaises(HTTPException) as e:
            fn()
        return e.exception.status_code, e.exception.detail

    def test_good_token_maps_email_to_the_user_and_role(self):
        u = auth.user_from_claims(verify(token()), SETTINGS)
        self.assertEqual((u.id, u.role), ("dr-okafor", "specialist"))

    def test_email_match_ignores_case_and_spaces(self):
        u = auth.user_from_claims(verify(token(**{CLAIM: "  OKAFOR@Example.org "})), SETTINGS)
        self.assertEqual(u.id, "dr-okafor")

    def test_rejected_tokens(self):
        cases = {
            "expired": token(exp=int(time.time()) - 3600, iat=int(time.time()) - 7200),
            "wrong audience": token(aud="https://someone-elses-api"),
            "wrong issuer": token(iss="https://evil.example.com/"),
            "signed by another key": token(key=OTHER_KEY),
            "no expiry": token(exp=None),
            "garbage": "not.a.token",
        }
        for name, tok in cases.items():
            code, detail = self.status(lambda: verify(tok))
            self.assertEqual(code, 401, name)
        self.assertIn("expired", self.status(lambda: verify(cases["expired"]))[1])
        self.assertIn("OIDC_AUDIENCE", self.status(lambda: verify(cases["wrong audience"]))[1])

    def test_unsigned_token_is_rejected(self):
        tok = jwt.encode({"iss": ISSUER, "aud": AUDIENCE, "exp": int(time.time()) + 600, CLAIM: "okafor@example.org"},
                         key=None, algorithm="none")
        self.assertEqual(self.status(lambda: verify(tok))[0], 401)

    def test_missing_email_claim_is_401_with_a_hint(self):
        code, detail = self.status(lambda: auth.user_from_claims(verify(token(**{CLAIM: None})), SETTINGS))
        self.assertEqual(code, 401)
        self.assertIn(CLAIM, detail)

    def test_signed_in_but_not_on_the_list_is_403(self):
        code, _ = self.status(lambda: auth.user_from_claims(verify(token(**{CLAIM: "stranger@example.org"})), SETTINGS))
        self.assertEqual(code, 403)

    def test_role_comes_from_the_list_not_the_token(self):
        u = auth.user_from_claims(verify(token(role="triage_lead", **{CLAIM: "okafor@example.org"})), SETTINGS)
        self.assertEqual(u.role, "specialist")


class Config(unittest.TestCase):
    def test_oidc_needs_issuer_and_audience(self):
        with mock.patch.dict(os.environ, {"LANTERN_AUTH": "oidc", "OIDC_ISSUER": "", "OIDC_AUDIENCE": ""}):
            with self.assertRaises(RuntimeError) as e:
                auth.check_config()
            self.assertIn("OIDC_ISSUER", str(e.exception))

    def test_issuer_gets_its_trailing_slash(self):
        with mock.patch.dict(os.environ, {"OIDC_ISSUER": "https://x.auth0.com", "OIDC_AUDIENCE": "a"}):
            self.assertEqual(auth.oidc_settings()["issuer"], "https://x.auth0.com/")

    def test_unknown_mode_and_dev_in_production_refused(self):
        with mock.patch.dict(os.environ, {"LANTERN_AUTH": "password"}):
            with self.assertRaises(RuntimeError):
                auth.mode()
        with mock.patch.dict(os.environ, {"LANTERN_AUTH": "dev", "LANTERN_ENV": "production"}):
            with self.assertRaises(RuntimeError):
                auth.mode()

    def test_local_user_list_wins_when_present(self):
        with mock.patch.dict(os.environ, {}, clear=False):
            os.environ.pop("LANTERN_USERS", None)
            local = os.path.join(ROOT, "config", "users.local.yaml")
            expected = local if os.path.exists(local) else os.path.join(ROOT, "config", "users.yaml")
            self.assertEqual(auth.users_file(), expected)


class EndToEnd(unittest.TestCase):
    """Through the real app with LANTERN_AUTH=oidc and the provider's key lookup stubbed."""

    def test_me_with_a_real_style_token(self):
        from fastapi.testclient import TestClient

        class Keys:
            def get_signing_key_from_jwt(self, tok):
                return type("K", (), {"key": PROVIDER_KEY.public_key()})()

        env = {"LANTERN_AUTH": "oidc", "OIDC_ISSUER": ISSUER, "OIDC_AUDIENCE": AUDIENCE, "OIDC_EMAIL_CLAIM": CLAIM,
               "LANTERN_USERS": os.path.join(ROOT, "config", "users.yaml"), "OIDC_JWKS_URL": "https://stub/jwks"}
        with mock.patch.dict(os.environ, env), mock.patch.dict(auth._jwks, {"https://stub/jwks": Keys()}):
            auth.users.cache_clear()
            from lantern.api import app as api
            c = TestClient(api.app)
            self.assertEqual(c.get("/me", headers={"Authorization": f"Bearer {token()}"}).json()["id"], "dr-okafor")
            self.assertEqual(c.get("/me", headers={"Authorization": "Bearer dev:dr-okafor"}).status_code, 401)
            self.assertEqual(c.get("/me", headers={"Authorization": f"Bearer {token(key=OTHER_KEY)}"}).status_code, 401)
        auth.users.cache_clear()
