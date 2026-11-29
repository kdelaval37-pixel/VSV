// Préparation locale seulement : aucune connexion, migration ou publication automatique.
import {readFile,readdir,writeFile,mkdir} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {upgradeSql} from './prepare-global.mjs';
const target='zbbxhhtqcyryabfftbvq';
export async function upgradeProductionSql(){
const identity=(await readFile('supabase/migrations/202610210002_member_identity.sql','utf8')).replace(/^\s*(begin|commit);\s*$/gmi,'');
let sql=await upgradeSql();
sql=sql.replace('-- VSV-TEST UNIQUEMENT : grgvwyedfrxnwhgdqpoj. Vérifier la cible dans Supabase avant exécution.',`-- VSV OFFICIEL UNIQUEMENT : ${target}. Vérifier le projet dans Supabase avant exécution.`);
sql=sql.replace('begin;\n',()=>`begin;\n-- Socle réseau et convocations déjà installés ; aucune copie de VSV-TEST.\ndo $identity$ begin\nif to_regclass('public.vsv_references') is null then raise exception 'Socle VSV absent : arrêter.';end if;\nif to_regclass('public.vsv_members_external_id_live_unique') is not null and to_regprocedure('public.vsv_protect_member_identity()') is not null and exists(select 1 from pg_trigger where tgname='vsv_member_identity_guard' and tgrelid='public.vsv_references'::regclass and not tgisinternal) then\n raise notice 'Protection membres déjà installée';\nelsif to_regprocedure('public.vsv_paheko_id(text)') is not null or to_regclass('public.vsv_members_external_id_live_unique') is not null then\n raise exception 'Protection membres partiellement installée : arrêter et examiner.';\nelse execute $identity_body$${identity}$identity_body$;end if;end $identity$;\n`);
sql=sql.replace('Ne pas exécuter sur une base vierge ou la production.','Socle incomplet : arrêter.');
// Préserver littéralement les corps SQL : une chaîne de remplacement interpréterait les dollars.
const migrated=['202610210002_member_identity.sql','202610230001_hub.sql','202610230002_rsvp.sql','202610230003_private_library.sql','202610230004_mail_queue.sql','202610230005_oauth.sql','202610230006_presence.sql','202611270001_association.sql','202611270002_portal.sql','202611270003_proposal_author.sql','202611270004_association_account.sql','202611290001_ag_access.sql','202611290002_publication_late_voters.sql','202611290003_vote_duration_board.sql','202611290004_notification_dismissal.sql'];
const baseline=['202610200001_shared_vsv.sql','202610210001_notices.sql'];
const unknown=(await readdir('supabase/migrations')).filter(file=>file.endsWith('.sql')&&!baseline.includes(file)&&!migrated.includes(file));
if(unknown.length)throw Error('Migrations sans contrôle de livraison : '+unknown.join(', '));
for(const file of migrated){
 const body=(await readFile('supabase/migrations/'+file,'utf8')).replace(/^\s*(begin|commit);\s*$/gmi,'');
 if(!sql.includes(body))throw Error('Corps SQL altéré pendant la préparation : '+file+'. Aucun fichier écrit.');
}
const checks=await readFile('scripts/production-preservation.sql','utf8');
sql=sql.replace('begin;\n',()=> 'begin isolation level repeatable read;\n'+checks+
  '\ncreate temporary table vsv_before on commit drop as select * from pg_temp.vsv_release_fingerprints();\n');
sql=sql.replace('commit;\n',()=>`do $verify$ begin
  if exists (
    select * from pg_temp.vsv_before
    except select * from pg_temp.vsv_release_fingerprints()
  ) then raise exception 'Écart détecté dans les données préexistantes. Transaction annulée.'; end if;
end $verify$;
commit;
`);
return sql;
}
if(process.argv[1]?.endsWith('prepare-production.mjs')){
if(process.env.VSV_BUILD_TARGET!=='production')throw Error('Définissez VSV_BUILD_TARGET=production.');
if(execFileSync('git',['status','--porcelain','--untracked-files=no'],{encoding:'utf8'}).trim())throw Error('Code suivi modifié : utilisez le commit de livraison.');
const sql=await upgradeProductionSql();
await mkdir('release',{recursive:true});await writeFile('release/vsv-production-mise-a-jour.sql',sql);
await writeFile('release/production-manifest.json',JSON.stringify({target,site:'https://vsv-byl.pages.dev/',commit:execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim(),sqlSha256:createHash('sha256').update(sql).digest('hex')},null,2));
console.log('SQL préparé : release/vsv-production-mise-a-jour.sql. Aucune migration ni publication effectuée.');
}
