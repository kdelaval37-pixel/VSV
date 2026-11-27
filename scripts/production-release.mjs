import {PROD_BACKEND} from '../src/shared/connector-target.js';
import {execFileSync} from 'node:child_process';

export const productionProject='zbbxhhtqcyryabfftbvq';
export const productionSite='https://vsv-byl.pages.dev/';
export function productionTarget(env){
  if(env.VSV_BUILD_TARGET!=='production'||env.VSV_SUPABASE_URL!==PROD_BACKEND||
    env.VSV_SITE_URL!==productionSite||!/^sb_publishable_[A-Za-z0-9_-]+$/.test(env.VSV_SUPABASE_PUBLISHABLE_KEY||''))
    throw Error('Configuration publique VSV-PRODUCTION invalide.');
  return {url:PROD_BACKEND,redirect:productionSite,key:env.VSV_SUPABASE_PUBLISHABLE_KEY};
}

export function checkProductionDatabase(value){
  try{
    const u=new URL(value);
    const ssl=u.searchParams.getAll('sslmode');
    if(!['postgres:','postgresql:'].includes(u.protocol)||!u.password||u.port!=='5432'||
      u.pathname!=='/postgres'||u.hash||ssl.length>1||
      [...u.searchParams.keys()].some(key=>key!=='sslmode')||ssl.some(mode=>mode!=='require'))throw Error();
    const direct=u.hostname===`db.${productionProject}.supabase.co`&&u.username==='postgres';
    const pooler=/^aws-[0-9]+-[a-z0-9-]+\.pooler\.supabase\.com$/.test(u.hostname)&&u.username===`postgres.${productionProject}`;
    if(!direct&&!pooler)throw Error();
  }catch{throw Error('Connexion PostgreSQL différente de VSV-PRODUCTION.');}
}

const testSite = 'https://vsv-test.pages.dev/version.json';
const testRef = 'refs/remotes/origin/feature/fonctions-associatives-votes';

export function checkValidatedTest(sha, requestedVersion, served) {
  if (!/^[a-f0-9]{40}$/.test(sha || '') ||
    !/^[a-f0-9]{10}-[a-f0-9]{10}$/.test(requestedVersion || '') ||
    served?.target !== 'VSV-TEST' || served.id !== requestedVersion ||
    served.commit !== sha.slice(0, 10) || !requestedVersion.startsWith(sha.slice(0, 10) + '-'))
    throw Error('Le commit et la version demandés doivent correspondre exactement à VSV-TEST.');
}

async function checkCandidate(env) {
  const sha = env.VSV_VALIDATED_TEST_SHA;
  checkValidatedTest(sha, env.VSV_VALIDATED_TEST_VERSION, {
    target: 'VSV-TEST', id: env.VSV_VALIDATED_TEST_VERSION, commit: sha?.slice(0, 10),
  });
  const response = await fetch(testSite, {
    redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw Error('VSV-TEST est inaccessible.');
  checkValidatedTest(sha, env.VSV_VALIDATED_TEST_VERSION, await response.json());
  try {
    const git = (...args) => execFileSync('git', args, { stdio: 'ignore' });
    git('merge-base', '--is-ancestor', sha, testRef);
    git('merge-base', '--is-ancestor', sha, 'HEAD');
    git('diff', '--quiet', sha, 'HEAD', '--', '.',
      ':(exclude).github', ':(exclude)docs', ':(exclude)tests', ':(exclude)release', ':(exclude)README.md',
      ':(exclude)scripts/backup-production.py', ':(exclude)scripts/production_backup_configuration.py',
      ':(exclude)scripts/production-backup-inventory.mjs', ':(exclude)scripts/production-release.mjs',
      ':(exclude)scripts/production-storage-backup-access.sql', ':(exclude)scripts/production-preservation.sql',
      ':(exclude)scripts/prepare-production.mjs');
  } catch {
    throw Error('La branche de production ne contient pas exactement le code candidat testé. Réunir les branches sur TEST, puis valider cette version.');
  }
  console.log('Version VSV-TEST, ascendance Git et code candidat contrôlés.');
}

export function checkRecoveryRecipient(expected, verified) {
  if (!/^age1[02-9ac-hj-np-z]{58}$/.test(expected || '') || expected !== verified)
    throw Error('La clé age de récupération doit être qualifiée par le propriétaire avant la publication.');
}

const operation = process.argv[2];
if (['candidate', 'backup-target', 'database-target'].includes(operation)) {
  try {
    if (operation === 'candidate') {
      await checkCandidate(process.env);
    } else {
      productionTarget(process.env);
      checkProductionDatabase(process.env.VSV_PRODUCTION_DATABASE_URL);
      if (operation === 'backup-target')
        checkRecoveryRecipient(process.env.VSV_BACKUP_AGE_RECIPIENT, process.env.VSV_BACKUP_AGE_VERIFIED_RECIPIENT);
    }
  } catch (error) {
    const message = error instanceof Error && error.message.startsWith('fetch ')
      ? 'Contrôle de VSV-TEST impossible.' : error.message;
    console.error(message);
    process.exitCode = 1;
  }
}
