"""Read-only production export, encrypted destination and offline recovery rehearsal."""
import contextlib
import datetime
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tarfile
import tempfile
import time
import uuid

import boto3
from botocore.config import Config
import psycopg2
from psycopg2 import sql

PROJECT = "zbbxhhtqcyryabfftbvq"
SCHEMAS = ("public", "auth", "storage")
CONFIG_SECTIONS = ("auth", "storage", "edge", "cloudflare", "secretRecovery")
SUMMARY = Path(os.environ.get("GITHUB_STEP_SUMMARY", "/dev/null"))


def require(condition):
    if not condition:
        raise ValueError("Contrôle de sauvegarde refusé")


@contextlib.contextmanager
def stage(name):
    try:
        yield
    except Exception:
        # Exceptions from SDKs can contain object names, errors with data, or connection details.
        raise SystemExit(f"Échec — {name}. Aucun détail sensible dans le journal.") from None
    print(f"Vérifié — {name}", flush=True)


def utc_now():
    return datetime.datetime.now(datetime.timezone.utc).isoformat()


def write_json(path, value):
    path.write_text(json.dumps(value, ensure_ascii=False, indent=2), encoding="utf-8")


def file_hash(path):
    with path.open("rb") as handle:
        return hashlib.file_digest(handle, "sha256").hexdigest()


def command(args, stdin=None, capture=False):
    return subprocess.run(args, stdin=stdin, stdout=subprocess.PIPE if capture else subprocess.DEVNULL,
                          stderr=subprocess.DEVNULL, check=True).stdout


class HashWriter:
    def __init__(self):
        self.digest = hashlib.sha256()

    def write(self, data):
        self.digest.update(data.encode("utf-8") if isinstance(data, str) else data)


def relation_query(schema, table):
    return sql.SQL('COPY (SELECT to_jsonb(t)::text FROM {}.{} t '
                   'ORDER BY to_jsonb(t)::text COLLATE "C") TO STDOUT').format(
                       sql.Identifier(schema), sql.Identifier(table))


def export_database(root):
    uri = os.environ["VSV_PRODUCTION_DATABASE_URL"]
    with contextlib.closing(psycopg2.connect(uri, sslmode="require", connect_timeout=15)) as connection:
        connection.set_session(readonly=True, isolation_level="REPEATABLE READ")
        with connection.cursor() as cur:
            cur.execute("SET LOCAL TIME ZONE 'UTC'; SET LOCAL row_security=off")
            require(170000 <= connection.server_version < 180000)
            cur.execute("SELECT pg_export_snapshot()")
            snapshot = cur.fetchone()[0]
            captured_at = utc_now()
            command(["/usr/lib/postgresql/17/bin/pg_dump", "--format=custom", "--no-password",
                     "--schema=public", "--schema=auth", "--schema=storage", f"--snapshot={snapshot}",
                     "--file", str(root / "database.dump"), "--dbname", uri])
            cur.execute("""SELECT n.nspname,c.relname FROM pg_class c
              JOIN pg_namespace n ON n.oid=c.relnamespace
              WHERE n.nspname IN %s AND c.relkind IN ('r','p')
              ORDER BY n.nspname,c.relname""", (SCHEMAS,))
            relations = []
            for schema, table in cur.fetchall():
                sink = HashWriter()
                cur.copy_expert(relation_query(schema, table).as_string(connection), sink)
                relations.append({"schema": schema, "table": table, "sha256": sink.digest.hexdigest()})
            found = {(r["schema"], r["table"]) for r in relations}
            require({("public", "vsv_documents"), ("public", "vsv_operations"),
                     ("auth", "users"), ("auth", "identities"),
                     ("storage", "buckets"), ("storage", "objects")} <= found)
            cur.execute("SELECT rolname FROM pg_roles WHERE rolname<>'postgres' AND rolname !~ '^pg_' ORDER BY rolname")
            write_json(root / "roles.json", [row[0] for row in cur.fetchall()])
            cur.execute("""SELECT bucket_id,name,metadata->>'eTag',metadata->>'size'
                           FROM storage.objects ORDER BY bucket_id,name""")
            objects = [{"bucket": row[0], "name": row[1], "etag": row[2],
                        "size": int(row[3])} for row in cur.fetchall()]
    write_json(root / "relations.json", relations)
    return captured_at, objects


def safe_object_id(item):
    return hashlib.sha256(json.dumps([item["bucket"], item["name"]]).encode()).hexdigest()


def copy_storage(root, inventory, source):
    (root / "objects").mkdir()
    for item in inventory:
        expected_tag = item["etag"]
        require(isinstance(expected_tag, str) and bool(expected_tag.strip('"')))
        target = root / "objects" / safe_object_id(item)
        response = source.get_object(Bucket=item["bucket"], Key=item["name"],
                                     IfMatch=f'"{expected_tag.strip(chr(34))}"')
        with contextlib.closing(response["Body"]) as body:
            require(response["ETag"].strip('"') == expected_tag.strip('"')
                    and response["ContentLength"] == item["size"])
            with target.open("xb") as output:
                shutil.copyfileobj(body, output)
        require(target.stat().st_size == item["size"])
        item["sha256"] = file_hash(target)
    write_json(root / "storage.json", inventory)


def validate_config(path):
    configuration = json.loads(path.read_text(encoding="utf-8"))
    require(configuration.get("project") == PROJECT)
    require(all(isinstance(configuration.get(key), dict) and configuration[key] for key in CONFIG_SECTIONS))


def verify_postgres(root):
    container = "vsv-backup-recovery-" + uuid.uuid4().hex
    command(["docker", "run", "--detach", "--network", "none", "--name", container,
             "-e", "POSTGRES_HOST_AUTH_METHOD=trust", "postgres:17-alpine"])
    executor = ["docker", "exec", "-i", container]
    psql = executor + ["psql", "-XqAt", "-v", "ON_ERROR_STOP=1", "-U", "postgres"]
    try:
        for _ in range(60):
            if subprocess.run(executor + ["pg_isready", "-h", "127.0.0.1", "-U", "postgres"],
                              stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL).returncode == 0:
                break
            time.sleep(1)
        else:
            raise RuntimeError("PostgreSQL isolé indisponible")
        command(psql + ["-c", "CREATE DATABASE vsv_recovery TEMPLATE template0"])
        # Policy definitions reference roles even when restoring without grants or owners.
        for role in json.loads((root / "roles.json").read_text()):
            identifier = '"' + role.replace('"', '""') + '"'
            command(psql + ["-c", f"CREATE ROLE {identifier} NOLOGIN"])
        # --clean handles the default public schema while allowing it to be created again.
        with (root / "database.dump").open("rb") as dump:
            command(executor + ["pg_restore", "-U", "postgres", "--dbname=vsv_recovery", "--exit-on-error",
                                "--no-owner", "--no-privileges", "--clean", "--if-exists"], stdin=dump)
        for relation in json.loads((root / "relations.json").read_text()):
            schema = '"' + relation["schema"].replace('"', '""') + '"'
            table = '"' + relation["table"].replace('"', '""') + '"'
            query = f'SET TIME ZONE \'UTC\'; COPY (SELECT to_jsonb(t)::text FROM {schema}.{table} t ORDER BY to_jsonb(t)::text COLLATE "C") TO STDOUT'
            with subprocess.Popen(psql + ["-d", "vsv_recovery", "-c", query], stdout=subprocess.PIPE,
                                  stderr=subprocess.DEVNULL) as restore:
                digest = hashlib.file_digest(restore.stdout, "sha256").hexdigest()
                require(restore.wait() == 0 and digest == relation["sha256"])
    finally:
        subprocess.run(["docker", "rm", "-f", container], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


def verify_storage(root):
    for item in json.loads((root / "storage.json").read_text()):
        path = root / "objects" / safe_object_id(item)
        require(path.stat().st_size == item["size"] and file_hash(path) == item["sha256"])


def main():
    with stage("coffre privé et configuration officielle"):
        run_id = os.environ["GITHUB_RUN_ID"] + "-" + os.environ["GITHUB_RUN_ATTEMPT"]
        require(bool(re.fullmatch(r"[0-9]+-[0-9]+", run_id)))
        bucket = os.environ["VSV_BACKUP_BUCKET"]
        owner = os.environ["VSV_BACKUP_AWS_ACCOUNT_ID"]
        kms = os.environ["VSV_BACKUP_KMS_KEY_ARN"]
        require(bool(re.fullmatch(r"[0-9]{12}", owner)))
        require(bool(re.fullmatch(rf"arn:aws:kms:[a-z0-9-]+:{owner}:key/[a-f0-9-]+", kms)))
        s3 = boto3.client("s3")
        args = {"ExpectedBucketOwner": owner}
        protection = s3.get_public_access_block(Bucket=bucket, **args)["PublicAccessBlockConfiguration"]
        require(all(protection.get(name) is True for name in
                    ("BlockPublicAcls", "IgnorePublicAcls", "BlockPublicPolicy", "RestrictPublicBuckets")))
        config_key = os.environ["VSV_BACKUP_CONFIG_KEY"]
        config_hash = os.environ["VSV_BACKUP_CONFIG_SHA256"]
        require(config_key.startswith("vsv-production/configuration/"))
        require(bool(re.fullmatch(r"[0-9a-f]{64}", config_hash)))
        metadata = s3.head_object(Bucket=bucket, Key=config_key, **args)
        require(metadata.get("ServerSideEncryption") == "aws:kms" and metadata.get("SSEKMSKeyId") == kms)
        source = boto3.client("s3", endpoint_url=f"https://{PROJECT}.storage.supabase.co/storage/v1/s3",
                              region_name=os.environ["VSV_BACKUP_STORAGE_REGION"],
                              aws_access_key_id=PROJECT, aws_secret_access_key=os.environ["VSV_BACKUP_STORAGE_ANON_KEY"],
                              aws_session_token=os.environ["VSV_BACKUP_STORAGE_SESSION_TOKEN"],
                              config=Config(signature_version="s3v4", s3={"addressing_style": "path"}))

    with tempfile.TemporaryDirectory(prefix="vsv-private-", dir=os.environ["RUNNER_TEMP"]) as directory:
        work = Path(directory)
        export = work / "export"
        export.mkdir()
        with stage("lecture de la configuration privée et contrôle de son empreinte"):
            config = export / "configuration.json"
            s3.download_file(bucket, config_key, str(config), ExtraArgs=args)
            require(file_hash(config) == config_hash)
            validate_config(config)
        with stage("instantané SQL en lecture seule des schémas public, auth et storage"):
            captured, inventory = export_database(export)
        with stage("copie et empreinte de chaque fichier Storage"):
            copy_storage(export, inventory, source)
        with stage("publication chiffrée uniquement dans le coffre privé et relecture intégrale"):
            write_json(export / "manifest.json", {
                "project": PROJECT, "capturedAt": captured, "tree": command(
                    ["git", "rev-parse", "HEAD^{tree}"], capture=True).decode().strip(),
                "files": {name: file_hash(export / name) for name in (
                    "database.dump", "relations.json", "roles.json", "configuration.json", "storage.json")},
            })
            archive = work / "backup.tar"
            with tarfile.open(archive, "w") as tar:
                for file in sorted(export.iterdir()):
                    tar.add(file, arcname=file.name)
            digest = file_hash(archive)
            object_key = f"vsv-production/backups/{run_id}.tar"
            s3.upload_file(str(archive), bucket, object_key, ExtraArgs={
                **args, "ServerSideEncryption": "aws:kms", "SSEKMSKeyId": kms, "Metadata": {"sha256": digest}})
            metadata = s3.head_object(Bucket=bucket, Key=object_key, **args)
            require(metadata.get("ServerSideEncryption") == "aws:kms" and metadata.get("SSEKMSKeyId") == kms
                    and metadata.get("Metadata", {}).get("sha256") == digest)
            reread = work / "reread.tar"
            s3.download_file(bucket, object_key, str(reread), ExtraArgs=args)
            require(file_hash(reread) == digest)
            shutil.rmtree(export)
            archive.unlink()
            recovered = work / "recovered"
            recovered.mkdir()
            with tarfile.open(reread) as tar:
                tar.extractall(recovered, filter="data")
            manifest = json.loads((recovered / "manifest.json").read_text())
            for name, sha in manifest["files"].items():
                require(file_hash(recovered / name) == sha)
        with stage("restauration PostgreSQL isolée et égalité des empreintes par table"):
            verify_postgres(recovered)
        with stage("récupération des octets Storage et lecture de la configuration archivée"):
            verify_storage(recovered)
            validate_config(recovered / "configuration.json")
        with SUMMARY.open("a", encoding="utf-8") as report:
            report.write("## Sauvegarde privée VSV vérifiée\n\n"
                         f"- Référence dans le coffre : {run_id}\n"
                         f"- Capture : {captured}\n"
                         f"- Contrôles terminés : {utc_now()}\n"
                         f"- SHA-256 du manifeste récupéré : {file_hash(recovered / 'manifest.json')}\n"
                         "- Base : restauration isolée de public, Auth et métadonnées Storage. Empreintes par table concordantes.\n"
                         "- Storage : octets relus et contrôlés sur tout l’inventaire SQL.\n"
                         "- Configuration fournie : intégrité et lisibilité vérifiées, services externes non réactivés.\n"
                         "- Propriétaires et privilèges : conservés dans le dump, non appliqués à l’instance isolée.\n")


if __name__ == "__main__":
    main()
