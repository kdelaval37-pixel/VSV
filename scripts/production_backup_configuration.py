"""Collect allowlisted production settings. Never log an API payload or a credential."""
import contextlib
import datetime
from email import policy
from email.parser import BytesParser
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import time
from urllib.error import HTTPError
from urllib.parse import unquote, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

PROJECT = "zbbxhhtqcyryabfftbvq"
SITE = "https://vsv-byl.pages.dev/"
SUPABASE = f"https://{PROJECT}.supabase.co"
MANAGEMENT = f"https://api.supabase.com/v1/projects/{PROJECT}"
SECTIONS = ("auth", "storage", "edge", "cloudflare", "secretRecovery")


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def require(condition):
    if not condition:
        raise ValueError("Contrôle de configuration refusé")


def request_json(opener, url, headers, payload=None, method=None):
    body = json.dumps(payload).encode() if payload is not None else None
    with contextlib.closing(opener.open(Request(url, headers=headers, data=body, method=method),
                                        timeout=20)) as response:
        data = response.read(8 * 1024 * 1024 + 1)
        require(len(data) <= 8 * 1024 * 1024)
        return json.loads(data)


def pick(mapping, fields):
    return {key: mapping[key] for key in fields.split() if key in mapping}


def auth_settings(value):
    require(isinstance(value, dict) and "site_url" in value and "uri_allow_list" in value)
    redirects = value["uri_allow_list"]
    require(redirects is None or isinstance(redirects, str))
    return {
        "siteUrl": value["site_url"],
        "redirectUrls": [url.strip() for url in (redirects or "").split(",") if url.strip()],
        "settings": pick(value, "disable_signup jwt_exp mailer_autoconfirm mailer_otp_exp mailer_otp_length "
                         "mailer_secure_email_change_enabled password_min_length password_required_characters "
                         "security_captcha_enabled security_captcha_provider refresh_token_rotation_enabled "
                         "external_anonymous_users_enabled mfa_totp_enroll_enabled mfa_totp_verify_enabled "
                         "saml_enabled custom_oauth_enabled security_manual_linking_enabled"),
        "providers": {key: setting for key, setting in value.items()
                      if re.fullmatch(r"external_[a-z0-9_]+_enabled", key) and isinstance(setting, bool)},
        "smtp": {"custom": bool(value.get("smtp_host")), **pick(value, "smtp_host smtp_port "
                 "smtp_admin_email smtp_sender_name smtp_max_frequency")},
    }


def storage_settings(value):
    require(type(value.get("fileSizeLimit")) is int)
    features = value.get("features") or {}
    return {
        "fileSizeLimit": value["fileSizeLimit"],
        "migrationVersion": value.get("migrationVersion"),
        "capabilities": pick(value.get("capabilities") or {}, "list_v2 iceberg_catalog object_versioning"),
        "features": {key: pick(features[key], "enabled maxNamespaces maxTables maxCatalogs maxBuckets maxIndexes")
                     for key in ("imageTransformation", "s3Protocol", "purgeCache", "icebergCatalog", "vectorBuckets")
                     if key in features},
    }


def bucket_list(value):
    require(isinstance(value, list) and all(
        isinstance(bucket.get("id"), str) and isinstance(bucket.get("name"), str)
        and isinstance(bucket.get("public"), bool) for bucket in value))
    require(len({bucket["id"] for bucket in value}) == len(value))
    return sorted((pick(bucket, "id name public") for bucket in value), key=lambda bucket: bucket["id"])


def edge_settings(value):
    require(value.get("slug") == "vsv-api" and type(value.get("version")) is int
            and isinstance(value.get("verify_jwt"), bool))
    return {**pick(value, "id slug name version status verify_jwt entrypoint_path import_map import_map_path "
                          "ezbr_sha256 updated_at"),
            "sourceRepository": "kdelaval37-pixel/VSV", "sourcePath": "supabase/functions/vsv-api",
            "sourceDownloadEndpoint": f"{MANAGEMENT}/functions/vsv-api/body"}


def read_edge_source(opener, token):
    headers = {"Authorization": f"Bearer {token}", "Accept": "multipart/form-data"}
    with contextlib.closing(opener.open(Request(f"{MANAGEMENT}/functions/vsv-api/body", headers=headers),
                                        timeout=30)) as response:
        content_type = response.headers.get("Content-Type", "")
        require(content_type.startswith("multipart/form-data;") and not re.search(r"[\r\n]", content_type))
        body = response.read(32 * 1024 * 1024 + 1)
        require(0 < len(body) <= 32 * 1024 * 1024)
    message = BytesParser(policy=policy.default).parsebytes(
        f"Content-Type: {content_type}\r\nMIME-Version: 1.0\r\n\r\n".encode("ascii") + body)
    require(message.is_multipart() and not message.defects and any(
        part.get_filename() and part.get_payload(decode=True) for part in message.iter_parts()))
    return body, content_type


def cloudflare_settings(value):
    project = value["result"]
    require(value.get("success") is True and project.get("name") == "vsv"
            and project.get("subdomain") == "vsv-byl.pages.dev" and project.get("production_branch") == "main")
    source = project.get("source")
    source_config = (source or {}).get("config") or {}
    require("source" in project and (source is None or (
        source.get("type") == "github" and source_config.get("owner") == "kdelaval37-pixel"
        and source_config.get("repo_name") == "VSV"
        and isinstance(source_config.get("production_deployments_enabled"), bool))))
    deployment = project.get("canonical_deployment") or {}
    require(isinstance(deployment.get("id"), str) and bool(re.fullmatch(r"[a-f0-9-]{36}", deployment["id"])))
    configs = project.get("deployment_configs") or {}
    return {
        **pick(project, "name subdomain domains production_branch"),
        "build": pick(project.get("build_config") or {}, "build_command destination_dir root_dir build_caching"),
        "source": None if source is None else {"type": source["type"], **pick(source_config,
            "owner repo_name production_branch deployments_enabled production_deployments_enabled preview_deployment_setting "
            "preview_branch_includes preview_branch_excludes pr_comments_enabled")},
        "deployment": pick(deployment, "id url environment created_on"),
        "deployments": {target: {
            **pick(config, "compatibility_date compatibility_flags always_use_latest_compatibility_date "
                           "fail_open usage_model"),
            "environmentVariables": {name: (entry or {}).get("type")
                                     for name, entry in (config.get("env_vars") or {}).items()},
            "bindings": {key: sorted(config[key]) for key in ("kv_namespaces", "d1_databases",
                         "r2_buckets", "services", "durable_object_namespaces") if isinstance(config.get(key), dict)},
        } for target, config in configs.items() if target in ("production", "preview") and isinstance(config, dict)},
    }


def recovery_references(auth):
    entries = [
        {"item": "Clé privée age", "location": "Appareil et coffre chiffrés du propriétaire de l’archive."},
        {"item": "Jetons de déploiement, accès PostgreSQL, compte Storage de sauvegarde",
         "location": "Coffre de l’exploitant. Renouveler et reporter dans GitHub → VSV-PRODUCTION."},
        {"item": "JWT et clés API du projet", "location": "Supabase → Settings → API Keys / JWT Keys. "
         "Les clés gérées non exportables doivent être recréées et les clients reconfigurés si le projet est perdu."},
        {"item": "Secrets Edge et connecteurs existants", "location": "Coffre associé à Supabase → Edge Functions → Secrets. "
         "Conserver notamment VSV_CONNECTOR_ENCRYPTION_KEY, VSV_GOOGLE_CLIENT_SECRET et VSV_PAHEKO_AUTHORIZATION "
         "si configurés. Chercher les valeurs d’origine chez Google ou Paheko en cas de rotation."},
        {"item": "Valeurs des variables et secrets Pages", "location": "Coffre associé à Cloudflare → Workers & Pages "
         "→ vsv → Settings → Variables and Secrets. Les noms et types accessibles figurent dans l’inventaire."},
    ]
    if auth["smtp"]["custom"]:
        entries.append({"item": "Identifiant et mot de passe SMTP", "location": "Coffre du compte SMTP ou console du "
                        "fournisseur d’envoi. Paramètres de référence dans Supabase → Authentication → SMTP Settings."})
    if any(enabled for name, enabled in auth["providers"].items()
           if name not in ("external_email_enabled", "external_email_magic_link_disabled")):
        entries.append({"item": "Identifiants des fournisseurs Auth externes et clés de signature privées",
                        "location": "Console du fournisseur d’identité et coffre associé à Supabase → Authentication."})
    return {"valuesArchived": False, "references": entries}


def collect_configuration(env, preflight=False, opener=None):
    opener = opener or build_opener(NoRedirect())
    supabase = env.get("VSV_BACKUP_SUPABASE_ACCESS_TOKEN")
    if preflight and not supabase:
        supabase = env.get("VSV_PRODUCTION_SUPABASE_ACCESS_TOKEN")
    account = env.get("CLOUDFLARE_ACCOUNT_ID", "")
    cloudflare = env.get("VSV_BACKUP_CLOUDFLARE_API_TOKEN") or env.get("VSV_PRODUCTION_CLOUDFLARE_API_TOKEN")
    valid_account = re.fullmatch(r"[a-f0-9]{32}", account, re.I)
    requests = [
        ("Supabase Auth", supabase, f"{MANAGEMENT}/config/auth", auth_settings),
        ("Supabase réglages Storage", supabase, f"{MANAGEMENT}/config/storage", storage_settings),
        ("Supabase buckets", supabase, f"{MANAGEMENT}/storage/buckets", bucket_list),
        ("Supabase Edge vsv-api", supabase, f"{MANAGEMENT}/functions/vsv-api", edge_settings),
        ("Cloudflare Pages vsv", cloudflare if valid_account else None,
         f"https://api.cloudflare.com/client/v4/accounts/{account}/pages/projects/vsv", cloudflare_settings),
    ]
    values = []
    outcomes = {}
    for label, token, url, select in requests:
        try:
            if not token:
                raise ValueError("missing")
            values.append(select(request_json(opener, url, {"Authorization": f"Bearer {token}",
                                                           "Accept": "application/json"})))
            outcomes[label] = "OK"
        except HTTPError as error:
            error.close()
            outcomes[label] = f"HTTP {int(error.code)}"
        except Exception:
            outcomes[label] = "absent, réponse invalide ou cible inaccessible"
    if any(result != "OK" for result in outcomes.values()):
        return None, outcomes
    auth, storage, buckets, edge, pages = values
    return {"project": PROJECT, "capturedAt": datetime.datetime.now(datetime.timezone.utc).isoformat(),
            "auth": auth, "storage": {"projectSettings": storage, "buckets": buckets},
            "edge": edge, "cloudflare": pages, "secretRecovery": recovery_references(auth)}, outcomes


def prepare_pages(env, opener):
    account = env["CLOUDFLARE_ACCOUNT_ID"]
    token = env["VSV_PRODUCTION_CLOUDFLARE_API_TOKEN"]
    require(bool(re.fullmatch(r"[a-f0-9]{32}", account, re.I)) and bool(token))
    url = f"https://api.cloudflare.com/client/v4/accounts/{account}/pages/projects/vsv"
    headers = {"Authorization": f"Bearer {token}", "Content-Type": "application/json"}
    before = cloudflare_settings(request_json(opener, url, headers))
    source = before["source"]
    if source is None or source["production_deployments_enabled"] is False:
        return
    config = {key: value for key, value in source.items() if key not in ("type", "deployments_enabled")}
    config["production_deployments_enabled"] = False
    result = request_json(opener, url, headers, {"source": {"type": "github", "config": config}}, method="PATCH")
    require(result.get("success") is True)
    after = cloudflare_settings(request_json(opener, url, headers))
    require(after["source"]["production_deployments_enabled"] is False)
    require(after["deployment"]["id"] == before["deployment"]["id"]
            and after["build"] == before["build"] and after.get("domains") == before.get("domains"))
    require(all(after["source"].get(key) == value for key, value in source.items()
                if key not in ("production_deployments_enabled", "deployments_enabled")))


class StorageSession:
    """Obtain short-lived Storage credentials from a dedicated Auth identity."""
    def __init__(self, env, opener):
        self.opener = opener
        self.publishable = env["VSV_SUPABASE_PUBLISHABLE_KEY"]
        self.credentials = {"email": env["VSV_BACKUP_STORAGE_EMAIL"], "password": env["VSV_BACKUP_STORAGE_PASSWORD"]}
        require(re.fullmatch(r"sb_publishable_[A-Za-z0-9_-]+", self.publishable) and all(self.credentials.values()))
        self.expires = 0
        self.token = None
        self.user = None

    def sign_in(self):
        return request_json(self.opener, f"{SUPABASE}/auth/v1/token?grant_type=password",
                            {"apikey": self.publishable, "Content-Type": "application/json"}, self.credentials)

    def access_token(self):
        if time.monotonic() + 90 >= self.expires:
            session = self.sign_in()
            is_backup = (session.get("user", {}).get("app_metadata", {}).get("vsv_storage_backup") is True)
            require(is_backup and re.fullmatch(r"[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+",
                                             session["access_token"]) and type(session.get("expires_in")) is int
                    and session["expires_in"] > 90)
            self.token = session["access_token"]
            self.user = session["user"]
            self.expires = time.monotonic() + session["expires_in"]
        return self.token


def storage_identity(storage, actor):
    require(actor.get("email", "").casefold() == storage.credentials["email"].casefold())
    identity = actor.get("id", "")
    require(bool(re.fullmatch(r"[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}", identity)))
    return identity


def storage_psql(env, statement, capture=False):
    database = urlsplit(env["VSV_PRODUCTION_DATABASE_URL"])
    return subprocess.run(["psql", "-XqAt", "-w", "-v", "ON_ERROR_STOP=1"],
                   input=statement.encode(), check=True, timeout=60,
                   stdout=subprocess.PIPE if capture else subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                   env={"PATH": env["PATH"], "PGHOST": database.hostname, "PGPORT": str(database.port),
                        "PGUSER": database.username, "PGPASSWORD": unquote(database.password),
                        "PGDATABASE": "postgres", "PGSSLMODE": "require", "PGCONNECT_TIMEOUT": "10"}).stdout


def prepare_storage_access(env, opener):
    storage = StorageSession(env, opener)
    identity = storage_identity(storage, storage.sign_in()["user"])
    template = Path(__file__).with_name("production-storage-backup-access.sql").read_text(encoding="utf-8")
    marker = "REMPLACER_PAR_UUID_DU_COMPTE_DE_SAUVEGARDE"
    require(template.count(marker) == 1)
    storage_psql(env, template.replace(marker, identity))
    storage.access_token()


def verify_storage_scope(env, storage):
    # Use the Auth-issued identity with the database role used by the Storage API.
    # Validate the effective SELECT and the restrictive write rules without trying a write.
    identity = storage_identity(storage, storage.user)
    statement = r"""
begin isolation level repeatable read read only;
set local search_path = '';
set local statement_timeout = '30s';
do $scope$
declare
  target uuid := 'VSV_BACKUP_IDENTITY';
  total bigint;
  visible bigint;
  denies constant text := '(NOT ( SELECT public.vsv_storage_backup_reader() AS vsv_storage_backup_reader))';
begin
  if (select count(*) from auth.users where raw_app_meta_data->'vsv_storage_backup'='true'::jsonb) <> 1
    or exists(select 1 from public.vsv_access where user_id=target) then
    raise exception 'Identité non dédiée';
  end if;
  if (select count(*) from pg_catalog.pg_policies
      where schemaname='storage' and tablename='objects' and permissive='RESTRICTIVE'
        and roles @> array['authenticated']::name[] and (
          (policyname='vsv_backup_insert_guard' and cmd='INSERT' and with_check=denies) or
          (policyname='vsv_backup_update_guard' and cmd='UPDATE' and qual=denies and with_check=denies) or
          (policyname='vsv_backup_delete_guard' and cmd='DELETE' and qual=denies)
        )) <> 3 then
    raise exception 'Politiques de refus différentes';
  end if;
  select count(*) into total from storage.objects where bucket_id in ('vsv-private','vsv-private-admin');
  perform set_config('request.jwt.claim.sub', target::text, true);
  perform set_config('request.jwt.claims', jsonb_build_object(
    'sub',target,'role','authenticated','app_metadata',jsonb_build_object('vsv_storage_backup',true))::text, true);
  set local role authenticated;
  if current_user <> 'authenticated' or not public.vsv_storage_backup_reader()
      or not row_security_active('storage.objects') or public.vsv_active() or public.vsv_admin() then
    raise exception 'Droits effectifs inattendus';
  end if;
  select count(*) into visible from storage.objects where bucket_id in ('vsv-private','vsv-private-admin');
  if visible <> total or exists(select 1 from storage.objects where bucket_id not in ('vsv-private','vsv-private-admin')) then
    raise exception 'Périmètre de lecture différent';
  end if;
end
$scope$;
commit;
"""
    storage_psql(env, statement.replace("VSV_BACKUP_IDENTITY", identity))


if __name__ == "__main__":
    if sys.argv[1:] == ["prepare-storage"]:
        try:
            prepare_storage_access(os.environ, build_opener(NoRedirect()))
        except Exception:
            print("Compte Storage dédié ou modification des droits refusés.")
            raise SystemExit(1) from None
        print("Identité Storage dédiée qualifiée. Aucune migration applicative exécutée.")
        raise SystemExit(0)
    if sys.argv[1:] == ["prepare-pages"]:
        try:
            prepare_pages(os.environ, build_opener(NoRedirect()))
        except HTTPError as error:
            error.close()
            print(f"Réglage Cloudflare : HTTP {int(error.code)}. Contrôler vsv avant toute fusion.")
            raise SystemExit(1) from None
        except Exception:
            print("Réglage Pages refusé ou non vérifiable. Contrôler la configuration de vsv avant toute fusion.")
            raise SystemExit(1) from None
        print("Déclenchement automatique de production désactivé pour vsv. Déploiement canonique intact.")
        raise SystemExit(0)
    if sys.argv[1:]:
        raise SystemExit(2)
    configuration, statuses = collect_configuration(os.environ, preflight=True)
    for name, status in statuses.items():
        print(f"{name} : {status}")
    edge_ok = False
    if statuses["Supabase Edge vsv-api"] == "OK":
        try:
            token = os.environ.get("VSV_BACKUP_SUPABASE_ACCESS_TOKEN") or os.environ["VSV_PRODUCTION_SUPABASE_ACCESS_TOKEN"]
            read_edge_source(build_opener(NoRedirect()), token)
            edge_ok = True
        except HTTPError as error:
            error.close()
            print(f"Supabase source Edge : HTTP {int(error.code)}")
        except Exception:
            print("Supabase source Edge : format ou accès invalide")
    if edge_ok:
        print("Supabase source Edge : OK")
    pages_ready = False
    if configuration:
        source = configuration["cloudflare"]["source"]
        pages_ready = source is None or source["production_deployments_enabled"] is False
        print(f"Publication automatique Cloudflare : {'désactivée' if pages_ready else 'active'}")
    if "VSV_BACKUP_STORAGE_EMAIL" in os.environ and all(os.environ.get(key) for key in
                                                       ("VSV_BACKUP_STORAGE_EMAIL", "VSV_BACKUP_STORAGE_PASSWORD")):
        try:
            storage = StorageSession(os.environ, build_opener(NoRedirect()))
            storage.access_token()
            verify_storage_scope(os.environ, storage)
        except Exception:
            print("Identité Storage : connexion ou autorisation dédiée refusée")
            raise SystemExit(1) from None
        print("Identité Storage : lecture des deux buckets, écritures bloquées, aucun accès VSV")
    else:
        print("Identité Storage : réglages absents")
        raise SystemExit(1)
    if not pages_ready or not edge_ok:
        raise SystemExit(1)
