import {voteTimeRemaining,notificationCount,voteRestriction} from './association-presentation.js';
import {filePayload} from './shared/files-ui.js';
import {shared} from './shared/runtime.js';
import {decodeBackup} from './backup.js';
import {pageTitles} from './routes.js';

const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({
  '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'
}[c]));
const linksMarkup = value => value?.split(/\r?\n/).map(line => {
  try {
    const url=new URL(line.trim());
    if(['https:','http:'].includes(url.protocol))
      return `<a href="${escape(url.href)}" target="_blank" rel="noopener noreferrer">${escape(line)}</a>`;
  } catch {}
  return escape(line);
}).join('<br>');
const dateTime = value => new Date(value).toLocaleString('fr-FR');
const today = () => new Date().toLocaleDateString('sv-SE',{timeZone:'Europe/Paris'});
const approvedPublication=item=>item.kind==='publication'&&!item.withdrawn_at&&item.closed&&
  (['retained','published'].includes(item.disposition?.decision)||
    (item.disposition?.decision!=='rejected'&&item.tally?.outcome==='approved'));
const outcomes = {approved:'Approuvé',refused:'Refusé',pending:'À décider'};
const linkIssues = {
  'email-unverified':'Aucune adresse confirmée par Supabase Auth.',
  'email-missing':'Aucune adresse de connexion renseignée.',
  'member-missing':'Aucune fiche active avec cette adresse.',
  'shared-email':'Cette adresse correspond à plusieurs fiches actives.',
  'already-linked':'La fiche correspondante est déjà liée à un autre compte.',
  'linked-inactive':'La fiche déjà liée est archivée ou indisponible.',
};
const linkMethods={existing:'Liaison existante',manual:'Liaison manuelle','verified-email':'Courriel vérifié',invitation:'Invitation confirmée'};
const voteLabels = {for:'Pour',against:'Contre'};
const filters = {draft:'Brouillon',open:'Vote ouvert',waiting:'Réponse à transmettre',closed:'Vote clos',handled:'Traité'};
const dispositions = {review:'À examiner',retained:'Publication retenue',rejected:'Publication non retenue',published:'Publiée manuellement'};
const roles = {board:'CA',president:'Présidence',group:'Affectation'};
const memberViews = {appoint:'Nomination',remove:'Retrait de fonction',history:'Historique',links:'Liaison compte–adhérent'};
const option = (value,label,selected) => `<option value="${escape(value)}"${value===selected?' selected':''}>${escape(label)}</option>`;
const field = (name,label,value='',type='text',required=false) =>
  `<label>${label}<input name="${name}" type="${type}" value="${escape(value)}"${required?' required':''}></label>`;
const area = (name,label,value='',required=false) =>
  `<label>${label}<textarea name="${name}"${required?' required':''}>${escape(value)}</textarea></label>`;
const button = (text,attributes='') => `<button type="button" class="secondary" ${attributes}>${text}</button>`;
const selection = (name,label,options) => `<label>${label}<select name="${name}">${options}</select></label>`;
const download = (name,blob) => {
  const url=URL.createObjectURL(blob);
  const link=document.createElement('a');
  link.href=url;
  link.download=name;
  link.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
};

export function createAssociationModule({app,navigation,getRepositories,getData,openDocument,isActive}) {
  let state, panel='mine', selected=null, revisionFrom=null, draftKind=null, generation=0, routePage='vie-associative', unsaved=false, voteView='open', publicationView='approved', showWithdrawn=false, countGeneration=0;
  let memberView='appoint';
  const dismissedNotices=new Set();
  const api = payload => {
    const store=shared();
    if(!store)throw Error('Connectez-vous à VSV-TEST pour accéder aux fonctions associatives.');
    return store.call({action:'association',...payload});
  };
  const members = () => getRepositories().members || [];
  const name = id => {
    const person=members().find(entry=>entry.id===id);
    return person?.fullName || (person && [person.firstName,person.lastName].filter(Boolean).join(' ')) || id;
  };
  const memberOptions = id => option('','Sélectionner',id)+members().map(m=>option(m.id,name(m.id),id)).join('');
  const manager = () => state.board || state.admin;
  const form = (op,body,label,attrs='') => `<form class="association-form" data-assoc-form="${op}" ${attrs}>${body}<button>${label}</button></form>`;
  const selectDecision = (values,current) => selection('decision','Décision',Object.entries(values).map(([k,v])=>option(k,v,current)).join(''));

  function itemEditor(item) {
    const kind=item?.kind || draftKind;
    const content=item?.content || revisionFrom?.content || {};
    return form('draft',field('title',kind==='publication'?'Titre interne':'Nom du projet',content.title,'text',true)+
      (kind==='project'?field('goal','But',content.goal):'')+
      area('description',kind==='publication'?'Texte exact':'Description',content.description,true)+
      (kind==='project'?area('needs','Besoins',content.needs):area('links','Liens (un par ligne)',content.links)+area('notes','Notes internes',content.notes)),
    'Enregistrer le brouillon',`data-kind="${kind}"`);
  }

  function tally(item) {
    if(!item.tally)return '';
    const t=item.tally;
    return `<p>Habilités <strong>${t.eligible}</strong> · Votants <strong>${t.voters}</strong> · Pour <strong>${t.for}</strong> · Contre <strong>${t.against}</strong> · Non-votants <strong>${t.nonVoters}</strong></p>
      ${t.outcome?`<p>Résultat du vote <strong>${outcomes[t.outcome]}</strong>${t.tieBreak?` · Voix de départage ${voteLabels[t.tieBreak]}`:''}</p>`:''}`;
  }

  function authorLine(item){
    return manager()?`<p>${item.author_name?'Proposé par : '+escape(item.author_name):'Auteur à identifier'}</p>`:'';
  }

  function deadlineText(item){
    const remaining=voteTimeRemaining(Date.parse(item.deadline)-Date.parse(state.now));
    return `Échéance ${dateTime(item.deadline)} · ${item.closed||remaining==='Vote clos'?'Vote clos':remaining+' restantes au dernier rafraîchissement'}`;
  }

  function detail(item) {
    if(item.tombstone)return '<section class="association-card" data-proposal-detail><h2 tabindex="-1">Proposition retirée</h2></section>';
    const c=item.content;
    const withdrawn=Boolean(item.withdrawn_at);
    const editable=item.mine&&!item.opened_at&&!withdrawn;
    const files=item.files.map(file=>`<li>${button(escape(file.name),`data-file="${file.id}"`)}
      ${file.mime.startsWith('image/')?button('Aperçu photo',`data-image="${file.id}"`):''}
      ${editable?button('Retirer',`data-detach="${file.id}"`):''}</li>`).join('');
    const deadline=item.deadline&&!withdrawn?`<p>${deadlineText(item)}</p>`:'';
    const canVote=item.opened_at&&!item.closed&&item.eligibleToVote;
    const individual=item.opened_at&&!item.closed&&!withdrawn?`<section class="association-card"><h3>Vote individuel</h3>
      ${canVote?form('vote',
        `<fieldset class="vote-choices"><legend>Votre choix</legend>${Object.entries(voteLabels).map(([key,label])=>
          `<label><input type="radio" required name="choice" value="${key}" ${item.myVote?.choice===key?'checked':''}> ${label}</label>`).join('')}</fieldset>`+
        (item.kind==='project'?area('reason','Justification (obligatoire en cas de vote contre)',item.myVote?.reason):''),
        item.myVote?'Modifier mon vote':'Enregistrer mon vote'):`<p>${escape(voteRestriction(item,state))}</p>`}</section>`:'';
    const response=item.response;
    const treatment=response?`<p>Réponse du CA <strong>${outcomes[response.decision]}</strong> · ${dateTime(response.at)}</p>
      <p class="association-text">${escape(response.message)}</p>
      ${response.reason?`<p>Motif de la décision · ${escape(response.reason)}</p>`:''}
      ${item.tally?.outcome&&item.tally.outcome!==response.decision?'<p>La décision du CA diffère du résultat du scrutin.</p>':''}
      ${response.reference?`<p>Référence · ${escape(response.reference)}</p>`:''}`:'';
    const disposition=item.disposition?`<p>Suivi du CA · ${dispositions[item.disposition.decision]} ·
      ${escape(item.disposition.date)} ${linksMarkup(item.disposition.link)||''} ${escape(item.disposition.reason)}</p>`:'';
    const publicationHistory=item.publicationHistory?.length?`<details><summary>Historique de publication</summary><ul>
      ${item.publicationHistory.map(entry=>`<li>${dateTime(entry.at)} · ${dispositions[entry.decision]||''} · ${escape(entry.reason)}
        ${escape(entry.date)} ${linksMarkup(entry.link)||''}</li>`).join('')}</ul></details>`:'';
    const refusalNotes=item.refusals?.length?`<details><summary>Motifs de refus sans attribution</summary>
      <p>Le texte peut permettre d’identifier son auteur.</p><ul>${item.refusals.map(r=>`<li>${escape(r)}</li>`).join('')}</ul></details>`:'';
    return `<section class="association-card" data-proposal-detail><h2 tabindex="-1">${escape(c.title)}</h2>
      ${authorLine(item)}
      ${withdrawn?`<p><strong>Proposition retirée</strong> · ${dateTime(item.withdrawn_at)}</p>
        <p>${item.withdrawal_kind==='administrator'?'Retrait par l’administration technique':'Retrait par l’auteur'} · ${escape(item.withdrawn_reason)}</p>`:''}
      ${!withdrawn&&item.kind==='project'&&item.opened_at&&!response?'<p><strong>En cours de traitement</strong></p>':''}
      <p class="association-text">${escape(c.description)}</p>
      ${[['But',c.goal],['Besoins',c.needs],['Notes',c.notes]].filter(([,v])=>v).map(([label,value])=>
        `<p class="association-text"><strong>${label}</strong> · ${escape(value)}</p>`).join('')}
      ${c.links?`<p class="association-text"><strong>Liens</strong> · ${linksMarkup(c.links)}</p>`:''}
      ${editable?itemEditor(item):''}
      ${files?`<ul>${files}</ul>`:''}
      ${editable?form('attach','<p>PNG, JPEG et WebP jusqu’à 225 Ko, PDF jusqu’à 5 Mio. Pour une vidéo, ajoutez un lien dans le brouillon.</p><label>Pièce jointe<input name="attachment" type="file" accept="image/png,image/jpeg,image/webp,application/pdf" required></label>','Joindre le fichier')+
        button(item.kind==='project'?'Soumettre au CA':'Ouvrir le vote', 'data-open-vote'):''}
      ${!withdrawn&&routePage==='publications'&&item.kind==='publication'&&item.mine&&item.opened_at?button('Préparer une nouvelle version','data-version'):''}
      ${routePage==='votes'&&item.kind==='publication'?button('Ouvrir dans Publications','data-publication-link'):''}
      ${deadline}${tally(item)}
      ${item.president_state==='ambiguous'?'<p>Présidence · À vérifier</p>':''}
      ${item.myVote?`<p>Votre vote · ${voteLabels[item.myVote.choice]}${item.myVote.reason?` · ${escape(item.myVote.reason)}`:''}</p>`:''}
      ${individual}
      ${!withdrawn&&state.board&&item.kind==='project'&&item.opened_at&&!item.closed?`<details><summary>Clôture anticipée du scrutin</summary>
        ${form('close',field('reason','Motif de clôture anticipée','','text',true),'Clôturer par anticipation')}</details>`:''}
      ${treatment}${disposition}${publicationHistory}${refusalNotes}
      ${!withdrawn&&state.board&&item.closed&&item.kind==='project'?'<h3>Réponse collective du CA</h3>'+form(response?'correct':'respond',
        selectDecision({approved:'Approuver',refused:'Refuser'},response?.decision || item.tally.outcome)+
        area('message','Réponse commune',response?.message)+area('reason','Motif de la décision ou de la correction',response?.reason)+
        field('reference','Référence de la décision',response?.reference),response?'Envoyer une correction':'Valider et envoyer la réponse'):''}
      ${state.board&&response?.decision==='approved'?(item.operational_project?
        button('Ouvrir la fiche projet','data-project'):withdrawn?'':button('Préparer la fiche projet','data-prepare')):''}
      ${!withdrawn&&state.board&&item.closed&&item.kind==='publication'?form('disposition',selectDecision(dispositions,item.disposition?.decision)+
        field('reason','Motif',item.disposition?.reason)+field('date','Date de publication',item.disposition?.date,'date')+
        field('link','Lien de publication',item.disposition?.link,'url'),'Enregistrer le suivi'):''}
      ${!withdrawn&&(item.mine||state.admin)?`<details><summary>Retirer ou supprimer cette proposition</summary>
        <p>Le dossier reste dans l’historique. Un projet opérationnel et une publication déjà diffusée restent en place.</p>
        ${item.mine?form('withdraw',area('reason','Motif du retrait','',true),'Retirer ma proposition'):''}
        ${state.admin?form('delete-proposal',area('reason','Motif de la suppression','',true),'Supprimer la proposition'):''}
        </details>`:''}
      ${state.admin&&item.opened_at?`<details><summary>Diagnostic technique des bulletins</summary><p>Les choix sont confidentiels pour les autres comptes et les consultations techniques sont tracées.</p>
        ${form('diagnostic',field('reason','Motif de consultation','','text',true),'Consulter les bulletins')}</details>`:''}</section>`;
  }

  function groupEditor(group) {
    return form('group',field('name','Nom',group?.name,'text',true)+
      selection('kind','Type',option('commission','Commission',group?.kind)+option('working-group','Groupe de travail',group?.kind))+
      area('description','Description',group?.description)+area('mission','Mission',group?.mission)+
      field('starts','Début',group?.starts||today(),'date',true)+field('ends','Fin',group?.ends,'date')+
      selection('member','Coordinateur',memberOptions(group?.coordinator))+
      selection('project','Fiche projet liée',option('','Aucune',group?.project)+
        (getData().projects||[]).map(p=>option(p.id,p.name,group?.project)).join(''))+
      selection('team','Équipe de bénévolat associée',option('','Aucune',group?.team)+
        (getData().hub||[]).filter(p=>p.type==='team').map(p=>option(p.id,p.title,group?.team)).join(''))+
      `<label><input name="permanent" type="checkbox" ${group?.permanent?'checked':''}> Permanent</label>
       <label><input name="archived" type="checkbox" ${group?.archived?'checked':''}> Archivé</label>`,'Enregistrer le groupe',
      `data-group="${group?.id||''}" data-version="${group?.version||0}"`);
  }

  function groups() {
    return `<section class="association-card"><h2>Commissions et groupes de travail</h2>
      ${state.groups.length?state.groups.map(g=>`<article data-group-card="${g.id}"><h3>${escape(g.name)}</h3>
        <p>${g.kind==='commission'?'Commission':'Groupe de travail'} · ${g.permanent?'Permanent':'Provisoire'} · ${g.archived?'Archivé':'Actif'}
          ${state.member&&g.members.includes(state.member)?' · Votre affectation':''}</p>
        <p>${escape(g.starts)}${g.ends?' → '+escape(g.ends):''}</p>
        <p class="association-text">${escape(g.description)}\n${escape(g.mission)}</p>
        <p>${g.coordinator?'Coordination · '+escape(name(g.coordinator))+' · ':''}
          ${g.members.length?g.members.map(id=>escape(name(id))).join(', '):'Aucun membre affecté'}</p>
        ${g.project?`<a href="#projects/${encodeURIComponent(g.project)}">Fiche projet liée</a>`:''}
        ${g.team?`<p><a href="#hub/${encodeURIComponent(g.team)}">Équipe et créneaux de bénévolat</a></p>`:''}
        ${manager()?`<details><summary>Modifier le groupe</summary>${groupEditor(g)}</details>`:''}</article>`).join(''):'<p>Aucun groupe enregistré.</p>'}
      ${manager()?`<details><summary>Créer un groupe</summary>${groupEditor()}</details>`:''}</section>`;
  }

  function termForm(op) {
    return form(op,selection('member','Adhérent',memberOptions())+
      selection('role','Fonction',Object.entries(roles).map(([k,v])=>option(k,v)).join(''))+
      `<div data-term-group hidden>${selection('group','Groupe',option('','Sélectionner')+state.groups.map(g=>option(g.id,g.name)).join(''))}</div>`+
      field('effective','Date d’effet',today(),'date',true)+field('reason','Motif','','text',true)+
      field('reference','Référence du PV ou de la décision (facultative)'),
    op==='appoint'?'Nommer ou affecter':'Retirer la fonction','data-term-form');
  }

  function termHistory() {
    return state.terms.length?`<ul class="member-term-history">${state.terms.map(t=>`<li>
        ${escape(name(t.member))} · ${roles[t.role]} ${escape(state.groups.find(g=>g.id===t.group_id)?.name)} · ${t.starts} → ${t.ends||(t.starts>today()?'à venir':'actif')}
        · ${escape(t.reason)} ${escape(t.reference)} ${escape(t.removal_reason)} ${escape(t.removal_reference)}
        <small>Enregistré par ${escape(t.assigned_by)}${t.removed_by?' · Retiré par '+escape(t.removed_by):''}</small></li>`).join('')}</ul>`:'<p>Aucune fonction enregistrée.</p>';
  }

  function memberLinks() {
    const unlinked=state.accounts.filter(a=>!a.member);
    const linked=state.accounts.filter(a=>a.member);
    return `${unlinked.length?form('link',selection('account','Compte autorisé',unlinked.map(a=>option(a.id,(a.email||a.id)+(a.linkState?' · '+linkIssues[a.linkState]:''))).join(''))+
          selection('member','Fiche adhérent',memberOptions()),'Associer le compte')
        :'<p>Aucun compte actif à associer.</p>'}
        <h3>Comptes déjà associés</h3>
        ${linked.length?`<ul class="member-term-history">${linked.map(a=>`<li>${escape(a.email||a.id)} · ${escape(name(a.member))} · ${escape(linkMethods[a.method]||'')} ${a.linkState?' · '+escape(linkIssues[a.linkState]):''}
          <details><summary>Corriger ce lien</summary>${form('relink',
            `<input type="hidden" name="account" value="${escape(a.id)}"><input type="hidden" name="previousMember" value="${escape(a.member)}">`+
            selection('member','Fiche adhérent correcte',memberOptions(a.member))+field('reason','Motif de correction','','text',true),
            'Corriger la liaison')}</details></li>`).join('')}</ul>`:'<p>Aucun compte associé.</p>'}`;
  }

  function management() {
    const view=memberView==='links'&&!state.admin?'appoint':memberView;
    const editing=view==='appoint'||view==='remove';
    return `<p>Présidence actuelle · ${escape(name(state.president))}</p>
      <div class="actions member-management-actions" role="group" aria-label="Gestion des fonctions et des liaisons">
        ${Object.entries(memberViews).filter(([key])=>key!=='links'||state.admin).map(([key,label])=>
          button(label,`data-member-view="${key}" aria-controls="member-management" aria-pressed="${view===key}"`)).join('')}
      </div>
      <section class="association-card" id="member-management" aria-labelledby="member-management-title">
        <h2 id="member-management-title">${memberViews[view]}</h2>
        ${editing?'<p>Enregistrez une décision déjà prise par l’association.</p>'+termForm(view):view==='history'?termHistory():memberLinks()}
      </section>
      ${state.admin?`<details><summary>Ouvrir une sauvegarde comme archive</summary>
          <p>Le fichier reste consultable par l’administration technique. Les droits, votes, réponses et notifications actifs ne sont pas importés.</p>
          ${form('archive-backup','<label>Sauvegarde associative JSON<input type="file" name="archive" accept=".json,application/json" required></label>','Archiver la sauvegarde')}
          <ul>${state.archives.map(a=>`<li>${button('Télécharger l’archive du '+dateTime(a.created_at),`data-archive="${a.fingerprint}"`)}</li>`).join('')}</ul>
        </details>`:''}`;
  }

  const visibleNotices=(notifications=[])=>notifications.filter(n=>!dismissedNotices.has(n.key));
  function noticeRows() {
    return visibleNotices(state.notifications).map(n=>`<li>
      <div>${n.priority?'<strong>Priorité</strong> · ':''}${n.read?'Lue':'Non lue'}</div>
      ${n.linkIssue?`<p>${escape(linkIssues[n.linkIssue])}</p>`:''}
      <div class="actions">
        ${button(escape(n.label),`data-notice-open="${escape(n.key)}"`)}
        ${button(n.read?'Marquer comme non lue':'Marquer comme lue',`data-notice-read="${escape(n.key)}"`)}
        ${button('Supprimer',`data-notice-dismiss="${escape(n.key)}" aria-label="Supprimer la notification ${escape(n.label)}"`)}
      </div>
    </li>`).join('')||'<li>Aucune notification.</li>';
  }

  function refreshNoticeRows(index,control='[data-notice-open]') {
    const list=app.querySelector('[data-notice-list]');
    if(!list)return;
    list.innerHTML=noticeRows();
    if(index!==undefined){
      const row=list.children[index]||list.lastElementChild;
      (row?.querySelector(control)||app.querySelector('#notice-list-title'))?.focus({preventScroll:true});
    }
  }

  function render() {
    let items=state.items.filter(item=>{
      if(item.tombstone)return false;
      if(showWithdrawn)return Boolean(item.withdrawn_at)&&(panel==='queue'?manager():
        item.mine&&item.kind===(panel==='publications'?'publication':'project'));
      if(item.withdrawn_at)return false;
      if(panel==='mine')return item.mine&&item.kind==='project';
      if(panel==='publications')return publicationView==='mine'?item.mine&&item.kind==='publication':approvedPublication(item);
      if(panel==='votes')return voteView==='mine'?Boolean(item.myVote):!item.closed&&item.opened_at&&item.eligibleToVote;
      return panel==='queue'&&manager()&&(state.admin||(item.opened_at&&(item.kind==='project'||item.closed)));
    });
    if(panel==='queue')items=items.sort((a,b)=>Number(Boolean(a.response||a.disposition))-Number(Boolean(b.response||b.disposition)));
    const current=state.items.find(i=>i.id===selected);
    const voteSettingsOpen=app.querySelector('[data-vote-settings]')?.open;
    app.innerHTML=`<div class="heading"><h1>${pageTitles[routePage]}</h1>${button('Actualiser','data-reload')}</div>
      <p>${state.member?'Adhérent · '+escape(name(state.member)):'Compte sans fiche d’adhérent liée. '+escape(linkIssues[state.linkState]||'La liaison reste à vérifier.')+' Demandez une vérification à l’administration technique pour proposer ou voter.'}
        ${state.board?' · Membre du CA':''}${state.isPresident?' · Présidence':''}${state.admin?' · Administration technique':''}</p>
      <p data-assoc-message role="status"></p>
      ${['queue','manage'].includes(panel)&&!manager()?'<p>Accès réservé au CA et à l’administration technique.</p>':''}
      ${panel==='votes'?`<div class="actions">
        ${button('Votes en cours',`data-vote-view="open" aria-pressed="${voteView==='open'}"`)}
        ${button('Mes votes',`data-vote-view="mine" aria-pressed="${voteView==='mine'}"`)}
      </div>`:''}
      ${panel==='votes'&&state.board?`<details class="association-card" data-vote-settings ${voteSettingsOpen?'open':''}>
        <summary>Réglage de la durée</summary><p>Le réglage s’applique aux prochains scrutins de publication.</p>
        ${form('duration',`<label>Durée des nouveaux votes de publication (heures)<input type="number" min="1" max="8760" name="hours" value="${state.hours}" required></label>`,'Enregistrer la durée')}
      </details>`:''}
      ${panel==='publications'?`<div class="actions">
        ${state.member?button('Proposer une publication','data-new="publication"'):''}
        ${button('Publications validées',`data-publication-view="approved" aria-pressed="${!showWithdrawn&&publicationView==='approved'}"`)}
        ${button('Mes propositions',`data-publication-view="mine" aria-pressed="${!showWithdrawn&&publicationView==='mine'}"`)}
      </div>`:''}
      ${(panel==='mine'||panel==='queue'&&manager()||panel==='publications'&&publicationView==='mine')?
        button(showWithdrawn?'Revenir aux dossiers courants':'Propositions retirées','data-withdrawn-view'):''}
      ${panel==='manage'&&manager()?management():''}${panel==='groups'?groups():''}
      ${panel==='notifications'?`<h2>Actions à traiter</h2><ul>${(state.actions||[]).map(a=>`<li>${button(escape(a.title),
        a.kind==='task'?`data-task="${escape(a.id)}"`:`data-item="${escape(a.id)}"`)} · ${a.kind==='task'?'Tâche':'Vote à donner'}</li>`).join('')||'<li>Aucune action à traiter.</li>'}</ul>
      <h2 id="notice-list-title" tabindex="-1">Informations</h2><ul data-notice-list>${noticeRows()}</ul>`:''}
      ${draftKind?itemEditor():current?detail(current):''}
      ${['mine','publications','queue','votes'].includes(panel)?`<div class="actions">
        ${state.member&&panel==='mine'?button('Proposer un projet','data-new="project"'):''}
        <label>Rechercher <input data-assoc-search type="search"></label>
        ${selection('associationStatus','Filtrer par état',option('','Tous les états')+Object.entries(filters).map(([k,v])=>option(k,v)).join(''))}</div>
        <ul data-assoc-items>${items.map(i=>`<li data-title="${escape(i.content.title)}" data-status="${i.withdrawn_at?'':i.response||i.disposition?'handled':i.closed?
          (i.kind==='project'?'waiting':'closed'):i.opened_at?'open':'draft'}">${button(escape(i.content.title),`data-item="${i.id}"`)}
          ${i.withdrawn_at?'Proposition retirée':i.response?outcomes[i.response.decision]:i.closed?
            (i.kind==='project'?'Réponse à transmettre':outcomes[i.tally.outcome]+(i.tally.voters===0?' · Aucun vote':'')):
            i.opened_at?'Vote ouvert':'Brouillon'}${panel==='publications'&&approvedPublication(i)?' · '+(i.disposition?.decision==='published'?'Publiée':'À publier'):i.disposition?' · '+dispositions[i.disposition.decision]:''}${panel==='votes'&&i.myVote?' · Votre choix : '+voteLabels[i.myVote.choice]:''}${authorLine(i)}${i.deadline&&!i.withdrawn_at?`<small>${deadlineText(i)}</small>`:''}</li>`).join('')||'<li>Aucun dossier dans cette vue.</li>'}</ul>`:''}`;
    const term=app.querySelector('[data-term-form]');
    if(term){
      const updateGroup=()=>{
        const applies=term.elements.role.value==='group';
        term.querySelector('[data-term-group]').hidden=!applies;
        term.elements.group.required=applies;
        term.elements.group.disabled=!applies;
      };
      term.elements.role.addEventListener('change',updateGroup);
      updateGroup();
    }
    const ballot=app.querySelector('[data-assoc-form="vote"]');
    if(ballot?.elements.reason){
      const updateReason=()=>{ballot.elements.reason.required=ballot.elements.choice.value==='against';};
      ballot.addEventListener('change',updateReason);
      updateReason();
    }
    const search=app.querySelector('[data-assoc-search]');
    const filter=app.querySelector('[name=associationStatus]');
    if(search&&filter){
      const update=()=>{
        const query=search.value.toLocaleLowerCase('fr');
        app.querySelectorAll('[data-title]').forEach(row=>{
          row.hidden=(!row.dataset.title.toLocaleLowerCase('fr').includes(query))||
            Boolean(filter.value&&row.dataset.status!==filter.value);
        });
      };
      search.addEventListener('input',update);
      filter.addEventListener('change',update);
    }
  }

  async function load() {
    const token=++generation;
    const next=await api({op:'list'});
    if(token!==generation||!isActive())return;
    state=next;
    countGeneration++;
    updateIndicators(next);
    render();
  }

  async function perform(element,operation) {
    element.disabled=true;
    const message=app.querySelector('[data-assoc-message]');
    try {
      await operation();
    } catch(error) {
      if(isActive()&&message)message.textContent=error.message;
    } finally {
      element.disabled=false;
    }
  }

  function command(input,source) {
    const serialized=JSON.stringify(input);
    if(source.associationRequest?.serialized!==serialized)
      source.associationRequest={serialized,id:crypto.randomUUID()};
    return api({...input,request:source.associationRequest.id});
  }

  async function markNoticeRead(notice,read,source,index) {
    await command({op:'read',item:notice.item||undefined,event:notice.key,read},source);
    countGeneration++;
    const current=state.notifications.find(n=>n.key===notice.key);
    if(current)current.read=read;
    updateIndicators(state);
    refreshNoticeRows(index,'[data-notice-read]');
  }

  function showItem(id) {
    selected=id;draftKind=null;revisionFrom=null;
    history.replaceState(null,'','#'+routePage+'/'+id);
    render();
    app.querySelector('[data-proposal-detail] h2')?.focus();
  }

  function leave(){
    if(!unsaved)return true;
    if(!confirm('Ce formulaire contient une saisie non enregistrée. Quitter le formulaire ?'))return false;
    unsaved=false;
    return true;
  }
  app.addEventListener('input',event=>{
    if(isActive()&&event.target.closest('[data-assoc-form]'))unsaved=true;
  });
  app.addEventListener('submit',event=>{
    const f=event.target;
    if(!f.dataset.assocForm || !isActive())return;
    event.preventDefault();
    const submitter=event.submitter || f.querySelector('button');
    const item=state.items.find(i=>i.id===selected);
    const op=f.dataset.assocForm;
    const values=Object.fromEntries(new FormData(f));
    perform(submitter,async()=>{
      let input={op,item:item?.id,...values};
      if(op==='draft'){
        const id=item?.id || (f.dataset.draftId ||= crypto.randomUUID());
        input={op,item:id,version:item?.version||0,kind:f.dataset.kind,content:values,...(revisionFrom?{previous:revisionFrom.id}:{})};
      }
      if(op==='group'){
        input={...values,op,group:f.dataset.group||(f.dataset.newGroup ||= crypto.randomUUID()),version:Number(f.dataset.version),
          permanent:!!values.permanent,archived:!!values.archived};
      }
      if(op==='attach'){
        const file=values.attachment;
        if(file.type.startsWith('video/')||file.size>8000000)throw Error('Fichier trop volumineux. Pour une vidéo, ajoutez un lien.');
        input={op,item:item.id,version:item.version,...await filePayload(file)};
      }
      if(op==='archive-backup'){
        const file=values.archive;
        if(file.size>20_000_000)throw Error('Archive trop volumineuse pour l’interface. Utilisez une sauvegarde PostgreSQL isolée.');
        const text=await file.text(), parsed=JSON.parse(text);
        input={op,archive:parsed.format==='vsv-documents'?decodeBackup(text).associationArchive:parsed};
      }
      if(op==='duration')input.expectedHours=state.hours;
      if(op==='correct')input.expected=item.response.at;
      if(op==='disposition')input.expected=item.disposition?.at;
      if(op==='close'&&!confirm('Clôturer maintenant prive les autres membres du CA du temps restant. Confirmer ?'))return;
      if(['respond','correct'].includes(op)&&!confirm(values.decision==='refused'?
        'Confirmez-vous que cette réponse exprime la position retenue par le CA ?':'Rendre cette réponse disponible à l’auteur ?'))return;
      if(['withdraw','delete-proposal'].includes(op)){
        if(!confirm('Confirmer le retrait de la proposition et l’arrêt de tout vote ? Le dossier sera conservé dans l’historique.'))return;
        input.version=item.version;
      }
      if(['close','respond','correct','withdraw','delete-proposal'].includes(op))input.confirmed=true;
      const result=await command(input,f);
      if(!isActive())return;
      unsaved=false;
      if(op==='diagnostic'){
        const output=document.createElement('pre');
        output.textContent=result.ballots.map(v=>`${name(v.member)} · ${voteLabels[v.choice]} · ${v.reason}`).join('\n')||'Aucun bulletin.';
        f.after(output);
        return;
      }
      if(op==='draft'){
        selected=input.item;draftKind=null;revisionFrom=null;
        history.replaceState(null,'','#'+routePage+'/'+selected);
      }
      await load();
      app.querySelector('[data-assoc-message]').textContent=op==='vote'?'Vote enregistré sur le serveur.':'Enregistré sur le serveur.';
    });
  });

  app.addEventListener('click',event=>{
    const target=event.target.closest('button');
    if(!isActive()||!target||!state)return;
    const d=target.dataset;
    const item=state.items.find(i=>i.id===selected);
    if(d.task){openDocument('hub',d.task);return;}
    const noticeKey=d.noticeDismiss||d.noticeRead||d.noticeOpen;
    if(noticeKey){
      const notices=visibleNotices(state.notifications);
      const index=notices.findIndex(n=>n.key===noticeKey);
      if(index<0)return;
      const notice=notices[index];
      if(d.noticeDismiss){
        perform(target,async()=>{
          dismissedNotices.add(noticeKey);
          updateIndicators(state);
          refreshNoticeRows(index);
          try{
            await command({op:'dismiss-notification',event:noticeKey},target);
            countGeneration++;
            state.notifications=state.notifications.filter(n=>n.key!==noticeKey);
          }catch(error){
            dismissedNotices.delete(noticeKey);
            updateIndicators(state);
            refreshNoticeRows(index,'[data-notice-dismiss]');
            throw error;
          }
        });
      }else if(d.noticeRead){
        perform(target,()=>markNoticeRead(notice,!notice.read,target,index));
      }else if(leave()){
        if(!notice.read)perform(target,()=>markNoticeRead(notice,true,target));
        if(notice.linkIssue)open(null,'fonctions','links').then(()=>app.querySelector('[data-member-view="links"]')?.focus());
        else if(notice.group)open(null,'commissions').then(()=>app.querySelector(`[data-group-card="${notice.group}"]`)?.scrollIntoView());
        else showItem(notice.item);
      }
      return;
    }
    if(d.memberView){
      if(d.memberView===memberView||!leave())return;
      memberView=d.memberView;
      render();
      app.querySelector('[data-member-view][aria-pressed="true"]')?.focus();
      return;
    }
    if(d.voteView){if(!leave())return;voteView=d.voteView;selected=null;draftKind=null;render();return;}
    if(d.publicationView||'withdrawnView' in d){
      if(!leave())return;
      showWithdrawn=d.publicationView?false:!showWithdrawn;
      if(d.publicationView)publicationView=d.publicationView;
      selected=null;draftKind=null;revisionFrom=null;
      history.replaceState(null,'','#'+routePage);render();return;
    }
    if(d.new){
      if(!leave())return;
      showWithdrawn=false;
      if(d.new==='publication')publicationView='mine';
      selected=null;draftKind=d.new;revisionFrom=null;
      history.replaceState(null,'','#'+routePage);render();return;
    }
    if('publicationLink' in d){if(leave())open(item.id,'publications');return;}
    if(d.item){if(leave())showItem(d.item);return;}
    if('version' in d){if(!leave())return;showWithdrawn=false;publicationView='mine';revisionFrom=item;selected=null;draftKind='publication';render();return;}
    if('project' in d){openDocument('projects',item.operational_project);return;}
    if('reload' in d){if(!leave())return;perform(target,load);return;}
    if(d.archive){
      perform(target,async()=>{
        const data=await api({op:'archive-download',fingerprint:d.archive});
        download('vsv-association-archive-confidentielle.json',new Blob([JSON.stringify(data,null,2)],{type:'application/json'}));
      });
      return;
    }
    if(d.file||d.image){
      perform(target,async()=>{
        const file=await api({op:'file',item:item.id,file:d.file||d.image});
        const blob=new Blob([Uint8Array.from(atob(file.base64),c=>c.charCodeAt(0))],{type:file.mime});
        if(d.image){
          const image=document.createElement('img');
          const url=URL.createObjectURL(blob);
          image.alt=file.name;
          image.className='association-image';
          image.onload=image.onerror=()=>URL.revokeObjectURL(url);
          image.src=url;
          target.after(image);
        }else download(file.name,blob);
      });
      return;
    }
    if(!('openVote' in d || d.detach || 'prepare' in d))return;
    if(!leave())return;
    perform(target,async()=>{
      if('openVote' in d&&!confirm('Ouvrir le scrutin sur le contenu et les pièces affichés ?'))return;
      if('prepare' in d&&!confirm('Créer une fiche projet opérationnelle à partir de cette proposition ?'))return;
      await command({op:d.detach?'detach':'prepare' in d?'prepare':'open',item:item.id,version:item.version,...(d.detach?{file:d.detach}:{})},target);
      if('prepare' in d)await shared().refresh();
      if(isActive())await load();
    });
  });

  async function open(id=null,page='vie-associative',view='appoint') {
    routePage=page;panel={propositions:'mine',publications:'publications',votes:'votes',notifications:'notifications',commissions:'groups','suivi-ca':'queue',fonctions:'manage'}[page]||'mine';
    voteView='open';publicationView='approved';memberView=view;showWithdrawn=false;unsaved=false;
    navigation(page);
    selected=id;draftKind=null;revisionFrom=null;
    if(id)history.replaceState(null,'','#'+page+'/'+encodeURIComponent(id));
    app.innerHTML='<h1>Vie associative</h1><p role="status">Chargement…</p>';
    try {
      await load();
    } catch(e) {
      if(isActive())app.querySelector('[role=status]').textContent=e.message;
    }
  }

  function updateIndicators(data){
    const badge=document.querySelector('#association-notifications [data-action-count]');
    if(badge){
      badge.textContent=String(notificationCount({...data,notifications:visibleNotices(data.notifications)}));
      badge.setAttribute('aria-label',badge.textContent+' éléments à traiter ou non lus');
    }
    document.querySelectorAll('[data-nav="suivi-ca"],[data-nav="fonctions"]').forEach(button=>{
      button.hidden=!(data.board||data.admin);
    });
  }

  async function refreshCount(){
    const generation=++countGeneration;
    try{
      const page=routePage;
      const canRefreshList=()=>isActive()&&routePage===page&&
        ['mine','publications','votes','queue','notifications'].includes(panel)&&!unsaved&&!draftKind&&selected===null;
      const onList=canRefreshList();
      const data=await api({op:onList?'list':'notifications'});
      if(generation!==countGeneration)return;
      updateIndicators(data);
      const relevant=s=>page==='notifications'?[s?.actions,s?.notifications]:page==='votes'?[s?.items,s?.board,s?.hours]:s?.items;
      if(onList&&canRefreshList()&&JSON.stringify(relevant(state))!==JSON.stringify(relevant(data))){
        const active=app.contains(document.activeElement)?document.activeElement:null;
        const searchValue=app.querySelector('[data-assoc-search]')?.value;
        const filterValue=app.querySelector('[name=associationStatus]')?.value;
        state=data;
        render();
        const search=app.querySelector('[data-assoc-search]'),filter=app.querySelector('[name=associationStatus]');
        if(search&&filter){
          search.value=searchValue||'';
          filter.value=filterValue||'';
          search.dispatchEvent(new Event('input'));
        }
        if(active instanceof HTMLButtonElement){
          const identity=JSON.stringify(active.dataset);
          [...app.querySelectorAll('button')].find(button=>JSON.stringify(button.dataset)===identity)?.focus({preventScroll:true});
        }
      }
    }catch{
      const badge=document.querySelector('#association-notifications [data-action-count]');
      if(badge&&generation===countGeneration)badge.textContent='—';
    }
  }
  return {open,leave,refreshCount,hasUnsaved:()=>unsaved};
}
