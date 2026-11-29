import test from 'node:test';
import assert from 'node:assert/strict';
import {notice,agendaItem,validateNotice,duplicateNotice,delayCheck,noticeDiff} from '../src/notices-model.js';
import {linkedDocument,applyNotice} from '../src/notice-links.js';
import {validatePv,resolution} from '../src/pv-model.js';
import {preparationChecks,pvVoteResult} from '../src/pv-rules.js';
import {validateMeeting,unresolvedNotes} from '../src/meeting-model.js';
import {noticeDocument} from '../src/notice-document.js';
import {meetingDocument} from '../src/meeting-document.js';
import {pvDocument} from '../src/pv-document.js';
import {decodeBackup,encodeBackup,mergeBackup} from '../src/backup.js';
import {fixture,memoryServer,A,B,ADMIN,OUT} from './helpers/shared-fixture.js';
import {key,materialize,difference} from '../src/shared/records.js';
const sample=(kind='convocations')=>({...notice(kind),title:'Assemblée fictive — été & solidarité',date:'2026-06-16',plannedSendDate:'2026-06-01',agenda:[agendaItem('Accueil & objectifs')]});
test('délais civils : absent, non confirmé, limites exactes et prévisionnel',()=>{const n=sample();assert.equal(delayCheck(n,'AGO').state,'pass');Object.assign(n.rules.AGO,{verified:true,reason:'Référence fictive pour le test'});let c=delayCheck(n,'AGO');assert.equal(c.state,'pass');assert.equal(c.calculated,15);assert.equal(c.latest,'2026-06-01');assert.equal(c.provisional,true);n.actualSendDate='2026-06-02';assert.equal(delayCheck(n,'AGO').state,'fail');assert.equal(delayCheck(n,'AGO').provisional,false);n.actualSendDate='';n.plannedSendDate='';assert.equal(delayCheck(n,'AGO').state,'pending');n.date='2026-02-30';assert.throws(()=>validateNotice(n));});
test('seconde convocation : origine, constat et chronologie requis',()=>{const n=sample();n.convocation='second';assert.equal(delayCheck(n,'AGO').state,'pending');Object.assign(n.rules.secondAGO,{verified:true,reason:'Référence fictive',origin:'first'});n.firstDate='2026-06-09';n.plannedSendDate='2026-06-09';n.firstQuorum=true;assert.equal(delayCheck(n,'AGO').state,'pending');n.firstDate='2026-06-10';n.plannedSendDate='2026-06-10';assert.equal(delayCheck(n,'AGO').state,'fail');n.firstDate='2026-06-17';assert.equal(delayCheck(n,'AGO').state,'fail');});
test('mixte : contrôles séparés et votes rattachés à chaque partie',()=>{const n=sample();n.type='MIXTE';n.agenda.push(agendaItem('Statuts','AGE'));Object.assign(n.rules.AGO,{verified:true,reason:'Fictif'});assert.equal(delayCheck(n,'AGO').state,'pass');n.rules.mixedConfirmed=true;n.rules.mixedReason='Fictif';assert.equal(delayCheck(n,'AGO').state,'pass');assert.equal(delayCheck(n,'AGE').state,'pass');const d=linkedDocument(n);validatePv(d);d.partData={AGO:{memberTotal:'81',presentCount:'21'},AGE:{memberTotal:'81',presentCount:'27'}};const checks=preparationChecks(d);assert.deepEqual(checks.parts.map(p=>p.quorum.required),[21,27]);for(const p of d.agenda){const r=resolution(d,p.part);Object.assign(r,{text:'Résolution fictive',eligible:'3',for:'2',against:'1',abstain:'0',blank:'0',invalid:'0'});p.resolutions.push(r);assert.equal(r.rule.majority,p.part==='AGO'?'simple':'two-thirds');assert.match(pvVoteResult(d,r).outcome,/Adoptée/);}validatePv(d);assert.match(pvDocument(d),/mixte/);assert.match(pvDocument(d),/Partie AGE/);d.agenda[1].resolutions[0].rule.assemblyType='AGO';assert.throws(()=>validatePv(d));});
test('liens : instantané indépendant, actualisation explicite sans doublons ni perte de notes',()=>{const n=sample();const d=linkedDocument(n);d.agenda[0].discussion='Notes conservées';n.agenda[0].description='Nouvelle présentation';n.actualSendDate='2026-06-01';assert.equal(d.noticeDate,'');assert.equal(d.source.snapshot.agenda[0].description,'');assert.ok(noticeDiff(d.source.snapshot,n).length);applyNotice(d,n);applyNotice(d,n);assert.equal(d.agenda.length,1);assert.equal(d.agenda[0].discussion,'Notes conservées');assert.equal(d.agenda[0].presentation,'Nouvelle présentation');assert.equal(d.noticeDate,'2026-06-01');n.agenda=[];applyNotice(d,n);assert.equal(d.agenda.length,1);assert.equal(d.agenda[0].origin,'session');});
test('invités distincts des présents, descriptions fidèles, report sans perte',()=>{const n=sample('invitations');n.participants=[{id:'member-a',name:'Personne fictive'}];n.agenda[0].description='Présentation annoncée';const m=linkedDocument(n);validateMeeting(m);assert.equal(m.present.length,0);assert.equal(m.excused.length,0);assert.equal(m.invited.length,1);assert.equal(m.agenda[0].description,'Présentation annoncée');m.agenda[0].status='Reporté';m.agenda[0].discussion='Notes conservées';assert.equal(unresolvedNotes(m).length,1);m.agenda[0].includeNotes=true;assert.match(meetingDocument(m),/Présentation annoncée/);assert.match(meetingDocument(m),/Notes conservées/);});
test('duplication efface dates et envoi ; PDF ne change aucune donnée',()=>{const n=sample();n.actualSendDate='2026-06-01';n.status='Envoyé';const copy=duplicateNotice(n);assert.notEqual(copy.id,n.id);assert.notEqual(copy.agenda[0].id,n.agenda[0].id);assert.equal(copy.date,'');assert.equal(copy.actualSendDate,'');assert.equal(copy.status,'Brouillon');const original=JSON.stringify(n);assert.match(noticeDocument(n),/Délai de convocation respecté/);assert.equal(JSON.stringify(n),original);assert.throws(()=>validateNotice({...copy,status:'Envoyé'}));});
test('V11 et anciennes sauvegardes : conservation des deux outils et des sources',()=>{const data={...fixture(),convocations:[sample()],invitations:[sample('invitations')]};data.pvs=[linkedDocument(data.convocations[0])];const decoded=decodeBackup(encodeBackup(data));assert.equal(decoded.convocations.length,1);assert.equal(decoded.pvs[0].source.id,data.convocations[0].id);const old=decodeBackup(encodeBackup(fixture()));assert.equal(mergeBackup(data,old).invitations.length,1);assert.equal(decodeBackup(encodeBackup({projects:[],meetings:[],pvs:[],convocations:[],invitations:[]})).convocations.length,0);});
test('API : création A, reprise B, conflit préservé et visiteur non autorisé',async()=>{for(const kind of ['convocations','invitations']){const s=memoryServer();s.db.canEditAg=async actor=>[A,B].includes(actor);const snap=(await s.call(A,{action:'snapshot'})).body,base=materialize(snap.rows),next=structuredClone(base);next[kind].push(sample(kind));const changes=difference(base,next,new Map(snap.rows.map(r=>[key(r),r.version])));const call=()=>({action:'mutate',id:crypto.randomUUID(),commands:[],changes});assert.equal((await s.call(A,call())).status,200);assert.equal(s.data[kind][0].title,next[kind][0].title);assert.equal((await s.call(B,{action:'snapshot'})).status,200);assert.equal((await s.call(B,call())).status,409);assert.equal((await s.call(OUT,{action:'snapshot'})).status,403);}});
test('API AG : lecture adhérent et refus des écritures par appel direct',async()=>{
 const s=memoryServer();
 const n={...sample(),status:'Envoyé',actualSendDate:'2026-06-01'};
 const p={...linkedDocument(n),status:'Finalisé'};
 for(const [kind,doc] of [['convocations',n],['pvs',p]]){
  const change={table:'vsv_documents',kind,id:doc.id,payload:doc,expected:0,deleted:false};
  const send=(actor,row)=>s.call(actor,{action:'mutate',id:crypto.randomUUID(),actor:ADMIN,changes:[row],commands:[]});
  let denied=await send(A,change);
  assert.equal(denied.status,403);
  assert.equal(denied.body.code,'FORBIDDEN');
  assert.equal((await send(ADMIN,change)).status,200);
  const visible=(await s.call(A,{action:'snapshot'})).body;
  assert.equal(visible.access.canEditAg,false);
  assert.ok(visible.rows.some(row=>row.id===doc.id));
  denied=await send(A,{...change,expected:1,payload:{...doc,title:'Modification interdite'}});
  assert.equal(denied.status,403);
  denied=await send(A,{...change,expected:1,deleted:true});
  assert.equal(denied.status,403);
  assert.deepEqual(s.data[kind].find(row=>row.id===doc.id).agenda,doc.agenda);
  assert.equal(s.data[kind].find(row=>row.id===doc.id).title,doc.title);
 }
 delete s.db.canEditAg;
 assert.equal((await s.call(ADMIN,{action:'snapshot'})).body.access.canEditAg,false);
});

test('délai vérifié transféré au PV ; anciens paramètres conservés sans remplacer les 15 jours',()=>{const n=sample();n.rules.AGO={verified:false,days:'20',origin:'first',reason:''};const old=JSON.stringify(n.rules);n.actualSendDate='2026-06-02';const d=linkedDocument(n);assert.equal(preparationChecks(d).notice.state,'fail');n.actualSendDate='2026-06-01';applyNotice(d,n);assert.equal(preparationChecks(d).notice.state,'pass');assert.equal(JSON.stringify(n.rules),old);});

test('restauration de copies : lien vers la copie de convocation, original intact',()=>{const n=sample(),d={...fixture(),convocations:[n],invitations:[],pvs:[linkedDocument(n)]};const m=mergeBackup(d,d);assert.notEqual(m.convocations[0].id,m.convocations[1].id);assert.equal(m.pvs[0].source.id,m.convocations[0].id);assert.equal(m.pvs[1].source.id,m.convocations[1].id);assert.equal(m.pvs[1].source.snapshot.id,m.convocations[1].id);});
