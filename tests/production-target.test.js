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

import {checkProductionDatabase,checkRecoveryRecipient,checkValidatedTest,productionTarget,productionProject,productionSite} from '../scripts/production-release.mjs';

test('La livraison officielle refuse les réglages TEST, les URI ambigües et les candidatures non validées',()=>{
 const env={VSV_BUILD_TARGET:'production',VSV_SUPABASE_URL:PROD_BACKEND,VSV_SITE_URL:productionSite,VSV_SUPABASE_PUBLISHABLE_KEY:'sb_publishable_fictif'};
 assert.equal(productionTarget(env).url,PROD_BACKEND);
 assert.throws(()=>productionTarget({...env,VSV_SUPABASE_URL:TEST_BACKEND}));
 const db=`postgresql://postgres.${productionProject}:fictif@aws-0-eu-west-2.pooler.supabase.com:5432/postgres?sslmode=require`;
 assert.doesNotThrow(()=>checkProductionDatabase(db));
 assert.throws(()=>checkProductionDatabase(db.replace(productionProject,'grgvwyedfrxnwhgdqpoj')));
 assert.throws(()=>checkProductionDatabase(db+'&sslmode=disable'));
 const sha = 'a'.repeat(40);
 const id = 'aaaaaaaaaa-bbbbbbbbbb';
 const served = { target: 'VSV-TEST', id, commit: sha.slice(0, 10) };
 assert.doesNotThrow(() => checkValidatedTest(sha, id, served));
 assert.throws(() => checkValidatedTest(sha.slice(0, 10), id, served));
 assert.throws(() => checkValidatedTest(sha, id, {...served, target:'production'}));
 assert.throws(() => checkValidatedTest(sha, id, {...served, id:'aaaaaaaaaa-cccccccccc'}));
 const recipient = 'age1' + 'q'.repeat(58);
 assert.doesNotThrow(() => checkRecoveryRecipient(recipient, recipient));
 assert.throws(() => checkRecoveryRecipient(recipient, ''));
 assert.throws(() => checkRecoveryRecipient(recipient, 'age1' + 'r'.repeat(58)));
});
