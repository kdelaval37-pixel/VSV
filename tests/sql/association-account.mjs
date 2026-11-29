import assert from 'node:assert/strict';
import {A,B,ADMIN} from '../helpers/shared-fixture.js';
import {query,rpc,send,sqlString,json} from './local-postgres.mjs';

const accounts=Object.fromEntries(['unique','unverified','shared','conflict','suspended','removed','blank','missing','archived','deleted']
  .map(key=>[key,crypto.randomUUID()]));
const address=key=>key+'@example.invalid';
const accountRow=Object.entries(accounts).map(([key,id])=>{
  const email=key==='blank'?' ':address(key);
  return `(${sqlString(id)},${sqlString(email)},${key==='unverified'?'null':'now()'})`;
});
const fixtures=[['unique','unique'],['homonyme','autre'],['unverified','unverified'],['shared-a','shared'],
  ['shared-b','shared'],['suspended','suspended'],['removed','removed'],['archived','archived'],['deleted','deleted']];
await query(`insert into auth.users(id,email,email_confirmed_at) values ${accountRow.join(',')};
  insert into public.vsv_access(user_id,email,active) values ${Object.entries(accounts).filter(([key])=>key!=='removed')
    .map(([key,id])=>`(${sqlString(id)},${sqlString(address(key))},${key!=='suspended'})`).join(',')};
  insert into public.vsv_references(kind,id,payload,deleted) values ${fixtures.map(([id,key])=>
    `('members',${sqlString('followup-'+id)},${json({fullName:'Même homonyme',category:'Bureau',activity:'active',
      archived:key==='archived',email:key==='unique'?'\tUNIQUE@EXAMPLE.INVALID\u00a0':address(key)})},${key==='deleted'})`).join(',')};`);
const link=actor=>query(`select public.vsv_link_verified_member(${sqlString(actor)})`);
const list=actor=>rpc(actor,{op:'list'});
const itemFor=async(actor,id)=>(await list(actor)).items.find(item=>item.id===id);
await Promise.all([link(accounts.unique),link(accounts.unique)]);
const linked=await list(accounts.unique);
assert.equal(linked.member,'followup-unique');
assert.equal(linked.board,false);
assert.equal(linked.admin,false);
assert.equal(await query(`select count(*) from public.vsv_association_audit
  where actor=${sqlString(accounts.unique)} and detail->>'method'='verified-email'`),'1');
assert.equal(await query(`select method from public.vsv_association_links where actor=${sqlString(accounts.unique)}`),'verified-email');
await query(`update auth.users set email='conflict@example.invalid' where id=${sqlString(accounts.unique)};
  update public.vsv_references set payload=jsonb_set(payload,'{email}',to_jsonb('conflict@example.invalid'::text))
  where id='followup-unique';`);
await link(accounts.unique);
await link(A);
assert.equal((await list(accounts.unique)).member,'followup-unique');
assert.equal((await list(A)).member,'assoc-a');
await query(`update auth.users set email='nouveau@example.invalid' where id=${sqlString(accounts.unique)}`);
const issues={unverified:'email-unverified',shared:'shared-email',conflict:'already-linked',blank:'email-missing',
  missing:'member-missing',archived:'member-missing',deleted:'member-missing'};
for(const [key,reason] of Object.entries(issues)){
  await link(accounts[key]);
  const profile=await rpc(accounts[key],{op:'profile'});
  assert.equal(profile.member,null);
  assert.equal(profile.linkState,reason);
}
for(const key of ['suspended','removed'])await assert.rejects(()=>link(accounts[key]),/Accès VSV refusé/);
assert.equal(await query(`select active from public.vsv_access where user_id=${sqlString(accounts.suspended)}`),'f');
assert.equal(await query(`select count(*) from public.vsv_access where user_id=${sqlString(accounts.removed)}`),'0');
const notifications=async actor=>(await list(actor)).notifications.filter(n=>n.linkIssue);
const before=await notifications(ADMIN);
assert.equal(before.length,Object.keys(issues).length);
assert.equal((await notifications(B)).length,0);
await Promise.all([link(accounts.shared),link(accounts.shared)]);
assert.deepEqual((await notifications(ADMIN)).map(n=>n.key),before.map(n=>n.key));
const notice=before.find(n=>n.linkIssue==='shared-email');
await assert.rejects(()=>send(B,'read',{event:notice.key,read:true}),/inaccessible/);
await send(ADMIN,'read',{event:notice.key,read:true});
assert.equal((await notifications(ADMIN)).find(n=>n.key===notice.key).read,true);
const missingNotice=before.find(n=>n.linkIssue==='member-missing');
await assert.rejects(()=>send(B,'dismiss-notification',{event:missingNotice.key}),/inaccessible/);
await send(ADMIN,'dismiss-notification',{event:missingNotice.key});
assert.ok(!(await notifications(ADMIN)).some(n=>n.key===missingNotice.key));
await send(ADMIN,'link',{account:accounts.shared,member:'followup-shared-a'});
assert.ok(!(await notifications(ADMIN)).some(n=>n.key===notice.key));

const snapshot=async actor=>JSON.parse(await query(`select public.vsv_snapshot(${sqlString(actor)})`));
const setColor=(actor,color)=>query(`select public.vsv_set_personal_color(${sqlString(actor)},${color===null?'null':sqlString(color)})`);
const common=(await snapshot(A)).rows.find(r=>r.table==='vsv_settings'&&r.kind==='common');
assert.equal((await snapshot(A)).personalColor,null);
await Promise.all([setColor(A,'#124886'),setColor(B,'#AB5631')]);
assert.equal((await snapshot(A)).personalColor,'#124886');
assert.equal((await snapshot(B)).personalColor,'#ab5631');
assert.deepEqual((await snapshot(A)).rows.find(r=>r.table==='vsv_settings'&&r.kind==='common'),common);
await assert.rejects(()=>query(`set role authenticated; select public.vsv_set_personal_color(${sqlString(B)},'#ff0000')`),/permission denied/);
await setColor(A,null);
assert.equal((await snapshot(A)).personalColor,null);
assert.equal((await snapshot(B)).personalColor,'#ab5631');

const snap=await snapshot(A);
const target=snap.rows.find(r=>r.id==='followup-homonyme');
const changeMember=payload=>query(`select public.vsv_commit(${sqlString(A)},${sqlString(crypto.randomUUID())},'fixture',
  ${snap.revision},${json([{table:'vsv_references',kind:'members',id:target.id,expected:target.version,payload,deleted:false}])},'null');`);
await assert.rejects(()=>changeMember({...target.payload,email:'unique@example.invalid'}),/réservés à l’administration/);
await assert.rejects(()=>changeMember({...target.payload,activity:'archived'}),/réservés à l’administration/);
await changeMember({...target.payload,fullName:'Autre nom fictif'});

async function proposal(kind){
  const id=crypto.randomUUID();
  await send(A,'draft',{item:id,kind,version:0,content:{title:'Retrait fictif',description:kind}});
  return id;
}
const action=(actor,op,item,version,request)=>send(actor,op,{item,version,confirmed:true,reason:'Motif fictif',...(request?{request}:{})});
for(const kind of ['project','publication']){
  for(const stage of ['draft','open','closed']){
    const id=await proposal(kind);
    if(stage!=='draft')await send(A,'open',{item:id,version:1});
    if(stage==='closed'){
      await send(B,'vote',{item:id,choice:'for'});
      await query(`update public.vsv_association_items set deadline=clock_timestamp() where id=${sqlString(id)}`);
    }
    const operations=stage==='draft'?['withdraw','delete-proposal']:['delete-proposal','withdraw'];
    const op=operations[kind==='project'?0:1];
    const actor=op==='withdraw'?A:ADMIN;
    const version=(await itemFor(A,id)).version;
    await assert.rejects(()=>action(B,'delete-proposal',id,version),/interdit/);
    await assert.rejects(()=>action(B,'withdraw',id,version),/interdit/);
    await assert.rejects(()=>send(actor,op,{item:id,version,reason:'Motif fictif'}),/Confirmation/);
    if(stage==='draft')assert.equal((await itemFor(ADMIN,id)).content.title,'Retrait fictif');
    const request=crypto.randomUUID();
    await Promise.all([action(actor,op,id,version,request),action(actor,op,id,version,request)]);
    const withdrawn=await itemFor(A,id);
    assert.equal(withdrawn.withdrawal_kind,op==='withdraw'?'author':'administrator');
    assert.equal(withdrawn.withdrawn_reason,'Motif fictif');
    if(stage==='closed')assert.equal(withdrawn.tally.voters,1);
    await assert.rejects(()=>send(B,'vote',{item:id,choice:'for'}),/retirée|inaccessible/);
    await assert.rejects(()=>send(A,'draft',{item:id,kind,version:withdrawn.version,content:{title:'Rejeu'}}),/retirée/);
    assert.ok(!(await list(B)).notifications.some(n=>n.item===id));
    assert.equal(await query(`select count(*) from public.vsv_association_audit where event=${sqlString(op)} and subject=${sqlString(id)}`),'1');
  }
}

const race=await proposal('publication');
await send(A,'open',{item:race,version:1});
const archive=await rpc(ADMIN,{op:'backup'});
assert.equal(archive.items.find(i=>i.id===race).withdrawn_at,null);
const raceVersion=(await itemFor(A,race)).version;
const [vote,withdrawal]=await Promise.allSettled([
  send(B,'vote',{item:race,choice:'for'}),
  action(A,'withdraw',race,raceVersion),
]);
assert.equal(withdrawal.status,'fulfilled');
assert.equal((await itemFor(A,race)).tally.voters,vote.status==='fulfilled'?1:0);
const actions=JSON.parse(await query(`select public.vsv_association_actions(${sqlString(B)})`));
assert.ok(!actions.some(a=>a.id===race));
const historical=await itemFor(accounts.unique,race);
assert.equal(historical.tombstone,true);
assert.equal(historical.content,undefined);
await send(ADMIN,'archive-backup',{archive});
assert.ok((await itemFor(A,race)).withdrawn_at);
assert.equal((await itemFor(A,race)).tally.voters,vote.status==='fulfilled'?1:0);
const operational=await query("select id from public.vsv_association_items where operational_project is not null limit 1");
const existingProject=(await itemFor(ADMIN,operational)).operational_project;
await action(ADMIN,'delete-proposal',operational,(await itemFor(ADMIN,operational)).version);
assert.equal(await query(`select count(*) from public.vsv_documents where kind='projects' and id=${sqlString(existingProject)} and not deleted`),'1');
console.log('PostgreSQL réel : liaison vérifiée, permissions, couleurs personnelles, retraits, concurrence et archives inertes.');
