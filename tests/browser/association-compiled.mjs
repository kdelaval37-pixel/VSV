import assert from 'node:assert/strict';
import http from 'node:http';
import {execFileSync} from 'node:child_process';
import {mkdir,readFile,rm} from 'node:fs/promises';
import {extname,resolve} from 'node:path';
import {chromium} from 'playwright';
import {serveShared} from '../helpers/shared-http.js';
import {A,B,ADMIN,OUT} from '../helpers/shared-fixture.js';
import {rpc,canEdit,query,sqlString} from '../sql/local-postgres.mjs';
import {navigate} from './navigation.mjs';
import {agendaItem,notice} from '../../src/notices-model.js';
import {pv,pvPoint} from '../../src/pv-model.js';
import {hubEntry} from '../../src/hub-model.js';

const captures=process.env.VSV_ASSOCIATION_CAPTURES || '/tmp/vsv-association-captures';
const env={...process.env,VSV_BUILD_TARGET:'test',
  VSV_SUPABASE_URL:'https://grgvwyedfrxnwhgdqpoj.supabase.co',
  VSV_SITE_URL:'https://vsv-test.pages.dev/',VSV_SUPABASE_PUBLISHABLE_KEY:'sb_publishable_fictif'};
execFileSync(process.execPath,['scripts/build-pages.mjs'],{env,stdio:'inherit'});
const root=resolve('dist');
const server=http.createServer(async(req,res)=>{
  try{
    const path=resolve(root,'.'+(req.url.split('?')[0]==='/'?'/index.html':req.url.split('?')[0]));
    assert.ok(path.startsWith(root+'/'));
    const type={'.html':'text/html','.js':'text/javascript','.css':'text/css','.png':'image/png'}[extname(path)];
    res.writeHead(200,{'Content-Type':type||'application/octet-stream'});
    res.end(await readFile(path));
  }catch{
    if(!res.headersSent)res.writeHead(404);
    res.end();
  }
});
await new Promise(done=>server.listen(0,'127.0.0.1',done));
const base='http://127.0.0.1:'+server.address().port;
process.env.VSV_TEST_URL=base;
const autoActor=crypto.randomUUID();
const lateActor=crypto.randomUUID();
const lateEmail='invitation-tardive@example.invalid';
await query(`insert into auth.users(id,email,email_confirmed_at) values('${autoActor}','auto-browser@example.invalid',now());
  insert into public.vsv_access(user_id,email) values('${autoActor}','auto-browser@example.invalid');
  insert into public.vsv_references(kind,id,payload) values('members','auto-browser',
    '{"email":" AUTO-BROWSER@example.invalid ","activity":"active","category":"Bureau"}');`);
const service=await serveShared({port:0,configure(fixture,users){
  users.set('dual@example.invalid',OUT);
  users.set('auto-browser@example.invalid',autoActor);
  users.set(lateEmail,lateActor);
  fixture.users.set(OUT,{user_id:OUT,technical_admin:true,active:true});
  fixture.users.set(autoActor,{user_id:autoActor,technical_admin:false,active:true});
  fixture.db.canEditAg=canEdit;
  fixture.db.associationActions=async actor=>JSON.parse(await query(`select public.vsv_association_actions('${actor}')`));
  fixture.db.association=async(actor,input)=>rpc(actor,input);
  fixture.db.linkVerifiedMember=actor=>query(`select public.vsv_link_verified_member('${actor}')`);
  fixture.db.setPersonalColor=(actor,color)=>query(`select public.vsv_set_personal_color('${actor}',${color===null?'null':sqlString(color)})`);
  const snapshot=fixture.db.snapshot;
  fixture.db.snapshot=async actor=>({...await snapshot(actor),
    personalColor:(await query(`select color from public.vsv_personal_appearance where actor='${actor}'`))||null});
}});
const browser=await chromium.launch({headless:true,executablePath:process.env.VSV_BROWSER_EXECUTABLE||'/usr/bin/chromium',args:['--no-sandbox']});
const errors=[];
async function login(email,width=1366){
  const context=await browser.newContext({viewport:{width,height:width===390?844:900}});
  await context.addInitScript(url=>{
    globalThis.__VSV_TEST_CONFIG__={url,key:'fictif',redirect:location.origin+'/'};
  },service.url);
  const page=await context.newPage();
  page.on('pageerror',error=>errors.push(error.message));
  page.on('dialog',dialog=>dialog.accept());
  await page.goto(base+'/?partage=1');
  await page.locator('[name=email]').fill(email);
  await page.locator('[name=password]').fill('fictif-password');
  await page.locator('#auth-form button').click();
  await page.locator('#shared-toolbar').waitFor();
  return page;
}

async function portal(page){
  await navigate(page,'propositions');
  await page.getByRole('heading',{name:'Propositions',exact:true}).waitFor();
}
const appearanceColor=page=>page.evaluate(()=>getComputedStyle(document.documentElement).getPropertyValue('--header-color'));
const documentColor=page=>page.evaluate(()=>getComputedStyle(document.documentElement).getPropertyValue('--document-header-color'));
async function selectColor(page,color,theme){
  await navigate(page,'settings');
  await page.locator('#appearance-theme').selectOption(theme);
  await page.locator('#header-hex').fill(color);
  await page.getByText('Couleur enregistrée sur le serveur.',{exact:true}).waitFor();
  assert.equal(await appearanceColor(page),color);
}
async function checkNoticeMail(page){
  const recipient={...service.fixture.data.repositories.members[0],email:'membre-test@example.invalid'};
  const documents=['convocations','invitations'].map(kind=>[kind,{
    ...notice(kind),title:'Préparation fictive · '+kind,date:'2027-01-20',plannedSendDate:'2027-01-01',
  }]);
  const response={...hubEntry('response','Ancienne réponse fictive'),sourceKind:'invitations',sourceId:documents[1][1].id};
  const created=await service.fixture.call(ADMIN,{action:'mutate',id:crypto.randomUUID(),commands:[],changes:[
    {table:'vsv_references',kind:'members',id:recipient.id,payload:recipient,expected:1,deleted:false},
    {table:'vsv_documents',kind:'hub',id:response.id,payload:response,expected:0,deleted:false},
    ...documents.map(([kind,doc])=>({
      table:'vsv_documents',kind,id:doc.id,payload:doc,expected:0,deleted:false,
    })),
  ]});
  assert.equal(created.status,200);
  let mailRequests=0;
  await page.route(service.url+'/functions/v1/vsv-api',route=>{
    const action=route.request().postDataJSON()?.action;
    if(action==='mail-send'){
      mailRequests++;
      return route.fulfill({status:403,json:{message:'Envoi simulé interdit'}});
    }
    if(action==='connector-status')return route.fulfill({json:{
      gmail:{configured:true,connected:true,sender:'boite-test@example.invalid',message:'Gmail simulé'},
      paheko:{configured:false,message:'Paheko désactivé'},canSend:true,
    }});
    return route.continue();
  });
  await page.reload();
  await page.locator('#shared-toolbar').waitFor();
  for(const [kind,doc] of documents){
    await navigate(page,kind);
    await page.locator(`[data-open="${doc.id}"]`).click();
    if(kind==='invitations'){
      // Keep the real generated iframe and intercept only the operating-system print action.
      await page.evaluate(()=>{
        const descriptor=Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype,'contentWindow');
        Object.defineProperty(HTMLIFrameElement.prototype,'contentWindow',{...descriptor,get(){
          const frame=descriptor.get.call(this);
          if(this.title==='Document prêt pour export PDF')frame.print=()=>{};
          return frame;
        }});
      });
      await page.locator('#notice-pdf').click();
      const pdf=page.frameLocator('iframe[title="Document prêt pour export PDF"]');
      await pdf.locator('.notice-document').waitFor();
      const pdfColor=await pdf.locator('.pdf-body').evaluate(el=>el.style.getPropertyValue('--header-color'));
      assert.equal(pdfColor,await documentColor(page));
      assert.notEqual(pdfColor,await appearanceColor(page));
      await page.locator('iframe[title="Document prêt pour export PDF"]').evaluate(el=>el.remove());
    }
    await page.getByRole('button',{name:'Envoyer aux adhérents',exact:true}).click();
    const composer=page.getByRole('dialog',{name:'Envoyer aux adhérents'});
    await composer.getByRole('button',{name:'Rechercher dans la liste'}).click();
    await composer.locator('[data-check-option]').first().check();
    await composer.getByRole('button',{name:'Valider la sélection'}).click();
    await composer.getByText('Personne fictive — '+recipient.email,{exact:true}).waitFor();
    const warning=composer.locator('[data-mail-warning]');
    if(await warning.count())await warning.check();
    await composer.getByRole('button',{name:'Vérifier l’aperçu avant envoi'}).click();
    const preview=page.getByRole('dialog',{name:'Connexions et communication'});
    await preview.getByText('Destinataires (messages individuels) : '+recipient.email,{exact:true}).waitFor();
    await preview.getByText('Objet : '+doc.title,{exact:true}).waitFor();
    const draft=service.fixture.data.hub.find(entry=>entry.sourceId===doc.id&&entry.type==='communication');
    assert.equal(draft.members[0].email,recipient.email);
    assert.equal(service.fixture.data[kind].find(entry=>entry.id===doc.id).actualSendDate,'');
    await preview.getByRole('button',{name:'Fermer',exact:true}).click();
  }
  assert.equal(mailRequests,0);
  console.log('Convocation et invitation compilées : sélection, aperçu et brouillon partagé, aucun envoi.');
}
async function checkVoteGeometry(page,theme){
  await page.emulateMedia({colorScheme:theme});
  const choices=page.locator('.vote-choices');
  const radios=choices.getByRole('radio');
  await radios.last().waitFor();
  const size=locator=>locator.evaluateAll(elements=>elements.map(el=>{
    const rect=el.getBoundingClientRect();
    return [rect.width,rect.height,rect.top-el.closest('.vote-choices').getBoundingClientRect().top];
  }));
  const before=await size(radios);
  const labels=await size(choices.locator('label'));
  assert.equal(before.length,2);
  assert.deepEqual(before[0],before[1]);
  assert.deepEqual(labels[0],labels[1]);
  assert.ok(labels[0][1]>=44);
  await choices.locator('label').first().click();
  assert.ok(await radios.first().isChecked());
  assert.equal(await radios.first().evaluate(el=>getComputedStyle(el).boxShadow),'none');
  assert.deepEqual(await size(radios),before);
  await page.keyboard.press('Tab');
  await radios.first().focus();
  assert.ok(await radios.first().evaluate(el=>el.matches(':focus-visible')&&getComputedStyle(el).outlineStyle!=='none'));
  await page.keyboard.press('Space');
  assert.deepEqual(await size(radios),before);
  await page.keyboard.press('ArrowRight');
  assert.ok(await radios.last().isChecked());
  assert.deepEqual(await size(radios),before);
  assert.deepEqual(await size(choices.locator('label')),labels);
}

const recorded=async(actor,title)=>(await rpc(actor,{op:'list'})).items.find(i=>i.content.title===title);
async function checkMenu(page){
  const menu=await page.locator('#main-navigation').evaluate(nav=>Array.from(nav.children)
    .filter(el=>el.matches('button, details')&&!el.hidden).map(el=>el.matches('details')?
      [el.querySelector('summary').textContent,...Array.from(el.querySelectorAll('button:not([hidden])'),b=>b.textContent)]:el.textContent));
  assert.deepEqual(menu,[
    'Accueil',['AG','Convocations','Procès-verbaux'],['Réunion','Invitations','Comptes rendus'],
    ['Projet','Fiches projets','Bilans d’action'],['Gestion','Stocks','Caisse','Listes de courses','Fonctions et réglages des membres'],
    ['Vie associative','Propositions','Publications','Votes','Commissions et groupes','À traiter par le CA'],
    'Agenda','Tâches et décisions','Communication','Paramètres','Déconnexion',
  ]);
}
const agDocuments=[
  ['convocations',{...notice('convocations'),title:'Convocation AG fictive',status:'Envoyé',date:'2027-01-20',actualSendDate:'2027-01-01',agenda:[agendaItem('Ordre du jour fictif publié')]}],
  ['pvs',{...pv(),title:'PV AG fictif',status:'Finalisé',agenda:[pvPoint('Ordre du jour fictif publié')]}],
];
async function checkAgReadOnly(page){
  for(const [kind,doc] of agDocuments){
    await navigate(page,kind);
    assert.equal(await page.locator(kind==='pvs'?'#new-pv':'#notice-new').isVisible(),false);
    const card=page.locator('article.card').filter({hasText:doc.title});
    assert.equal(await card.getByRole('button',{name:/Dupliquer|Supprimer/}).count(),0);
    await card.getByRole('button',{name:'Ouvrir'}).click();
    await page.getByText(/Lecture seule · /).waitFor();
    await page.locator('article.document').getByText(/Ordre du jour fictif publié/).first().waitFor();
    assert.equal(await page.locator('#notice-form,#pv-form,[data-prepare-mail],[data-comments]').count(),0);
    await page.getByRole('button',{name:'Imprimer / Enregistrer en PDF',exact:true}).waitFor();
    assert.equal(new URL(page.url()).hash,'#'+kind+'/'+doc.id);
    await page.reload();
    await page.getByText(/Lecture seule · /).waitFor();
    await page.locator('article.document').getByText(/Ordre du jour fictif publié/).first().waitFor();
  }
}
try{
  await mkdir(captures,{recursive:true});
  const seed=await service.fixture.call(ADMIN,{action:'mutate',id:crypto.randomUUID(),commands:[],changes:
    agDocuments.map(([kind,doc])=>({table:'vsv_documents',kind,id:doc.id,payload:doc,expected:0,deleted:false})),
  });
  assert.equal(seed.status,200);
  const member=await login('a@example.invalid',390);
  const automatic=await login('auto-browser@example.invalid');
  await portal(automatic);
  assert.equal((await rpc(autoActor,{op:'profile'})).member,'auto-browser');
  assert.equal((await rpc(autoActor,{op:'profile'})).board,false);
  await automatic.context().close();
  await checkAgReadOnly(member);
  await portal(member);
  assert.equal(await member.locator('[data-nav=fonctions]').isVisible(),false);
  await navigate(member,'commissions');
  await member.getByRole('heading',{name:'Commissions et groupes',exact:true}).first().waitFor();
  await portal(member);
  await member.getByRole('button',{name:'Proposer un projet',exact:true}).click();
  const title='Balade associative fictive';
  await member.getByLabel('Nom du projet').fill(title);
  await member.getByLabel('But',{exact:true}).fill('Préparer une activité test');
  await member.getByLabel('Description',{exact:true}).fill('Un parcours au départ du local fictif.');
  await member.getByRole('button',{name:'Enregistrer le brouillon'}).click();
  await member.getByText('Enregistré sur le serveur.',{exact:true}).waitFor();
  const draft=await recorded(A,title);
  assert.equal(draft.opened_at,null);

  await member.locator('[name=attachment]').setInputFiles({name:'invalide.txt',mimeType:'text/plain',buffer:Buffer.from('fictif')});
  await member.getByRole('button',{name:'Joindre le fichier'}).click();
  await member.getByText(/Format de fichier refusé/).waitFor();
  await member.locator('[name=attachment]').setInputFiles({name:'fictif.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.4')});
  await member.getByRole('button',{name:'Joindre le fichier'}).click();
  await member.getByRole('button',{name:'fictif.pdf',exact:true}).waitFor();
  assert.equal((await recorded(A,title)).files.length,1);
  await member.getByRole('button',{name:'Soumettre au CA'}).click();
  await member.getByText('En cours de traitement',{exact:true}).waitFor();
  assert.equal((await recorded(A,title)).duration_hours,72);
  assert.ok(await member.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await member.screenshot({path:captures+'/adherent-mobile.png'});

  const board=await login('b@example.invalid');
  await navigate(board,'convocations');
  assert.equal(await board.locator('#notice-new').isVisible(),true);
  await board.locator(`[data-open="${agDocuments[0][1].id}"]`).click();
  await board.locator('[data-npoint][data-key=title]').fill('Ordre du jour corrigé par le CA');
  await board.getByText('Enregistré',{exact:true}).waitFor();
  assert.equal(service.fixture.data.convocations.find(d=>d.id===agDocuments[0][1].id).agenda[0].title,'Ordre du jour corrigé par le CA');
  await navigate(board,'pvs');
  await board.locator(`[data-pv-action=open][data-id="${agDocuments[1][1].id}"]`).click();
  await board.getByRole('button',{name:'Rouvrir pour correction'}).waitFor();
  await portal(board);
  await navigate(board,'suivi-ca');
  await board.getByRole('button',{name:title,exact:true}).click();
  await board.getByText('Proposé par : Fictif assoc-a',{exact:true}).first().waitFor();
  await checkVoteGeometry(board,'light');
  await board.getByRole('radio',{name:'Pour',exact:true}).check();
  await board.getByRole('button',{name:'Enregistrer mon vote'}).click();
  await board.getByText('Votre vote · Pour',{exact:true}).waitFor();
  assert.equal((await recorded(B,title)).myVote.choice,'for');
  await board.screenshot({path:captures+'/ca-vote-bureau.png'});

  const technical=await login('admin@example.invalid');
  await portal(technical);
  await navigate(technical,'suivi-ca');
  await technical.getByRole('button',{name:'Mandat ajouté après ouverture',exact:true}).waitFor();
  await technical.getByRole('button',{name:title,exact:true}).click();
  await technical.getByText('Ce vote est réservé aux membres du CA en exercice.').waitFor();
  assert.equal(await technical.getByRole('button',{name:'Enregistrer mon vote'}).count(),0);
  await technical.getByText('Diagnostic technique des bulletins',{exact:true}).click();
  await technical.getByLabel('Motif de consultation').fill('Diagnostic navigateur fictif');
  await technical.getByRole('button',{name:'Consulter les bulletins'}).click();
  await technical.locator('pre').filter({hasText:'assoc-b · Pour'}).waitFor();
  assert.equal(await query("select count(*) from public.vsv_association_audit where event='diagnostic' and detail->>'reason'='Diagnostic navigateur fictif'"),'1');
  await technical.screenshot({path:captures+'/administration-technique.png'});

  const dual=await login('dual@example.invalid',768);
  await portal(dual);
  await navigate(dual,'suivi-ca');
  await dual.getByRole('button',{name:title,exact:true}).click();
  await dual.getByRole('radio',{name:'Contre',exact:true}).check();
  assert.equal(await dual.getByLabel(/Justification/).getAttribute('required'),'');
  await dual.getByLabel(/Justification/).fill('Besoin à confirmer');
  await dual.getByRole('button',{name:'Enregistrer mon vote'}).click();
  await dual.getByText('Votre vote · Contre · Besoin à confirmer',{exact:true}).waitFor();
  await dual.getByText('Vote enregistré sur le serveur.',{exact:true}).waitFor();
  assert.equal((await recorded(OUT,title)).myVote.choice,'against');
  await dual.getByLabel(/Justification/).fill('Besoin confirmé après examen');
  await dual.getByRole('button',{name:'Modifier mon vote'}).click();
  await dual.getByText('Votre vote · Contre · Besoin confirmé après examen',{exact:true}).waitFor();
  assert.equal((await recorded(OUT,title)).tally.voters,2);
  await dual.getByText('Clôture anticipée du scrutin',{exact:true}).click();
  await dual.getByLabel('Motif de clôture anticipée').fill('Les deux personnes habilitées ont voté');
  await dual.getByRole('button',{name:'Clôturer par anticipation'}).click();
  await dual.getByRole('button',{name:'Valider et envoyer la réponse'}).waitFor();
  await dual.locator('select[name=decision]').selectOption('refused');
  await dual.getByLabel('Réponse commune').fill('La proposition pourra être présentée à nouveau.');
  await dual.getByLabel('Motif de la décision ou de la correction').fill('Décision collective fictive');
  await dual.getByRole('button',{name:'Valider et envoyer la réponse'}).click();
  await dual.getByText('Réponse du CA Refusé',{exact:false}).waitFor();
  assert.equal((await recorded(A,title)).response.decision,'refused');
  await dual.screenshot({path:captures+'/ca-et-administration-tablette.png'});

  await member.getByRole('button',{name:'Actualiser',exact:true}).click();
  await member.getByText('Réponse du CA Refusé',{exact:false}).waitFor();
  await member.locator('#association-notifications').click();
  const information=member.locator('[data-notice-list] li').filter({has:member.getByRole('button',{name:'Réponse du CA disponible',exact:true})}).first();
  await information.getByRole('button',{name:'Marquer comme lue',exact:true}).click();
  await information.getByRole('button',{name:'Marquer comme non lue',exact:true}).click();
  await information.getByRole('button',{name:'Marquer comme lue',exact:true}).waitFor();
  await information.getByRole('button',{name:'Réponse du CA disponible',exact:true}).click();
  await information.getByRole('button',{name:'Marquer comme non lue',exact:true}).waitFor();
  await member.reload();
  await member.getByRole('heading',{name:title,exact:true}).waitFor();
  await information.getByRole('button',{name:'Marquer comme non lue',exact:true}).waitFor();
  const dialogs=[];
  const recordDialog=dialog=>dialogs.push(dialog.message());
  member.on('dialog',recordDialog);
  const dismissed=member.waitForResponse(response=>response.url().endsWith('/vsv-api')&&
    response.request().postDataJSON()?.op==='dismiss-notification');
  await information.getByRole('button',{name:'Supprimer la notification Réponse du CA disponible',exact:true}).click();
  await information.waitFor({state:'detached'});
  assert.ok((await dismissed).ok());
  member.off('dialog',recordDialog);
  assert.deepEqual(dialogs,[]);
  assert.equal(await member.locator('[data-assoc-message]').textContent(),'');
  assert.equal((await recorded(A,title)).response.decision,'refused');
  await member.reload();
  await member.getByRole('heading',{name:'Informations',exact:true}).waitFor();
  assert.equal(await information.count(),0);
  await navigate(member,'propositions');
  await member.getByRole('heading',{name:'Propositions',exact:true}).waitFor();
  await navigate(member,'publications');
  await member.getByRole('heading',{name:'Publications',exact:true}).waitFor();
  await navigate(member,'publications');
  await member.getByRole('button',{name:'Proposer une publication',exact:true}).click();
  const publication='Publication Facebook fictive';
  await member.getByLabel('Titre interne').fill(publication);
  await member.getByLabel('Texte exact').fill('Nous préparons une activité fictive.');
  await member.getByLabel('Liens (un par ligne)').fill('https://example.invalid/video');
  await member.getByRole('button',{name:'Enregistrer le brouillon'}).click();
  await member.getByRole('button',{name:'Ouvrir le vote',exact:true}).click();
  await member.getByRole('button',{name:'Mes propositions',exact:true}).click();
  await member.locator('[data-assoc-items]').getByRole('button',{name:publication,exact:true}).waitFor();
  await navigate(member,'votes');
  assert.equal(await member.getByRole('button',{name:'Proposer une publication',exact:true}).count(),0);
  await member.locator('[data-assoc-items]').getByRole('button',{name:publication,exact:true}).click();
  await checkVoteGeometry(member,'dark');
  await member.getByRole('radio',{name:'Pour',exact:true}).check();
  await member.getByRole('button',{name:'Enregistrer mon vote'}).click();
  await member.getByText('Votre vote · Pour',{exact:true}).waitFor();
  const ballot=await recorded(A,publication);
  assert.equal(ballot.duration_hours,36);
  assert.equal(ballot.myVote.choice,'for');
  await query(`update public.vsv_association_items set deadline=clock_timestamp() where id='${ballot.id}'`);
  await board.getByRole('button',{name:'Actualiser',exact:true}).click();
  await board.getByRole('button',{name:publication,exact:true}).click();
  await board.locator('select[name=decision]').selectOption('published');
  await board.getByLabel('Date de publication').fill('2026-11-27');
  await board.getByLabel('Lien de publication').fill('https://example.invalid/fictif');
  await board.getByRole('button',{name:'Enregistrer le suivi'}).click();
  await board.getByText(/Suivi du CA · Publiée manuellement/).waitFor();
  assert.equal((await recorded(B,publication)).disposition.decision,'published');
  await board.screenshot({path:captures+'/suivi-publication-bureau.png'});
  await navigate(member,'publications');
  await member.getByRole('button',{name:publication,exact:true}).waitFor();
  await navigate(member,'votes');
  await member.getByRole('button',{name:'Mes votes',exact:true}).click();
  await member.getByRole('button',{name:publication,exact:true}).waitFor();
  assert.equal(await member.locator('[data-vote-settings]').count(),0);
  await member.locator('#association-notifications').click();
  await member.getByRole('heading',{name:'Actions à traiter'}).waitFor();
  await navigate(board,'fonctions');
  await board.getByRole('heading',{name:'Fonctions et réglages des membres',exact:true}).waitFor();
  await checkMenu(board);
  assert.equal(await board.locator('#main-navigation [data-nav=fonctions]').getAttribute('aria-current'),'page');
  assert.equal(await board.locator('[data-member-view=links],[data-assoc-form=duration]').count(),0);
  await board.getByRole('button',{name:'Retrait de fonction',exact:true}).click();
  await board.locator('[data-assoc-form=remove]').waitFor();
  await board.getByRole('button',{name:'Historique',exact:true}).click();
  await board.locator('#member-management li').first().waitFor();
  await board.getByRole('button',{name:'Nomination',exact:true}).click();
  const nomination=board.locator('[data-assoc-form=appoint]');
  await nomination.locator('[name=role]').selectOption('group');
  assert.equal(await nomination.locator('[name=group]').getAttribute('required'),'');
  // Accept the existing confirmation for the unsaved selection when navigating away.
  await navigate(board,'votes');
  await board.getByText('Réglage de la durée',{exact:true}).click();
  const hours=board.getByLabel('Durée des nouveaux votes de publication (heures)');
  await hours.fill('38');
  await board.getByRole('button',{name:'Enregistrer la durée',exact:true}).click();
  await board.getByText('Enregistré sur le serveur.',{exact:true}).waitFor();
  assert.equal(await hours.inputValue(),'38');
  assert.equal(await query('select publication_hours from public.vsv_association_config where singleton=true'),'38');
  assert.equal((await recorded(B,publication)).duration_hours,36);
  await navigate(technical,'votes');
  await technical.getByRole('heading',{name:'Votes',exact:true}).waitFor();
  await technical.getByRole('button',{name:'Votes en cours',exact:true}).waitFor();
  assert.equal(await technical.locator('[data-vote-settings]').count(),0);
  await technical.setViewportSize({width:390,height:844});
  await navigate(technical,'fonctions');
  await technical.getByRole('button',{name:'Liaison compte–adhérent',exact:true}).press('Enter');
  await technical.getByRole('heading',{name:'Liaison compte–adhérent',exact:true}).waitFor();
  assert.equal(await technical.getByRole('button',{name:'Liaison compte–adhérent',exact:true}).getAttribute('aria-pressed'),'true');
  assert.ok(await technical.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await technical.setViewportSize({width:1366,height:900});
  await navigate(technical,'settings');
  await technical.getByRole('button',{name:'Administration technique',exact:true}).waitFor();
  await technical.getByRole('button',{name:'Copies de travail',exact:true}).waitFor();
  await navigate(technical,'association');
  await technical.getByRole('button',{name:'Fichiers partagés',exact:true}).waitFor();
  await navigate(technical,'teams');
  await technical.getByRole('heading',{name:'Bénévolat et équipes',exact:true}).waitFor();
  await selectColor(member,'#12375c','dark');
  await selectColor(technical,'#95303d','light');
  assert.equal(await appearanceColor(member),'#12375c');
  assert.equal(await documentColor(member),await documentColor(technical));
  assert.equal(await member.locator('#settings-export').count(),0);
  await member.reload();
  await member.locator('#header-hex').waitFor();
  assert.equal(await appearanceColor(member),'#12375c');
  const secondDevice=await login('a@example.invalid');
  assert.equal(await appearanceColor(secondDevice),'#12375c');
  await secondDevice.context().close();
  await checkNoticeMail(technical);
  await navigate(technical,'communication');
  await technical.getByRole('button',{name:/Message à préparer/}).waitFor();
  assert.equal(await technical.locator('[data-hub-create=response]').count(),0);
  assert.equal(await technical.getByRole('heading',{name:'Ancienne réponse fictive',exact:true}).count(),0);
  assert.ok(service.fixture.data.hub.some(entry=>entry.title==='Ancienne réponse fictive'));
  await navigate(member,'publications');
  assert.equal(await member.getByRole('button',{name:'Exporter mes dossiers accessibles'}).count(),0);
  await member.locator('[data-assoc-items]').getByRole('button',{name:publication,exact:true}).click();
  await member.getByText('Retirer ou supprimer cette proposition',{exact:true}).click();
  await member.getByLabel('Motif du retrait').fill('Retrait fictif après publication');
  await member.getByRole('button',{name:'Retirer ma proposition'}).click();
  await member.getByText('Proposition retirée',{exact:true}).waitFor();
  assert.equal((await recorded(A,publication)).tally.voters,1);
  await member.reload();
  await member.getByText('Proposition retirée',{exact:true}).waitFor();
  assert.equal(await member.locator('[data-assoc-items]').getByRole('button',{name:publication,exact:true}).count(),0);
  await navigate(technical,'settings');
  const backupDownload=technical.waitForEvent('download');
  await technical.locator('#settings-export').click();
  const backup=JSON.parse(await readFile(await (await backupDownload).path(),'utf8'));
  assert.ok(backup.associationArchive.items.find(i=>i.id===ballot.id).withdrawn_at);
  assert.ok(backup.associationArchive.ballots.some(b=>b.item===ballot.id));
  await board.goto(base+'/?partage=1#vie-associative/'+draft.id);
  await board.getByRole('heading',{name:title,exact:true}).waitFor();
  assert.match(new URL(board.url()).hash,/^#propositions\//);

  const lateTitle='Vote ouvert avant l’inscription';
  await navigate(member,'publications');
  await member.getByRole('button',{name:'Proposer une publication',exact:true}).click();
  await member.getByLabel('Titre interne').fill(lateTitle);
  await member.getByLabel('Texte exact').fill('Vote fictif encore ouvert.');
  await member.getByRole('button',{name:'Enregistrer le brouillon'}).click();
  await member.getByRole('button',{name:'Ouvrir le vote',exact:true}).click();
  await member.getByRole('button',{name:'Ouvrir le vote',exact:true}).waitFor({state:'hidden'});
  const latePublication=await recorded(A,lateTitle);
  assert.ok(latePublication.opened_at);
  await query(`insert into auth.users(id,email,email_confirmed_at) values(${sqlString(lateActor)},${sqlString(lateEmail)},now());
    insert into public.vsv_access(user_id,email) values(${sqlString(lateActor)},${sqlString(lateEmail)});
    insert into public.vsv_references(kind,id,payload) values('members','new-voter-browser',
      jsonb_build_object('activity','active','email',${sqlString(lateEmail)}));`);
  service.fixture.users.set(lateActor,{user_id:lateActor,active:true,technical_admin:false});
  const newcomer=await login(lateEmail,390);
  await navigate(newcomer,'votes');
  await newcomer.locator('[data-assoc-items]').getByRole('button',{name:lateTitle,exact:true}).click();
  await newcomer.getByRole('radio',{name:'Pour',exact:true}).check();
  await newcomer.getByRole('button',{name:'Enregistrer mon vote',exact:true}).click();
  await newcomer.getByText('Votre vote · Pour',{exact:true}).waitFor();
  const newcomerVote=await recorded(lateActor,lateTitle);
  assert.equal(newcomerVote.myVote.choice,'for');
  assert.equal(newcomerVote.deadline,latePublication.deadline);
  await newcomer.context().close();
  assert.deepEqual(errors,[]);
  console.log('Paquet VSV-TEST compilé : profils, pièces et votes écrits dans PostgreSQL local, dont une inscription après ouverture ; captures dans '+captures);
}finally{
  await browser.close();
  await service.close();
  await new Promise(done=>server.close(done));
  await rm('dist',{recursive:true,force:true});
}
