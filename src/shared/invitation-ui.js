import {esc,table} from '../document.js';

export function mountInvitationAdmin(root,store,users,requests,links,report){
  const panel=document.createElement('section');
  const members=(store.read().repositories?.members||[]).filter(m=>!m.archived);
  const label=m=>m.fullName||[m.firstName,m.lastName].filter(Boolean).join(' ');
  panel.innerHTML=`<h3>Invitations multiples</h3>
    <form data-batch><label>Rechercher dans l’annuaire<input type="search" data-directory-search></label>
    <fieldset><legend>Adhérents</legend>${members.map(m=>`<label data-directory-entry><input type="checkbox" name="member" value="${esc(m.id)}"> ${esc(label(m))} · ${esc(m.email||'Adresse absente')}</label>`).join('')}</fieldset>
    <label>Adresses externes (une par ligne)<textarea name="external"></textarea></label>
    <button>Aperçu des destinataires</button></form><div data-batch-result></div>
    <h3>Demandes publiques</h3><ul>${requests.map(r=>`<li>${esc(r.email)} · ${esc(r.requested_at)} · ${esc(r.state)}
      ${r.state==='pending'?`<button data-pick-request="${esc(r.email)}">Préparer une invitation</button> <button data-review-request="${esc(r.email)}">Marquer traitée</button>`:''}</li>`).join('')||'<li>Aucune demande.</li>'}</ul>
    <h3>Droits d’administration technique</h3><p>Ces droits permettent notamment de gérer les accès et les invitations dans VSV. Aucun droit sur le code ou le déploiement.</p>
    <form data-admin-change><label>Rechercher un compte<input type="search" data-account-search></label>
    <label>Autre compte actif<select name="account" required><option value="">Choisir</option>${users.filter(u=>u.active&&u.user_id!==store.actor).map(u=>{
      const member=members.find(m=>m.id===links.find(l=>l.id===u.user_id)?.member);
      return `<option value="${esc(u.user_id)}">${esc(u.email||u.user_id)} · ${esc(member?label(member):'Fiche non liée')} · ${u.technical_admin?'Administrateur':'Accès ordinaire'}</option>`;
    }).join('')}</select></label><label>Changement<select name="granted"><option value="true">Nommer administrateur</option><option value="false">Retirer l’administration</option></select></label>
    <label>Motif<input name="reason" required maxlength="500"></label><button>Confirmer le changement</button></form>`;
  root.prepend(panel);
  const batch=panel.querySelector('[data-batch]');
  const output=panel.querySelector('[data-batch-result]');
  const send=async(button,action,body,done)=>{
    button.disabled=true;
    try{done(await store.call({action,...body}));}catch(error){report(error.message);}
    finally{button.disabled=false;}
  };
  panel.querySelector('[data-directory-search]').oninput=e=>{
    const query=e.target.value.trim().toLowerCase();
    panel.querySelectorAll('[data-directory-entry]').forEach(el=>{el.hidden=!el.textContent.toLowerCase().includes(query);});
  };
  panel.querySelector('[data-account-search]').oninput=e=>{
    const q=e.target.value.trim().toLowerCase();
    for(const opt of panel.querySelector('[name=account]').options)opt.hidden=Boolean(opt.value)&&!opt.textContent.toLowerCase().includes(q);
  };
  batch.oninput=()=>{output.replaceChildren();};
  batch.onsubmit=e=>{
    e.preventDefault();
    const data=new FormData(batch);
    const recipients=[...data.getAll('member').map(memberId=>({memberId})),
      ...data.get('external').split(/\r?\n/).map(email=>email.trim()).filter(Boolean).map(email=>({email}))];
    if(!recipients.length){report('Choisissez au moins un destinataire.');return;}
    send(e.submitter,'invite-preview',{recipients},({rows})=>{
      output.innerHTML=table(['Adresse','État'],rows.map(r=>[r.email,r.state]));
      const confirmButton=document.createElement('button');confirmButton.type='button';confirmButton.textContent='Confirmer l’envoi aux destinataires prêts';
      if(!rows.some(r=>r.state==='prêt'))return;
      output.append(confirmButton);
      confirmButton.onclick=()=>{
        if(!confirm('Envoyer les invitations Supabase aux destinataires prêts de cet aperçu ?'))return;
        send(confirmButton,'invite-batch',{recipients,confirmed:true,expected:rows},result=>{
          output.innerHTML=table(['Adresse','Résultat'],result.rows.map(r=>[r.email,r.state]));
        });
      };
    });
  };
  panel.querySelectorAll('[data-pick-request]').forEach(button=>button.onclick=()=>{
    const external=batch.elements.external;
    external.value=[external.value.trim(),button.dataset.pickRequest].filter(Boolean).join('\n');
    output.replaceChildren();
    external.focus();
  });
  panel.querySelectorAll('[data-review-request]').forEach(button=>button.onclick=()=>{
    send(button,'review-invitation',{email:button.dataset.reviewRequest},()=>{
      const row=button.closest('li');row.append(' · traitée');button.remove();
    });
  });
  let receipt;
  panel.querySelector('[data-admin-change]').onsubmit=e=>{
    e.preventDefault();
    const data=new FormData(e.target);
    const payload={userId:data.get('account'),granted:data.get('granted')==='true',reason:data.get('reason').trim(),confirmed:true};
    const account=e.target.elements.account.selectedOptions[0].textContent;
    if(!confirm(`${payload.granted?'Nommer':'Retirer l’administration de'} ${account} ?`))return;
    const key=JSON.stringify(payload);
    if(receipt?.key!==key)receipt={key,id:crypto.randomUUID()};
    send(e.submitter,'set-technical-admin',{...payload,id:receipt.id},()=>{
      report('Changement enregistré. Rouvrez le panneau pour actualiser les comptes.');
      e.target.reset();
    });
  };
}
