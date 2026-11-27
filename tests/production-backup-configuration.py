import io
import json
import sys
import unittest
from pathlib import Path
from urllib.error import HTTPError
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from production_backup_configuration import (MANAGEMENT, SUPABASE, StorageSession, collect_configuration,
                                             prepare_pages, prepare_storage_access, read_edge_source)


class Response(io.BytesIO):
    def __init__(self, payload, headers=None):
        super().__init__(payload if isinstance(payload, bytes) else json.dumps(payload).encode())
        self.headers = headers or {}


class FakeAPI:
    def __init__(self, denied=()):
        self.denied = denied
        self.calls = []
        self.payloads = {
            "/config/auth": {"site_url": "https://site.invalid", "uri_allow_list": "https://return.invalid, ",
                             "smtp_host": "smtp.invalid", "smtp_port": "465", "smtp_pass": "exclude-smtp",
                             "smtp_user": "exclude-login", "external_google_secret": "exclude-oauth"},
            "/config/storage": {"fileSizeLimit": 1024, "features": {"s3Protocol": {"enabled": False,
                                                                               "secret": "exclude-storage"}}},
            "/storage/buckets": [{"id": "fixture", "name": "fixture", "public": False, "owner": "exclude-owner"}],
            "/functions/vsv-api": {"slug": "vsv-api", "version": 2, "verify_jwt": False, "secret": "exclude-edge"},
            "/pages/projects/vsv": {"success": True, "result": {
                "name": "vsv", "subdomain": "vsv-byl.pages.dev", "production_branch": "main", "source": None,
                "canonical_deployment": {"id": "f" * 36},
                "deployment_configs": {"production": {"env_vars": {"MAIL_TOKEN": {"type": "secret_text",
                                                                                  "value": "exclude-pages"}}}}}},
        }

    def open(self, request, timeout):
        self.calls.append(request)
        for key, value in self.payloads.items():
            if request.full_url.endswith(key):
                if key in self.denied:
                    raise HTTPError(request.full_url, 403, "exclude-error", {}, None)
                return Response(value)
        raise AssertionError("Unexpected request")


ENV = {
    "CLOUDFLARE_ACCOUNT_ID": "c" * 32,
    "VSV_BACKUP_SUPABASE_ACCESS_TOKEN": "fixture-supabase",
    "VSV_BACKUP_CLOUDFLARE_API_TOKEN": "fixture-cloudflare",
}


class ConfigurationTests(unittest.TestCase):
    def test_collects_allowlisted_settings_for_exact_targets(self):
        api = FakeAPI()
        config, status = collect_configuration(ENV, opener=api)
        self.assertEqual(set(status.values()), {"OK"})
        self.assertEqual(config["auth"]["redirectUrls"], ["https://return.invalid"])
        self.assertEqual(config["auth"]["smtp"]["smtp_host"], "smtp.invalid")
        self.assertFalse(config["secretRecovery"]["valuesArchived"])
        self.assertNotIn("exclude-", json.dumps(config))
        self.assertIn("MAIL_TOKEN", config["cloudflare"]["deployments"]["production"]["environmentVariables"])
        for request in api.calls:
            self.assertEqual(request.get_method(), "GET")
            if request.full_url.startswith(MANAGEMENT):
                self.assertEqual(request.get_header("Authorization"), "Bearer fixture-supabase")
            else:
                self.assertEqual(request.full_url, "https://api.cloudflare.com/client/v4/accounts/" +
                                 "c" * 32 + "/pages/projects/vsv")
                self.assertEqual(request.get_header("Authorization"), "Bearer fixture-cloudflare")

    def test_reports_every_missing_permission_and_blocks_archive(self):
        api = FakeAPI(denied=("/config/auth", "/config/storage", "/storage/buckets"))
        config, status = collect_configuration(ENV, opener=api)
        self.assertIsNone(config)
        self.assertEqual(list(status.values()), ["HTTP 403", "HTTP 403", "HTTP 403", "OK", "OK"])
        self.assertEqual(len(api.calls), 5)

    def test_accepts_only_dedicated_storage_identity_and_reuses_session(self):
        api = FakeAPI()
        api.payloads["/auth/v1/token?grant_type=password"] = {
            "user": {"app_metadata": {"vsv_storage_backup": True}}, "access_token": "fixture.token.claim",
            "expires_in": 600,
        }
        env = {"VSV_SUPABASE_PUBLISHABLE_KEY": "sb_publishable_fixture", "VSV_BACKUP_STORAGE_EMAIL": "x@example.invalid",
               "VSV_BACKUP_STORAGE_PASSWORD": "fictional-password"}
        session = StorageSession(env, api)
        self.assertEqual(session.access_token(), "fixture.token.claim")
        self.assertEqual(session.access_token(), "fixture.token.claim")
        self.assertEqual(len(api.calls), 1)
        self.assertEqual(api.calls[0].full_url, SUPABASE + "/auth/v1/token?grant_type=password")
        self.assertEqual(api.calls[0].get_method(), "POST")
        api.payloads["/auth/v1/token?grant_type=password"]["user"] = {}
        with self.assertRaises(ValueError):
            StorageSession(env, api).access_token()

    def test_edge_recovery_material_is_a_nonempty_source_bundle(self):
        class EdgeAPI:
            def open(self, request, timeout):
                self.assert_request(request)
                return Response(b'--vsv\r\nContent-Disposition: form-data; name="index"; filename="index.ts"'
                                b'\r\n\r\nexport {};\r\n--vsv--\r\n',
                                {"Content-Type": "multipart/form-data; boundary=vsv"})

            @staticmethod
            def assert_request(request):
                assert request.full_url == MANAGEMENT + "/functions/vsv-api/body"
                assert request.get_header("Accept") == "multipart/form-data"
                assert request.get_method() == "GET"

        data, content_type = read_edge_source(EdgeAPI(), "fixture")
        self.assertIn(b"export {};", data)
        self.assertEqual(content_type, "multipart/form-data; boundary=vsv")

    def test_pages_preparation_changes_only_the_production_trigger(self):
        class PagesAPI(FakeAPI):
            def open(self, request, timeout):
                if request.get_method() == "PATCH":
                    patch = json.loads(request.data)
                    self.test.assertEqual(set(patch), {"source"})
                    self.test.assertEqual(patch["source"]["config"]["preview_deployment_setting"], "custom")
                    self.test.assertFalse(patch["source"]["config"]["production_deployments_enabled"])
                    self.payloads["/pages/projects/vsv"]["result"]["source"] = patch["source"]
                return super().open(request, timeout)

        api = PagesAPI()
        api.test = self
        api.payloads["/pages/projects/vsv"]["result"]["source"] = {"type": "github", "config": {
            "owner": "kdelaval37-pixel", "repo_name": "VSV", "production_branch": "main",
            "production_deployments_enabled": True, "preview_deployment_setting": "custom"}}
        env = {**ENV, "VSV_PRODUCTION_CLOUDFLARE_API_TOKEN": "fixture-write"}
        prepare_pages(env, api)
        prepare_pages(env, api)
        self.assertEqual([request.get_method() for request in api.calls], ["GET", "PATCH", "GET", "GET"])

    def test_storage_bootstrap_binds_only_the_verified_auth_identity(self):
        api = FakeAPI()
        endpoint = "/auth/v1/token?grant_type=password"
        identity = "12345678-1234-4234-8234-123456789abc"
        api.payloads[endpoint] = {
            "user": {"app_metadata": {"vsv_storage_backup": True}, "id": identity, "email": "x@example.invalid"},
            "access_token": "fixture.token.claim", "expires_in": 600,
        }
        env = {"PATH": "/bin", "VSV_SUPABASE_PUBLISHABLE_KEY": "sb_publishable_fixture",
               "VSV_BACKUP_STORAGE_EMAIL": "x@example.invalid", "VSV_BACKUP_STORAGE_PASSWORD": "fixture",
               "VSV_PRODUCTION_DATABASE_URL": "postgresql://postgres:fiction@db.invalid:5432/postgres"}
        with patch("production_backup_configuration.subprocess.run") as sql:
            prepare_storage_access(env, api)
            self.assertIn(identity.encode(), sql.call_args.kwargs["input"])
            self.assertNotIn(env["VSV_BACKUP_STORAGE_EMAIL"].encode(), sql.call_args.kwargs["input"])
        api.payloads[endpoint]["user"]["email"] = "incorrect@example.invalid"
        with patch("production_backup_configuration.subprocess.run") as sql:
            with self.assertRaises(ValueError):
                prepare_storage_access(env, api)
            sql.assert_not_called()


if __name__ == "__main__":
    unittest.main()
