"""The deployed-app switches: /health, the built frontend on /, the user list from a secret, host DB URLs."""
import os
import tempfile
import unittest
from unittest import mock

from fastapi.testclient import TestClient

from lantern.api import auth
from lantern.db import engine


class DatabaseUrl(unittest.TestCase):
    def test_host_style_urls_get_the_psycopg_driver(self):
        for given in ("postgres://u:p@h:5432/db", "postgresql://u:p@h:5432/db"):
            with mock.patch.dict(os.environ, {"DATABASE_URL": given}):
                self.assertEqual(engine.database_url(), "postgresql+psycopg://u:p@h:5432/db")

    def test_explicit_driver_is_kept(self):
        with mock.patch.dict(os.environ, {"DATABASE_URL": "postgresql+psycopg://u:p@h/db"}):
            self.assertEqual(engine.database_url(), "postgresql+psycopg://u:p@h/db")


class VersionStampWithoutGit(unittest.TestCase):
    """The image has no git: a live referral must still get a card (the deployed bug the smoke test caught)."""

    def test_commit_from_the_host(self):
        from lantern.pipeline import git_state
        with mock.patch.dict(os.environ, {"RAILWAY_GIT_COMMIT_SHA": "abc123"}):
            self.assertEqual(git_state(), {"git_commit": "abc123", "dirty": False, "diff_hash": None})

    def test_no_git_installed(self):
        from lantern import pipeline
        env = {k: v for k, v in os.environ.items() if k not in ("LANTERN_GIT_COMMIT", "RAILWAY_GIT_COMMIT_SHA")}
        with mock.patch.dict(os.environ, env, clear=True), \
                mock.patch.object(pipeline.subprocess, "run", side_effect=FileNotFoundError("git")):
            self.assertEqual(pipeline.git_state()["git_commit"], "unknown")


class ModelCallFailureIsVisible(unittest.TestCase):
    """status 'error' (the call failed, nothing to check): the card says why, with key-like text hidden."""

    def test_reason_recorded_and_key_hidden(self):
        from lantern.card import call_failure
        got = call_failure([{"n": 1, "error": "AuthenticationError: Incorrect API key provided: sk-proj-abcd1234XYZ"}])
        self.assertEqual(len(got), 1)
        self.assertIn("AuthenticationError", got[0])
        self.assertNotIn("1234XYZ", got[0])
        self.assertIn("[hidden]", got[0])

    def test_no_error_no_problem(self):
        from lantern.card import call_failure
        self.assertEqual(call_failure([{"n": 1, "check": {"errors": ["bad ref"]}}]), [])


class PastedKeyWhitespace(unittest.TestCase):
    """A key pasted with a trailing newline/space made every call fail as 'APIConnectionError' on Railway."""

    def test_key_is_trimmed(self):
        from lantern.llm import OpenAIProvider
        with mock.patch.dict(os.environ, {"OPENAI_API_KEY": "  sk-test-123\n"}):
            p = OpenAIProvider({"model": "m", "timeout_seconds": 5})
        self.assertEqual(p.client.api_key, "sk-test-123")


class UsersFromSecret(unittest.TestCase):
    def tearDown(self):
        auth.users.cache_clear()

    def test_yaml_in_the_environment_wins_over_files(self):
        text = "users:\n  - {id: pcp-x, name: X, email: x@example.org, role: pcp}\n"
        with mock.patch.dict(os.environ, {"LANTERN_USERS_YAML": text}):
            auth.users.cache_clear()
            self.assertEqual(list(auth.users()), ["pcp-x"])


class Health(unittest.TestCase):
    def test_health_needs_no_sign_in(self):
        from lantern.api import app as api
        r = TestClient(api.app).get("/health")
        self.assertEqual((r.status_code, r.json()["ok"]), (200, True))
        self.assertNotIn("health", str(api.app.openapi()["paths"]))        # not part of the documented API


class StaticFrontend(unittest.TestCase):
    def test_frontend_served_at_root_and_api_routes_still_win(self):
        import importlib
        with tempfile.TemporaryDirectory() as d:
            with open(os.path.join(d, "index.html"), "w") as fh:
                fh.write("<!doctype html><title>Lantern</title>")
            with mock.patch.dict(os.environ, {"LANTERN_STATIC": d, "LANTERN_AUTH": "dev"}):
                from lantern.api import app as api
                api = importlib.reload(api)
                c = TestClient(api.app)
                self.assertIn("<title>Lantern</title>", c.get("/").text)
                self.assertEqual(c.get("/me").status_code, 401)             # the API, not index.html
                self.assertEqual(c.get("/health").status_code, 200)
        from lantern.api import app as api
        importlib.reload(api)                                               # back to no static mount


if __name__ == "__main__":
    unittest.main()
