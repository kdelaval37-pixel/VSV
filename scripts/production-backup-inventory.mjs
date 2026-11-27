import { spawnSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { checkProductionDatabase, productionProject, productionSite } from './production-release.mjs';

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

async function readConfiguration(url, token, selectFields) {
  if (!token) return { status: 'Jeton indisponible' };
  try {
    const response = await fetch(url, {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
      redirect: 'error',
      signal: AbortSignal.timeout(20_000),
    });
    if (!response.ok) return { status: `HTTP ${response.status}` };
    return { status: 'Vérifié', ...selectFields(await response.json()) };
  } catch {
    return { status: 'Réponse indisponible ou cible inattendue' };
  }
}

function authSummary(config) {
  if (typeof config.site_url !== 'string') throw Error();
  const providers = ['email', 'phone', 'google', 'github', 'azure', 'apple', 'facebook', 'saml'];
  return {
    officialSite: config.site_url.replace(/\/$/, '') === productionSite.replace(/\/$/, ''),
    redirectCount: typeof config.uri_allow_list === 'string' ? config.uri_allow_list.split(',').filter(value => value.trim()).length : null,
    jwtLifetimeSeconds: Number.isInteger(config.jwt_exp) ? config.jwt_exp : null,
    enabledProviders: providers.filter(provider => config[`external_${provider}_enabled`] === true),
    smtpConfigured: Boolean(config.smtp_host),
  };
}

function edgeSummary(config) {
  if (config.slug !== 'vsv-api') throw Error();
  return {
    slug: config.slug,
    version: Number.isInteger(config.version) ? config.version : null,
    active: config.status === 'ACTIVE',
    verifyJwt: typeof config.verify_jwt === 'boolean' ? config.verify_jwt : null,
  };
}

function cloudflareSummary({ result }) {
  if (result?.name !== 'vsv' || result.subdomain !== new URL(productionSite).hostname) throw Error();
  const config = result.source?.config;
  const autoDeploy = config?.production_deployments_enabled;
  const deployment = result.canonical_deployment?.id;
  return {
    project: 'vsv',
    site: productionSite,
    main: result.production_branch === 'main',
    githubRepository: config?.owner === 'kdelaval37-pixel' && config.repo_name === 'VSV',
    autoDeploy: typeof autoDeploy === 'boolean' ? autoDeploy : null,
    deployment: typeof deployment === 'string' && /^[a-f0-9-]{36}$/i.test(deployment) ? deployment : null,
  };
}

const env = process.env;
const accountId = env.CLOUDFLARE_ACCOUNT_ID || '';
const managementApi = `https://api.supabase.com/v1/projects/${productionProject}`;
const [auth, edge, cloudflare] = await Promise.all([
  readConfiguration(`${managementApi}/config/auth`, env.VSV_PRODUCTION_SUPABASE_ACCESS_TOKEN, authSummary),
  readConfiguration(`${managementApi}/functions/vsv-api`, env.VSV_PRODUCTION_SUPABASE_ACCESS_TOKEN, edgeSummary),
  /^[a-f0-9]{32}$/i.test(accountId)
    ? readConfiguration(`https://api.cloudflare.com/client/v4/accounts/${accountId}/pages/projects/vsv`, env.VSV_PRODUCTION_CLOUDFLARE_API_TOKEN, cloudflareSummary)
    : { status: 'Compte Cloudflare indisponible' },
]);
const storage = inventoryStorage(env.VSV_PRODUCTION_DATABASE_URL);
const report = { project: productionProject, storage, auth, edge, cloudflare };
console.log(`VSV_INVENTORY ${JSON.stringify(report)}`);
if (env.GITHUB_STEP_SUMMARY) {
  appendFileSync(env.GITHUB_STEP_SUMMARY, `## Inventaire VSV en lecture seule\n\n\`\`\`json\n${JSON.stringify(report, null, 2)}\n\`\`\`\n`);
}
if (storage.status !== 'Vérifié') process.exitCode = 1;
