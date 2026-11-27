import { spawnSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { checkProductionDatabase } from './production-release.mjs';

// Keep identifiers of objects, other buckets and database errors out of Actions logs.
const storageQuery = `
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL row_security = off;
SET LOCAL statement_timeout = '45s';
WITH objects AS (
  SELECT bucket_id, count(*) AS objects,
    count(*) FILTER (WHERE coalesce(trim(both '"' FROM metadata->>'eTag'), '') = ''
      OR coalesce(metadata->>'size', '') !~ '^[0-9]+$') AS invalid_metadata,
    count(*) FILTER (WHERE name ~ '(^|/)([.]{1,2})?(/|$)') AS invalid_path
  FROM storage.objects GROUP BY bucket_id
), buckets AS (
  SELECT b.id, b.public, o.objects, o.invalid_metadata, o.invalid_path
  FROM storage.buckets b FULL JOIN objects o ON o.bucket_id = b.id
)
SELECT json_build_object(
  'knownBuckets', coalesce((SELECT json_agg(json_build_object(
    'bucket', id, 'public', public, 'objects', coalesce(objects, 0),
    'invalidMetadata', coalesce(invalid_metadata, 0), 'invalidPaths', coalesce(invalid_path, 0)) ORDER BY id)
    FROM buckets WHERE id IN ('vsv-private', 'vsv-private-admin')), '[]'::json),
  'otherBuckets', (SELECT count(*) FROM buckets WHERE id NOT IN ('vsv-private', 'vsv-private-admin')),
  'otherObjects', (SELECT coalesce(sum(objects), 0) FROM buckets WHERE id NOT IN ('vsv-private', 'vsv-private-admin')),
  'orphanObjects', (SELECT coalesce(sum(objects), 0) FROM buckets WHERE id IS NULL),
  'totalObjects', (SELECT count(*) FROM storage.objects),
  'authenticatedReadPolicies', (SELECT count(*) FROM pg_policies
    WHERE schemaname = 'storage' AND tablename = 'objects' AND cmd IN ('ALL', 'SELECT')
      AND roles && ARRAY['authenticated', 'public']::name[])
);
COMMIT;`;

function inventoryStorage(databaseUrl) {
  try {
    checkProductionDatabase(databaseUrl);
    const database = new URL(databaseUrl);
    const result = spawnSync('psql', ['-XqAt', '-w', '-v', 'ON_ERROR_STOP=1'], {
      input: storageQuery,
      encoding: 'utf8',
      timeout: 60_000,
      env: {
        PATH: process.env.PATH,
        PGDATABASE: 'postgres',
        PGHOST: database.hostname,
        PGPORT: database.port,
        PGUSER: database.username,
        PGPASSWORD: decodeURIComponent(database.password),
        PGSSLMODE: 'require',
        PGCONNECT_TIMEOUT: '10',
      },
    });
    if (result.status !== 0) return { status: 'Lecture SQL impossible' };
    return { status: 'Vérifié', ...JSON.parse(result.stdout) };
  } catch {
    return { status: 'Configuration SQL ou résultat invalide' };
  }
}

const storage = inventoryStorage(process.env.VSV_PRODUCTION_DATABASE_URL);
const compatible = storage.status === 'Vérifié' && storage.otherObjects === 0 && storage.orphanObjects === 0
  && storage.knownBuckets.length === 2
  && storage.knownBuckets.every(bucket => !bucket.public && bucket.invalidMetadata === 0 && bucket.invalidPaths === 0);
const status = compatible ? 'OK' : 'Inventaire SQL incomplet ou fichiers hors périmètre de lecture';
console.log(`PostgreSQL et périmètre Storage : ${status}`);
if (process.env.GITHUB_STEP_SUMMARY) {
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, `- PostgreSQL et périmètre Storage : ${status}\n`);
}
if (!compatible) process.exitCode = 1;
