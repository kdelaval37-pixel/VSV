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

export function checkProductionReceipt(raw,tree,now=Date.now()){
  let receipt;
  try{receipt=JSON.parse(raw);}catch{throw Error('Attestation de sauvegarde absente ou invalide.');}
  const captured=Date.parse(receipt?.capturedAt),verified=Date.parse(receipt?.verifiedAt);
  if(receipt?.project!==productionProject||receipt.tree!==tree||
    !Number.isFinite(captured)||!Number.isFinite(verified)||captured>verified||verified>now||now-captured>86400000||
    !/^[A-Za-z0-9._-]{8,100}$/.test(receipt.privateBackupId||'')||
    !/^[a-f0-9]{64}$/.test(receipt.manifestSha256||'')||
    !['application','auth','storageObjects','configuration'].every(key=>receipt.coverage?.[key]===true)||
    receipt.integrityVerified!==true||receipt.isolatedRestoreVerified!==true)
    throw Error('Attestation de sauvegarde incomplète, périmée ou destinée à une autre livraison.');
}

if(process.argv[2]==='verify'){
  productionTarget(process.env);
  checkProductionDatabase(process.env.VSV_PRODUCTION_DATABASE_URL);
  checkProductionReceipt(process.env.VSV_PRODUCTION_BACKUP_RECEIPT,
    execFileSync('git',['rev-parse','HEAD^{tree}'],{encoding:'utf8'}).trim());
  console.log('Cibles de production et attestation de sauvegarde contrôlées.');
}
