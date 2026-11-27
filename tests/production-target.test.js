import test from 'node:test';import assert from 'node:assert/strict';
import {connectorTarget,PROD_BACKEND,TEST_BACKEND} from '../src/shared/connector-target.js';
import {pahekoConnector} from '../src/shared/paheko.js';import {pahekoHeaders} from '../src/csv.js';
test('Production : opt-in exact et absence de retombée sur les secrets TEST',async()=>{
 for(const url of [PROD_BACKEND,'https://example.invalid',PROD_BACKEND+'.evil.invalid'])assert.equal(connectorTarget(k=>k==='SUPABASE_URL'?url:'').enabled,false);
 assert.equal(connectorTarget(k=>k==='SUPABASE_URL'?TEST_BACKEND:'').enabled,true);
 const envs={SUPABASE_URL:PROD_BACKEND,VSV_CONNECTOR_ENVIRONMENT:'production',VSV_PAHEKO_TEST_HOST:'test.example.invalid',VSV_PAHEKO_TEST_CATEGORY_IDS:'1',VSV_PAHEKO_TEST_AUTHORIZATION:'Basic fictif'};
 const p=pahekoConnector({env:k=>envs[k],fetcher:()=>{throw Error('Aucun réseau attendu');}});assert.equal(p.ready(),false);await assert.rejects(p.preview());
});
test('Paheko production : GET uniquement, hôte configuré et aperçu sans écriture (HTTP simulé)',async()=>{
 const envs={SUPABASE_URL:PROD_BACKEND,VSV_CONNECTOR_ENVIRONMENT:'production',VSV_PAHEKO_HOST:'association.example.invalid',VSV_PAHEKO_CATEGORY_IDS:'1',VSV_PAHEKO_AUTHORIZATION:'Basic fictif'};
 let calls=0;const p=pahekoConnector({env:k=>envs[k],fetcher:async(url,options)=>{calls++;assert.equal(url,'https://association.example.invalid/api/user/category/1.csv');assert.equal(options.method,'GET');assert.equal(options.redirect,'error');assert.equal(options.headers.Authorization,'Basic fictif');return new Response([pahekoHeaders,['001','Membre fictif','','','','','','','','','','Actifs']].map(r=>r.map(x=>JSON.stringify(x)).join(',')).join('\n'));}});
 assert.equal(p.ready(),true);assert.equal((await p.preview()).total,1);assert.equal(calls,1);
});

import {checkProductionDatabase,checkProductionReceipt,productionTarget,productionProject,productionSite} from '../scripts/production-release.mjs';

test('La livraison officielle refuse les réglages TEST, les URI ambigües et les preuves périmées',()=>{
 const env={VSV_BUILD_TARGET:'production',VSV_SUPABASE_URL:PROD_BACKEND,VSV_SITE_URL:productionSite,VSV_SUPABASE_PUBLISHABLE_KEY:'sb_publishable_fictif'};
 assert.equal(productionTarget(env).url,PROD_BACKEND);
 assert.throws(()=>productionTarget({...env,VSV_SUPABASE_URL:TEST_BACKEND}));
 const db=`postgresql://postgres.${productionProject}:fictif@aws-0-eu-west-2.pooler.supabase.com:5432/postgres?sslmode=require`;
 assert.doesNotThrow(()=>checkProductionDatabase(db));
 assert.throws(()=>checkProductionDatabase(db.replace(productionProject,'grgvwyedfrxnwhgdqpoj')));
 assert.throws(()=>checkProductionDatabase(db+'&sslmode=disable'));
 const now=Date.parse('2026-11-27T13:00:00Z');
 const receipt={project:productionProject,tree:'tree-fictive',capturedAt:'2026-11-27T12:00:00Z',
  verifiedAt:'2026-11-27T12:35:00Z',privateBackupId:'archive-fictive',manifestSha256:'1'.repeat(64),
  coverage:{application:true,auth:true,storageObjects:true,configuration:true},integrityVerified:true,isolatedRestoreVerified:true};
 assert.doesNotThrow(()=>checkProductionReceipt(JSON.stringify(receipt),receipt.tree,now));
 assert.throws(()=>checkProductionReceipt(JSON.stringify(receipt),'autre-tree',now));
 assert.throws(()=>checkProductionReceipt(JSON.stringify(receipt),receipt.tree,now+86400000));
 assert.throws(()=>checkProductionReceipt(JSON.stringify({...receipt,coverage:{application:true}}),receipt.tree,now));
 assert.throws(()=>checkProductionReceipt('',receipt.tree,now));
});
