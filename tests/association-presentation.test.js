import test from 'node:test';
import assert from 'node:assert/strict';
import {voteTimeRemaining,notificationCount,voteRestriction} from '../src/association-presentation.js';

test('le temps restant est positif, sans plafond journalier',()=>{
  for(const [ms,expected] of [[-1,'Vote clos'],[0,'Vote clos'],[1,'moins d’une minute'],
    [5*60000,'5 min'],[3600000,'1 h 0 min'],[1418*60000,'23 h 38 min'],[72*3600000,'72 h 0 min']]){
    assert.equal(voteTimeRemaining(ms),expected);
  }
});
test('une information lue ne supprime pas une action, et les objets communs sont dédupliqués',()=>{
  const actions=[{kind:'vote',id:'p'},{kind:'task',id:'t'}];
  const notifications=[{item:'p',read:false},{item:'p',read:true},{group:'g',read:false}];
  assert.equal(notificationCount({actions,notifications}),3);
  notifications[0].read=true;
  assert.equal(notificationCount({actions,notifications}),3);
  assert.equal(notificationCount({actions:actions.slice(1),notifications}),2);
});
test('le formulaire explique les restrictions sans les contourner',()=>{
  const item={kind:'project',inElectorate:false};
  assert.match(voteRestriction(item,{board:false}),/aucune fiche/);
  assert.match(voteRestriction(item,{member:'a',board:false}),/CA en exercice/);
  assert.match(voteRestriction(item,{member:'a',board:true}),/à l’ouverture/);
});
