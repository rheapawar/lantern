"""API skeleton: dev sign-in, the two finished routes, stubs answer 501, spec committed. No API keys."""
import importlib.util
import os
import unittest

os.environ["LANTERN_AUTH"] = "dev"
os.environ.pop("LANTERN_RUN", None)

from fastapi.testclient import TestClient  # noqa: E402

from lantern.api import app as api  # noqa: E402
from lantern.api import auth  # noqa: E402
from lantern.cases import ROOT  # noqa: E402


def H(uid):
    return {"Authorization": f"Bearer dev:{uid}"}


class Skeleton(unittest.TestCase):
    def setUp(self):
        self.c = TestClient(api.app)

    def test_dev_signin(self):
        self.assertEqual(self.c.get("/me").status_code, 401)
        self.assertEqual(self.c.get("/me", headers=H("nobody")).status_code, 401)
        self.assertEqual(self.c.get("/me", headers=H("dr-okafor")).json()["role"], "specialist")
        team = self.c.get("/specialists", headers=H("dr-okafor")).json()          # the clinical team: no PCPs
        self.assertEqual(len(team), sum(1 for u in auth.users().values() if u.role != "pcp"))
        self.assertNotIn("pcp", {u["role"] for u in team})

    def test_no_dev_signin_in_production(self):
        os.environ["LANTERN_ENV"] = "production"
        try:
            with self.assertRaises(RuntimeError):
                auth.mode()
        finally:
            del os.environ["LANTERN_ENV"]

    def test_openapi_committed(self):
        spec = importlib.util.spec_from_file_location("export_schemas", os.path.join(ROOT, "tools", "export_schemas.py"))
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)
        with open(mod.OUT) as fh:
            self.assertEqual(fh.read(), mod.spec(), "schemas/openapi.json is stale: run tools/export_schemas.py")


if __name__ == "__main__":
    unittest.main()
