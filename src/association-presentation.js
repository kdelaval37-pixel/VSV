export function voteTimeRemaining(milliseconds){
  if(!Number.isFinite(milliseconds)||milliseconds<=0)return 'Vote clos';
  if(milliseconds<60000)return 'moins d’une minute';
  const minutes=Math.floor(milliseconds/60000);
  return minutes<60?`${minutes} min`:`${Math.floor(minutes/60)} h ${minutes%60} min`;
}

export function notificationCount({actions=[],notifications=[]}){
  return new Set([
    ...actions.map(a=>`${a.kind==='vote'?'item':a.kind}:${a.id}`),
    ...notifications.filter(n=>!n.read).map(n=>n.item?`item:${n.item}`:n.group?`group:${n.group}`:n.key)
  ]).size;
}

export function voteRestriction(item,state){
  if(!state.member)return 'Ce compte n’est lié à aucune fiche d’adhérent active. Demandez à l’administration technique de vérifier la liaison.';
  if(item.kind==='project'&&!state.board)return 'Ce vote est réservé aux membres du CA en exercice.';
  if(!item.inElectorate)return 'Votre fiche ne figure pas dans la liste des personnes habilitées enregistrée à l’ouverture de ce scrutin.';
  return 'Votre compte n’est pas habilité à voter sur ce scrutin.';
}
