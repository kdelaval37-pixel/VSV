import test from 'node:test';
import assert from 'node:assert/strict';
import {memoryServer,A,B} from './helpers/shared-fixture.js';

test('association : auteur pris dans Auth, contrôle des pièces jointes à la frontière API',async()=>{
  const fixture=memoryServer();
  const calls=[];
  fixture.db.association=async(actor,input)=>{
    calls.push({actor,input});
    return {ok:true};
  };
  const file=(bytes,mime)=>({action:'association',op:'attach',request:crypto.randomUUID(),
    mime,base64:Buffer.from(bytes).toString('base64')});
  assert.equal((await fixture.call(A,file('%PDF-1.4','image/png'))).status,200);
  assert.equal(calls[0].actor,A);
  assert.equal(calls[0].input.mime,'application/pdf');
  assert.equal((await fixture.call(A,file('<svg/>','image/png'))).status,400);
  const png=Buffer.alloc(225001);
  Buffer.from([137,80,78,71,13,10,26,10]).copy(png);
  assert.equal((await fixture.call(A,file(png,'image/png'))).status,400);
  assert.equal((await fixture.call(A,{action:'association',op:'vote',actor:B})).status,200);
  assert.equal(calls[1].actor,A);
  assert.equal(calls.length,2);
});

test('association : un refus d’opération est distinct de la suspension de compte',async()=>{
  const fixture=memoryServer();
  fixture.db.association=async()=>{throw Object.assign(Error('Vote fermé ou compte non habilité.'),{code:'42501'});};
  const request={action:'association',op:'vote'};
  const forbidden=await fixture.call(A,request);
  assert.equal(forbidden.status,403);
  assert.equal(forbidden.body.code,'FORBIDDEN');
  fixture.users.get(A).active=false;
  const suspended=await fixture.call(A,request);
  assert.equal(suspended.status,403);
  assert.equal(suspended.body.code,undefined);
});

test('connexion et apparence : seul le compte authentifié peut lier ou changer sa préférence',async()=>{
  const fixture=memoryServer(),links=[],colors=[];
  fixture.db.linkVerifiedMember=async actor=>links.push(actor);
  fixture.db.setPersonalColor=async(actor,color)=>colors.push([actor,color]);
  assert.equal((await fixture.call(A,{action:'snapshot',linkMember:true,actor:B,email:'usurpation@example.invalid'})).status,200);
  assert.deepEqual(links,[A]);
  assert.equal((await fixture.call(A,{action:'personal-color',actor:B,color:'invalid'})).status,400);
  assert.equal((await fixture.call(A,{action:'personal-color',actor:B,color:'#112233'})).status,200);
  assert.equal((await fixture.call(A,{action:'personal-color',actor:B,color:null})).status,200);
  assert.deepEqual(colors,[[A,'#112233'],[A,null]]);
  fixture.users.get(A).active=false;
  assert.equal((await fixture.call(A,{action:'snapshot',linkMember:true})).status,403);
  assert.deepEqual(links,[A]);
});

test('le serveur refuse les sauvegardes associatives nominatives et l’ancien export partiel',async()=>{
  const fixture=memoryServer();
  fixture.db.association=async()=>({ballots:['secret']});
  for(const op of ['backup','summary-backup']){
    const result=await fixture.call(A,{action:'association',op});
    assert.equal(result.status,403);
    assert.equal(result.body.ballots,undefined);
  }
});

test('invitations groupées : aperçu stable, suspension, doublons et résultat individuel',async()=>{
  const fixture=memoryServer();
  fixture.db.invitationAccounts=async()=>[{email:'suspendu@example.invalid',active:false}];
  const {ADMIN}=await import('./helpers/shared-fixture.js');
  const recipients=['test@example.invalid','suspendu@example.invalid','TEST@example.invalid','invalide'].map(email=>({email}));
  const preview=await fixture.call(ADMIN,{action:'invite-preview',recipients});
  assert.deepEqual(preview.body.rows.map(r=>r.state),['prêt','suspendu','doublon','invalide']);
  assert.equal((await fixture.call(A,{action:'invite-preview',recipients})).status,403);
  assert.equal((await fixture.call(ADMIN,{action:'invite-batch',recipients,confirmed:true,expected:[]})).status,400);
  const sent=await fixture.call(ADMIN,{action:'invite-batch',recipients,confirmed:true,expected:preview.body.rows});
  assert.deepEqual(sent.body.rows.map(r=>r.state),['envoyé','suspendu','doublon','invalide']);
  assert.equal(fixture.invitations,1);
});

test('demande publique : réponse identique et envoi manuel par défaut',async()=>{
  const fixture=memoryServer();
  const calls=[];
  fixture.db.requestInvitation=async(...args)=>{calls.push(args);return false;};
  const known=await fixture.call(null,{action:'request-invitation',email:' TEST@example.invalid '});
  const invalid=await fixture.call(null,{action:'request-invitation',email:'invalide'});
  assert.equal(known.status,202);
  assert.deepEqual(known.body,invalid.body);
  assert.deepEqual(calls,[['test@example.invalid',false]]);
  assert.equal(fixture.invitations,0);
});
