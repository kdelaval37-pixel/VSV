"""Read-only production export, offline recovery rehearsal and age encryption."""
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
from urllib.parse import quote
from urllib.request import Request, build_opener

import psycopg2
from psycopg2 import sql
from production_backup_configuration import (MANAGEMENT, NoRedirect, PROJECT, SECTIONS, StorageSession,
                                             collect_configuration, read_edge_source, request_json)

SCHEMAS = ("public", "auth", "storage")
CONFIG_SECTIONS = SECTIONS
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
            cur.execute("""SELECT id,name,public,file_size_limit,allowed_mime_types
                           FROM storage.buckets ORDER BY id""")
            buckets = [{"id": row[0], "name": row[1], "public": row[2],
                        "fileSizeLimit": row[3], "allowedMimeTypes": row[4]} for row in cur.fetchall()]
            cur.execute("""SELECT bucket_id,name,metadata->>'eTag',metadata->>'size'
                           FROM storage.objects ORDER BY bucket_id,name""")
            objects = [{"bucket": row[0], "name": row[1], "etag": row[2],
                        "size": int(row[3])} for row in cur.fetchall()]
    write_json(root / "relations.json", relations)
    return captured_at, objects, buckets


def safe_object_id(item):
    return hashlib.sha256(json.dumps([item["bucket"], item["name"]]).encode()).hexdigest()


def fetch_storage(item, opener, publishable, token):
    bucket = quote(item["bucket"], safe="")
    segments = item["name"].split("/")
    require(all(segment not in ("", ".", "..") for segment in segments))
    path = "/".join(quote(segment, safe="") for segment in segments)
    url = f"https://{PROJECT}.supabase.co/storage/v1/object/authenticated/{bucket}/{path}"
    request = Request(url, headers={
        "apikey": publishable, "Authorization": f"Bearer {token}",
        "If-Match": f'"{item["etag"].strip(chr(34))}"', "Accept-Encoding": "identity",
    }, method="GET")
    return opener.open(request, timeout=60)


def copy_storage(root, inventory, fetch):
    (root / "objects").mkdir()
    for item in inventory:
        expected_tag = item["etag"]
        require(isinstance(expected_tag, str) and bool(expected_tag.strip('"')))
        target = root / "objects" / safe_object_id(item)
        with contextlib.closing(fetch(item)) as response:
            require(response.status == 200 and (response.headers.get("ETag") or "").strip('"') == expected_tag.strip('"'))
            with target.open("xb") as output:
                shutil.copyfileobj(response, output)
        require(target.stat().st_size == item["size"])
        item["sha256"] = file_hash(target)
    write_json(root / "storage.json", inventory)


def validate_config(path):
    configuration = json.loads(path.read_text(encoding="utf-8"))
    require(configuration.get("project") == PROJECT)
    require(all(isinstance(configuration.get(key), dict) and configuration[key] for key in CONFIG_SECTIONS))
    require(configuration["secretRecovery"].get("valuesArchived") is False)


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


def pack_archive(root, archive):
    with tarfile.open(archive, "w") as tar:
        for file in sorted(root.iterdir()):
            tar.add(file, arcname=file.name)


def encrypt_and_recover(work, archive, recipient):
    # A disposable second identity allows the runner to test a round trip.
    # The owner's identity stays on the owner's device.
    identity = work / "rehearsal.agekey"
    command(["age-keygen", "-o", str(identity)])
    temporary_recipient = command(["age-keygen", "-y", str(identity)], capture=True).decode().strip()
    pending = work / "vsv-production.tar.age"
    command(["age", "-r", recipient, "-r", temporary_recipient, "-o", str(pending), str(archive)])
    reread = work / "rehearsal.tar"
    command(["age", "--decrypt", "-i", str(identity), "-o", str(reread), str(pending)])
    identity.unlink()
    require(file_hash(reread) == file_hash(archive))
    archive.unlink()
    recovered = work / "recovered"
    recovered.mkdir()
    with tarfile.open(reread) as tar:
        tar.extractall(recovered, filter="data")
    reread.unlink()
    return pending, recovered


def main():
    with stage("réglages de sauvegarde"):
        recipient = os.environ["VSV_BACKUP_AGE_RECIPIENT"]
        require(bool(re.fullmatch(r"age1[02-9ac-hj-np-z]{58}", recipient)))
        # Check the recipient's checksum before opening a connection to production.
        with open(os.devnull, "rb") as empty:
            command(["age", "-r", recipient], stdin=empty)
        opener = build_opener(NoRedirect())
        storage_session = StorageSession(os.environ, opener)
        storage_session.access_token()

    with tempfile.TemporaryDirectory(prefix="vsv-private-", dir=os.environ["RUNNER_TEMP"]) as directory:
        work = Path(directory)
        export = work / "export"
        export.mkdir()
        with stage("collecte privée des réglages officiels par API"):
            configuration, _ = collect_configuration(os.environ, opener=opener)
            require(configuration is not None)
            management_token = os.environ["VSV_BACKUP_SUPABASE_ACCESS_TOKEN"]
            source, content_type = read_edge_source(opener, management_token)
            edge_now = request_json(opener, f"{MANAGEMENT}/functions/vsv-api",
                                    {"Authorization": f"Bearer {management_token}", "Accept": "application/json"})
            edge = configuration["edge"]
            require(edge_now.get("version") == edge["version"] and edge_now.get("ezbr_sha256") == edge.get("ezbr_sha256"))
            edge["sourceArchive"] = {"file": "vsv-api.multipart", "contentType": content_type}
            (export / "vsv-api.multipart").write_bytes(source)
        with stage("instantané SQL en lecture seule des schémas public, auth et storage"):
            captured, inventory, buckets = export_database(export)
            require(configuration["storage"]["buckets"] == [
                {key: bucket[key] for key in ("id", "name", "public")} for bucket in buckets
            ])
            configuration["storage"]["buckets"] = buckets
            config = export / "configuration.json"
            write_json(config, configuration)
            validate_config(config)
        with stage("copie et empreinte de chaque fichier Storage"):
            copy_storage(export, inventory, lambda item: fetch_storage(
                item, opener, storage_session.publishable, storage_session.access_token()))
        with stage("chiffrement age et vérification par déchiffrement local"):
            write_json(export / "manifest.json", {
                "project": PROJECT, "capturedAt": captured, "tree": command(
                    ["git", "rev-parse", "HEAD^{tree}"], capture=True).decode().strip(),
                "files": {name: file_hash(export / name) for name in (
                    "database.dump", "relations.json", "roles.json", "configuration.json", "storage.json",
                    "vsv-api.multipart")},
            })
            archive = work / "backup.tar"
            pack_archive(export, archive)
            shutil.rmtree(export)
            pending, recovered = encrypt_and_recover(work, archive, recipient)
            manifest = json.loads((recovered / "manifest.json").read_text())
            for name, sha in manifest["files"].items():
                require(file_hash(recovered / name) == sha)
        with stage("restauration PostgreSQL isolée et égalité des empreintes par table"):
            verify_postgres(recovered)
        with stage("récupération des octets Storage et lecture de la configuration archivée"):
            verify_storage(recovered)
            validate_config(recovered / "configuration.json")
        with stage("mise à disposition du seul fichier chiffré"):
            destination = Path(os.environ["RUNNER_TEMP"]) / "vsv-encrypted-backup"
            destination.mkdir()
            encrypted = destination / "vsv-production.tar.age"
            pending.rename(encrypted)
        with SUMMARY.open("a", encoding="utf-8") as report:
            report.write("## Sauvegarde VSV chiffrée : contrôles du runner réussis\n\n"
                         f"- Capture : {captured}\n"
                         f"- Contrôles terminés : {utc_now()}\n"
                         f"- SHA-256 du fichier chiffré : `{file_hash(encrypted)}`\n"
                         f"- SHA-256 du manifeste récupéré : `{file_hash(recovered / 'manifest.json')}`\n"
                         "- Base : restauration isolée de public, Auth et métadonnées Storage. Empreintes par table concordantes.\n"
                         "- Storage : octets récupérés et contrôlés sur tout l’inventaire SQL.\n"
                         "- Configuration collectée par API : intégrité et lisibilité contrôlées. Valeurs des secrets exclues.\n"
                         "- Propriétaires et privilèges : conservés dans le dump, non appliqués à l’instance isolée.\n"
                         "- Étape propriétaire : télécharger, comparer le SHA-256 et déchiffrer avec sa clé.\n")


if __name__ == "__main__":
    main()
