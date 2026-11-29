import {project} from '../model.js';
import {agWriteDenied,isAgDocument} from '../ag-access.js';
import {archiveRecords} from './connector-archive.js';
import {publicResponse,issueResponse} from './rsvp.js';
// Code serveur pur, testé avec un transport isolé ; aucun secret n’est inclus dans ce fichier.
import {execute,migrationChanges} from './engine.js';
import {materialize,key,apply} from './records.js';
import {validateCollection} from '../backup.js';
const allowedOrigin='https://vsv-byl.pages.dev';
import {hash,fileType} from './files.js';
export {hash,fileType} from './files.js';
const normalizeEmail=value=>String(value??'').trim().toLowerCase();
const validEmail=email=>email.length<=254&&/^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(email);
const publicInvitationMessage='Votre demande est prise en compte. Si elle est éligible, vous recevrez une invitation. L’administration traite les autres demandes.';
export function createApi({db,auth,storage,connectors,publicInvites,origins=[allowedOrigin],siteUrl=allowedOrigin}){
 if(!origins.includes(new URL(siteUrl).origin))throw Error('La redirection doit appartenir aux origines configurées.');
 return async function handle(req){const origin=req.headers.get('Origin');const headers={'Content-Type':'application/json','Cache-Control':'no-store','Vary':'Origin'};if(origin&&origins.includes(origin))Object.assign(headers,{'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Headers':'authorization, apikey, content-type, x-client-info','Access-Control-Allow-Methods':'POST, OPTIONS'});const answer=(status,body)=>new Response(status===204?null:JSON.stringify(body),{status,headers});if(origin&&!origins.includes(origin))return answer(403,{message:'Origine non autorisée.'});if(req.method==='OPTIONS')return answer(204,null);if(req.method==='GET'&&new URL(req.url).searchParams.get('route')==='google-oauth'&&connectors)return connectors.googleCallback(req);if(req.method!=='POST')return answer(405,{message:'POST requis.'});
 try{const requestText=await req.text();if(requestText.length>24_000_000)throw Error('Requête trop volumineuse.');const p=JSON.parse(requestText),action=p.action;
 if(['rsvp-view','rsvp-reply'].includes(action))return answer(200,await publicResponse(db,p));
 if(action==='request-invitation'){
  const email=normalizeEmail(p.email);
  if(!db.requestInvitation)return answer(503,{message:'Contactez l’administration pour demander une invitation.'});
  if(validEmail(email)){
   const auto=Boolean(origin&&publicInvites?.addresses?.has(email)&&publicInvites.schedule);
   const reserved=await db.requestInvitation(email,auto);
   if(reserved&&auto)publicInvites.schedule((async()=>{
    let id=null;
    try{id=(await auth.invite(email,siteUrl.replace(/\/$/,'')+'/'))?.id||null;}catch{}
    try{await db.finishPublicInvite(email,id);}catch{}
   })());
  }
  return answer(202,{message:publicInvitationMessage});
 }
 const token=req.headers.get('Authorization')?.replace(/^Bearer /,'');if(!token) return answer(401,{message:'Connexion requise.'});const user=await auth.user(token);if(!user?.id)return answer(401,{message:'Session expirée. Reconnectez-vous.'});let access=await db.access(user.id);if(!access&&db.acceptPublicInvite&&await db.acceptPublicInvite(user.id))access=await db.access(user.id);if(!access?.active)return answer(403,{message:access?'Votre accès VSV est suspendu.':'Ce compte ne possède pas d’accès VSV.'});const admin=()=>{if(!access.technical_admin)throw Object.assign(Error('Administration technique requise.'),{status:403});};
 const canEditAg=async()=>await db.canEditAg?.(user.id)===true;
 const requireAgEditor=async()=>{if(!await canEditAg())throw Object.assign(Error(agWriteDenied),{status:403,forbidden:true});};
 let skippedPersonal=0;const rawSnapshot=db.snapshot.bind(db);const snapshotFor=async()=>{const s=await rawSnapshot(user.id);return {...s,rows:s.rows.filter(r=>!(r.kind==='hub'&&r.payload?.type==='personal'&&r.id!=='prefs_'+user.id)&&!(r.kind==='hub'&&r.payload?.visibility==='administrateurs'&&!access.technical_admin))};};
 if(action==='personal-color'){
  if(p.color!==null&&(typeof p.color!=='string'||!/^#[0-9a-f]{6}$/i.test(p.color)))throw Error('Couleur hexadécimale invalide.');
  await db.setPersonalColor(user.id,p.color);
  return answer(200,await snapshotFor());
 }
 if(action==='association'){
  const {action:_,...input}=p;
  if(input.op==='summary-backup')return answer(403,{message:'Utilisez la sauvegarde dans Paramètres.'});
  if(input.op==='backup')admin();
  if(input.op==='attach'){
   if(typeof input.base64!=='string'||input.base64.length>6990508)throw Error('Fichier trop volumineux.');
   const bytes=Uint8Array.from(atob(input.base64),c=>c.charCodeAt(0));
   const [mime]=fileType(bytes);
   if(bytes.length>(mime.startsWith('image/')?225000:5242880))throw Error('Maximum : image 225 Ko, PDF 5 Mio.');
   input.mime=mime;
  }
  if(input.op==='prepare'){
   input.template={...project(),id:input.item,updatedAt:''};
  }
  try{
   const notificationsOnly=input.op==='notifications';
   const result=await db.association(user.id,notificationsOnly?{op:'list'}:input);
   if(db.associationActions&&(notificationsOnly||['profile','list'].includes(input.op)))result.actions=await db.associationActions(user.id);
   if(notificationsOnly)return answer(200,{actions:result.actions||[],notifications:result.notifications||[],board:result.board,admin:result.admin});
   return answer(200,result);
  }catch(error){
   if(error.code==='42501'&&error.message!=='Accès VSV refusé')error.forbidden=true;
   throw error;
  }
 }
 if(action==='rsvp-create'){
  if(p.kind==='convocations')await requireAgEditor();
  return answer(200,await issueResponse(db,user.id,p));
 }
 if(action==='rsvp-list'){
  const source=(await snapshotFor()).rows.find(r=>!r.deleted&&r.id===p.sourceId&&['convocations','invitations'].includes(r.kind));
  if(!source)throw Object.assign(Error('Accès à la gestion des réponses refusé.'),{status:403,forbidden:true});
  if(source.kind==='convocations')await requireAgEditor();
  return answer(200,{responses:await db.rsvpList(p.sourceId)});
 }
 if(action==='rsvp-revoke'){
  const response=await db.rsvpById(p.id);
  if(!response)throw Object.assign(Error('Accès à la gestion des réponses refusé.'),{status:403,forbidden:true});
  if(response.source_kind==='convocations')await requireAgEditor();
  await db.rsvpRevoke(p.id);return answer(200,{ok:true});
 }
 if(action==='snapshot'){
  if(p.linkMember===true&&db.linkVerifiedMember)await db.linkVerifiedMember(user.id);
  return answer(200,{...await snapshotFor(),access:{...access,canEditAg:await canEditAg()}});
 }
 if(action==='status'){const r=await db.request(p.id);if(r&&r.actor!==user.id)throw Object.assign(Error('Opération d’un autre compte.'),{status:403});return answer(200,{known:!!r,result:r?.result});}
 if(action==='connector-status')return answer(200,{...(await connectors?.status()||{gmail:{configured:false,message:'Non configuré'},paheko:{configured:false,message:'Non configuré'}}),canSend:!!(access.technical_admin||access.can_send_mail)});
 if(action==='paheko-preview'){admin();if(!connectors)throw Error('Connecteur non configuré.');return answer(200,await connectors.previewPaheko());}
 if(action==='gmail-connect'){admin();if(!connectors)throw Error('Connecteur non configuré.');return answer(200,await connectors.beginGoogle(user.id));}
 if(action==='gmail-test'){admin();if(!connectors)throw Error('Connecteur non configuré.');return answer(200,await connectors.testGmail());}
 if(action==='gmail-disconnect'){admin();if(!connectors)throw Error('Connecteur non configuré.');return answer(200,await connectors.disconnectGoogle());}
 if(action==='mail-retry'){if(!access.technical_admin&&!access.can_send_mail)throw Object.assign(Error('Droit d’envoi requis.'),{status:403});if(p.confirmed!==true||!connectors)throw Error('Confirmation requise.');return answer(200,await connectors.retry(user.id,p.id));}
 if(action==='mail-send'){if(!access.technical_admin&&!access.can_send_mail)throw Object.assign(Error('Droit d’envoi requis.'),{status:403});if(!connectors)throw Error('Gmail non configuré.');return answer(200,await connectors.send(user.id,p));}
 if(action==='export-extra'){admin();const responses=(await db.rsvpExport()).map(({link_token,token_hash,...rest})=>rest);return answer(200,{mailJobs:await db.mailExport(),responses});}
 if(action==='mail-history'){if(!access.technical_admin&&!access.can_send_mail)throw Object.assign(Error('Droit d’envoi requis.'),{status:403});return answer(200,{jobs:(await db.mailList(user.id,access.technical_admin)).map(j=>({id:j.id,state:j.state,results:j.results,error:j.error||''}))});}
 if(action==='mail-permission'){admin();if(typeof p.allowed!=='boolean')throw Error('Autorisation explicite requise.');await db.mailPermission(p.userId,p.allowed);return answer(200,{ok:true});}
 if(action==='diagnostics'){admin();const snapshot=await snapshotFor();return answer(200,{apiVersion:'hub-2026-10-23',backupVersion:12,revision:snapshot.revision,counts:snapshot.rows.filter(r=>!r.deleted).reduce((a,r)=>(a[r.kind]=(a[r.kind]||0)+1,a),{}),integrations:{gmail:'Non connecté — OAuth et autorisation d’envoi à configurer.',paheko:'Non connecté — URL, version et accès de test à fournir ; import CSV opérationnel.'}});}
 if(action==='set-technical-admin'){
  admin();
  if(p.confirmed!==true||typeof p.granted!=='boolean')throw Error('Confirmation explicite requise.');
  await db.setTechnicalAdmin(user.id,p.userId,p.granted,p.reason,p.id);
  return answer(200,{ok:true});
 }
 if(action==='review-invitation'){
  admin();await db.reviewInvitation(user.id,normalizeEmail(p.email));
  return answer(200,{ok:true});
 }
 if(action==='invite-preview'||action==='invite-batch'){
  admin();
  if(!Array.isArray(p.recipients)||p.recipients.length>30)throw Error('Choisissez au maximum 30 destinataires.');
  if(action==='invite-batch'&&p.confirmed!==true)throw Error('Confirmation explicite requise.');
  const [snapshot,invitations,accounts]=await Promise.all([snapshotFor(),db.invites(),db.invitationAccounts()]);
  const directory=snapshot.rows.filter(r=>r.kind==='members'&&!r.deleted&&r.payload&&!r.payload.archived);
  const rows=[];
  const seen=new Set();
  for(const recipient of p.recipients){
   const member=recipient.memberId?directory.find(m=>m.id===recipient.memberId):null;
   const email=normalizeEmail(recipient.memberId?member?.payload.email:recipient.email);
   const account=accounts.find(a=>normalizeEmail(a.email)===email);
   const prior=invitations.find(a=>normalizeEmail(a.email)===email);
   const state=!email?'absent':!validEmail(email)?'invalide':seen.has(email)?'doublon':
    directory.filter(m=>normalizeEmail(m.payload.email)===email).length>1?'adresse partagée':
    account?.active===false?'suspendu':prior?.state==='sent'?'déjà envoyé':
    prior?.state==='pending'?'à vérifier':account?'déjà présent':'prêt';
   if(email)seen.add(email);
   rows.push({email,state});
  }
  if(action==='invite-batch'){
   if(JSON.stringify(rows)!==JSON.stringify(p.expected))throw Error('Les destinataires ont changé. Refaites l’aperçu avant d’envoyer.');
   for(const row of rows){
    if(row.state!=='prêt')continue;
    const {email}=row;
    if(!await db.claimInvite(user.id,email)){row.state='en attente';continue;}
    let invited;
    try{
     invited=await auth.invite(email,siteUrl.replace(/\/$/,'')+'/');
     if(!invited?.id)throw Error();
     await db.addAccess(invited.id,email);
     await db.finishInvite(email,'sent');
     row.state='envoyé';
    }catch(error){
     row.state=!invited&&error.definite&&error.status>=400&&error.status<500&&error.status!==429?'échec':'à vérifier';
     if(row.state==='échec')await db.finishInvite(email,'failed');
    }
   }
  }
  return answer(200,{rows});
 }
 if(action==='access-list'){admin();return answer(200,{users:await db.accessList(),invitations:await db.invites(),requests:db.invitationRequests?await db.invitationRequests():[]});}
 if(action==='set-access'){admin();if(typeof p.active!=='boolean')throw Error('État requis.');await db.setAccess(user.id,p.userId,p.active);return answer(200,{ok:true});}
 if(action==='invite'){admin();if(db.invitationAccounts)throw Error('Utilisez l’aperçu et la confirmation des invitations.');const email=String(p.email||'').trim().toLowerCase();if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||email.length>254)throw Error('Adresse e-mail invalide.');if(!await db.claimInvite(user.id,email))throw Error('Invitation déjà envoyée ou en cours. Vérifiez la liste avant de recommencer.');try{const invited=await auth.invite(email,siteUrl.replace(/\/$/,'')+'/');if(!invited?.id)throw Error('Invitation non confirmée.');await db.addAccess(invited.id,email);await db.finishInvite(email,'sent');return answer(200,{ok:true});}catch{await db.finishInvite(email,'failed');throw Error('Invitation non confirmée. Consultez Authentication > Users avant une nouvelle tentative.');}}
 if(action==='upload'){if(p.confidential)admin();const bucket=p.confidential?'vsv-private-admin':'vsv-private';const raw=String(p.base64||'');if(raw.length>7_000_000)throw Error('Fichier trop volumineux.');let bytes;try{bytes=Uint8Array.from(atob(raw),c=>c.charCodeAt(0));}catch{throw Error('Fichier illisible.');}const [mime,ext]=fileType(bytes);if(!bytes.length||bytes.length>(mime.startsWith('image/')?225000:5242880))throw Error('Maximum : image 225 Ko, PDF 5 Mo.');const id=await hash(bytes),path=`${id}.${ext}`;await storage.upload(path,bytes,mime,bucket);await db.addFile({id,path,name:String(p.name||'Fichier').slice(0,150),mime,size:bytes.length,created_by:user.id},bucket);return answer(200,{id,path,mime,bucket});}
 if(action==='files'){if(p.confidential)admin();const bucket=p.confidential?'vsv-private-admin':'vsv-private';return answer(200,{files:(await db.files(bucket)).map(f=>({...f,bucket}))});}
 if(!['mutate','migrate-preview','migrate'].includes(action))throw Error('Action inconnue.');if(!/^[0-9a-f-]{36}$/i.test(p.id||''))throw Error('Identifiant de requête requis.');const fingerprint=await hash(JSON.stringify(p)),known=await db.request(p.id);if(known){if(known.actor!==user.id||known.fingerprint!==fingerprint)throw Error('Identifiant déjà utilisé pour une autre opération.');try{return answer(200,{result:known.result,...await snapshotFor()});}catch(e){e.uncertain=true;throw e;}}
 if(action.startsWith('migrate')){admin();p.data=archiveRecords(p.data);if(p.data.hub){skippedPersonal=p.data.hub.filter(r=>r.type==='personal'&&r.ownerId!==user.id).length;p.data.hub=p.data.hub.filter(r=>r.type!=='personal'||r.ownerId===user.id);}validateCollection(p.data);for(const f of p.data.sharedFiles||[]){const bytes=Uint8Array.from(atob(f.base64),c=>c.charCodeAt(0)),[mime,ext]=fileType(bytes);if(await hash(bytes)!==f.id||mime!==f.mime||f.path!==f.id+'.'+ext)throw Error('Le contenu d’un fichier ne correspond pas à sa référence.');}const done=await db.migration?.(await hash(JSON.stringify(p.data)));if(done)return answer(200,{result:{...done.report,imported:0,repeated:true},...await snapshotFor()});}
 for(let attempt=0;attempt<5;attempt++){
 const snapshot=await snapshotFor();let changes,result;
 if(action.startsWith('migrate')){const preview=migrationChanges(snapshot.rows,p.data);result={skippedPersonal,imported:preview.changes.length,identical:0,conflicts:preview.conflicts,counts:preview.changes.reduce((a,c)=>(a[c.kind]=(a[c.kind]||0)+1,a),{})};result.identical=(await import('./records.js')).flatten(p.data).length-result.imported-result.conflicts.length;
 if(action==='migrate-preview')return answer(200,{result});if(preview.conflicts.length)throw Error('Des identifiants existent avec un contenu différent. Aucun écrasement : examinez le rapport.');const merged=new Map(snapshot.rows.map(r=>[key(r),r]));for(const c of preview.changes)merged.set(key(c),c);validateCollection(materialize([...merged.values()]));changes=preview.changes;
 }else {const run=execute(snapshot.rows,p,user.id,access);changes=run.changes;result=run.result??p.resultHint??null;if(p.resultRef){const found=run.data[p.resultRef.kind]?.find?.(r=>r.id===p.resultRef.id)||run.data.repositories[p.resultRef.kind]?.find?.(r=>r.id===p.resultRef.id);if(found)result=found;}}
 if(changes.some(c=>c.table==='vsv_documents'&&isAgDocument(c.kind)))await requireAgEditor();
 try{const ack=await db.commit({actor:user.id,id:p.id,fingerprint,revision:snapshot.revision,changes,result,migration:action==='migrate'?await hash(JSON.stringify(p.data)):null});if(ack.duplicate){try{return answer(200,{result:ack.result,...await snapshotFor()});}catch(e){e.uncertain=true;throw e;}}return answer(200,{result:ack.result,rows:apply(snapshot.rows,changes),revision:snapshot.revision+1});}catch(e){if(e.message?.includes('RETRY_REVISION'))continue;if(!e.definite&&e.code!=='CONFLICT'&&!e.message?.includes('CONFLICT'))e.uncertain=true;throw e;}}
 throw Error('Des opérations simultanées sont en cours. Réessayez après vérification.');
 }catch(e){const forbidden=e.forbidden||e.code==='42501'&&e.message?.startsWith('Écriture des documents d’AG');const conflict=e.code==='CONFLICT'||e.message==='CONFLICT';return answer(e.uncertain?503:conflict?409:e.status||(e.code==='42501'?403:400),{code:e.uncertain?'UNCERTAIN':conflict?'CONFLICT':forbidden?'FORBIDDEN':undefined,message:e.uncertain?'Résultat réseau incertain. Ne créez pas une nouvelle opération : utilisez « Vérifier l’opération ».':conflict?'Cet élément a été modifié sur un autre appareil. Votre saisie est conservée.':e.message||'Opération refusée.',record:e.record,remote:e.remote});}
 };
}
