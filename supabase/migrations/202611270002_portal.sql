begin;

-- Repair the installed RPC without replacing its existing authorization or receipts.
do $duration$
declare definition text;
        history_key constant text := '''eligibleToVote'',';
        old_sql constant text := 'update public.vsv_association_config set publication_hours=(p->>''hours'')::integer;';
begin
  definition := pg_get_functiondef('public.vsv_association(uuid,jsonb)'::regprocedure);
  if strpos(definition,old_sql)=0 then raise exception 'Version du réglage de durée inattendue'; end if;
  definition := replace(definition,old_sql,$replacement$
    if p ? 'expectedHours' and (p->>'expectedHours')::integer is distinct from
      (select publication_hours from public.vsv_association_config where singleton=true) then
      raise exception 'La durée a changé. Actualisez avant de réessayer.';
    end if;
    update public.vsv_association_config set publication_hours=(p->>'hours')::integer where singleton=true;
  $replacement$);
  if strpos(definition,history_key)=0 then raise exception 'Version de la liste associative inattendue'; end if;
  execute replace(definition,history_key,$history$
    'publicationHistory',case when i.kind='publication' then (
      select coalesce(jsonb_agg(jsonb_build_object('at',a.at,'decision',a.detail->>'decision',
        'reason',a.detail->>'reason','date',a.detail->>'date','link',a.detail->>'link') order by a.at,a.id),'[]'::jsonb)
      from public.vsv_association_audit a where a.event='disposition' and a.subject=i.id::text
    ) end,'eligibleToVote',
  $history$);
end
$duration$;

create function public.vsv_president_board_guard() returns trigger
language plpgsql set search_path='' as $$
begin
  if new.role='president' and tg_op='INSERT' then
    if not exists(select 1 from public.vsv_association_terms t
      where t.member=new.member and t.role='board' and t.starts<=new.starts and t.ends is null) then
      if exists(select 1 from public.vsv_association_terms t where t.member=new.member and t.role='board'
        and (t.ends is null or t.ends>new.starts)) then
        raise exception 'Le mandat CA doit couvrir toute la présidence. Vérifiez ses dates.';
      end if;
      insert into public.vsv_association_terms(member,role,starts,assigned_by,reason)
        values(new.member,'board',new.starts,new.assigned_by,'Appartenance au CA liée à la désignation à la présidence');
      insert into public.vsv_association_audit(actor,event,subject,detail)
        values(new.assigned_by,'president-board',new.member,jsonb_build_object('starts',new.starts));
    end if;
  elsif new.role='board' and tg_op='UPDATE' and new.ends is distinct from old.ends then
    if exists(select 1 from public.vsv_association_terms t where t.member=new.member and t.role='president'
      and (t.ends is null or t.ends>new.ends) and (t.ends is null or t.ends>t.starts)
      and (t.ends is null or t.ends>old.starts)) then
      raise exception 'Traitez la présidence avant de retirer le mandat CA.';
    end if;
  end if;
  return new;
end $$;
revoke all on function public.vsv_president_board_guard() from public,anon,authenticated;
create trigger vsv_president_board_guard before insert or update of ends on public.vsv_association_terms
  for each row execute function public.vsv_president_board_guard();

-- Repair current and scheduled inconsistencies prospectively, recording their original term IDs.
do $repair$
declare t public.vsv_association_terms;
        effective date;
begin
  perform 1 from public.vsv_clock where id for update;
  for t in select * from public.vsv_association_terms p where p.role='president'
    and (p.ends is null or p.ends>(now() at time zone 'Europe/Paris')::date)
    and not exists(select 1 from public.vsv_association_terms b
      where b.member=p.member and b.role='board'
        and b.starts<=greatest(p.starts,(now() at time zone 'Europe/Paris')::date)
        and (b.ends is null or (p.ends is not null and b.ends>=p.ends))) loop
    effective := greatest(t.starts,(now() at time zone 'Europe/Paris')::date);
    if not exists(select 1 from public.vsv_association_terms b where b.member=t.member and b.role='board'
      and (b.ends is null or b.ends>effective) and (t.ends is null or b.starts<t.ends)) then
      insert into public.vsv_association_terms(member,role,starts,ends,assigned_by,reason)
        values(t.member,'board',effective,t.ends,t.assigned_by,'Mise en cohérence du CA par migration');
      insert into public.vsv_association_audit(actor,event,subject,detail)
        values(t.assigned_by,'migration-president-board',t.member,jsonb_build_object('term',t.id,'effective',effective));
    else
      insert into public.vsv_association_audit(actor,event,subject,detail)
        values(t.assigned_by,'migration-president-board-review',t.member,jsonb_build_object('term',t.id,'effective',effective));
    end if;
  end loop;
end
$repair$;

create function public.vsv_change_technical_admin(p_actor uuid,p_target uuid,p_grant boolean,p_reason text,p_request uuid)
returns void language plpgsql security definer set search_path='' as $$
declare target public.vsv_access;
        receipt public.vsv_requests;
        fingerprint text := sha256(convert_to(jsonb_build_array(p_target,p_grant,p_reason)::text,'UTF8'))::text;
begin
  perform 1 from public.vsv_clock where id for update;
  perform public.vsv_assert_actor(p_actor,true);
  if p_target=p_actor or p_grant is null or p_request is null or coalesce(length(btrim(p_reason)),0) not between 1 and 500 then
    raise exception 'Choisissez un autre compte actif et renseignez un motif.';
  end if;
  select * into receipt from public.vsv_requests where id=p_request;
  if found then
    if receipt.actor=p_actor and receipt.fingerprint=fingerprint then return; end if;
    raise exception 'Identifiant de demande déjà utilisé.';
  end if;
  select * into target from public.vsv_access where user_id=p_target;
  if not found or not target.active then raise exception 'Compte autorisé et actif requis.'; end if;
  if target.technical_admin<>p_grant then
    if not p_grant and (select count(*) from public.vsv_access where active and technical_admin)<=1 then
      raise exception 'Conservez au moins un administrateur actif.';
    end if;
    update public.vsv_access set technical_admin=p_grant,updated_at=clock_timestamp() where user_id=p_target;
    insert into public.vsv_association_audit(actor,event,subject,detail)
      values(p_actor,'technical-admin',p_target::text,jsonb_build_object('granted',p_grant,'reason',btrim(p_reason)));
  end if;
  insert into public.vsv_requests(id,actor,fingerprint,result) values(p_request,p_actor,fingerprint,'{"ok":true}');
end $$;
revoke all on function public.vsv_change_technical_admin(uuid,uuid,boolean,text,uuid) from public,anon,authenticated;
grant execute on function public.vsv_change_technical_admin(uuid,uuid,boolean,text,uuid) to service_role;


create table public.vsv_invitation_requests (
  email text primary key,
  member text,
  invited_user uuid,
  requested_at timestamptz not null default clock_timestamp(),
  state text not null default 'pending' check(state in ('pending','reviewed','sending','sent','linked','uncertain'))
);
alter table public.vsv_invitation_requests enable row level security;
revoke all on public.vsv_invitation_requests from public,anon,authenticated;
grant select on public.vsv_invitation_requests to service_role;

create function public.vsv_request_invitation(p_email text,p_auto boolean default false) returns boolean
language plpgsql security definer set search_path='' as $$
declare candidate text;
begin
  perform pg_advisory_xact_lock(19035112);
  if (select count(*) from public.vsv_invitation_requests
    where requested_at>clock_timestamp()-interval '1 hour') >= 30 then return false; end if;
  if p_auto
     and not exists(select 1 from auth.users u where lower(btrim(u.email))=p_email)
     and not exists(select 1 from public.vsv_access a where lower(btrim(a.email))=p_email)
     and not exists(select 1 from public.vsv_invites v where v.email=p_email) then
    select case when count(*)=1 then min(r.id) end into candidate
    from public.vsv_references r where r.kind='members' and not r.deleted
      and coalesce(r.payload->>'archived','false')<>'true'
      and lower(btrim(r.payload->>'email'))=p_email;
    if exists(select 1 from public.vsv_association_links where member=candidate) then candidate:=null; end if;
  end if;
  insert into public.vsv_invitation_requests(email,member,state)
    values(p_email,candidate,case when candidate is null then 'pending' else 'sending' end)
    on conflict(email) do nothing;
  return found and candidate is not null;
end $$;
create function public.vsv_review_invitation(p_actor uuid,p_email text) returns void
language plpgsql security definer set search_path='' as $$
begin
  perform public.vsv_assert_actor(p_actor,true);
  update public.vsv_invitation_requests set state='reviewed' where email=p_email and state='pending';
  if found then
    insert into public.vsv_association_audit(actor,event,subject,detail)
      values(p_actor,'invitation-reviewed',p_email,'{}');
  end if;
end $$;
revoke all on function public.vsv_request_invitation(text,boolean),public.vsv_review_invitation(uuid,text) from public,anon,authenticated;
grant execute on function public.vsv_request_invitation(text,boolean),public.vsv_review_invitation(uuid,text) to service_role;
create function public.vsv_finish_public_invite(p_email text,p_user uuid) returns void
language sql security definer set search_path='' as $$
  update public.vsv_invitation_requests set invited_user=p_user,
    state=case when p_user is null then 'uncertain' else 'sent' end
    where email=p_email and state='sending'
$$;
create function public.vsv_accept_public_invite(p_user uuid) returns boolean
language plpgsql security definer set search_path='' as $$
declare pending public.vsv_invitation_requests;
begin
  perform 1 from public.vsv_clock where id for update;
  if exists(select 1 from public.vsv_access where user_id=p_user) then return false; end if;
  select r.* into pending from public.vsv_invitation_requests r join auth.users u on u.id=r.invited_user
    where r.invited_user=p_user and r.state='sent' and u.email_confirmed_at is not null
      and lower(btrim(u.email))=r.email for update of r;
  if not found or exists(select 1 from public.vsv_access where lower(btrim(email))=pending.email) or
    exists(select 1 from public.vsv_association_links where member=pending.member) or
    (select count(*) from public.vsv_references where kind='members' and not deleted
      and coalesce(payload->>'archived','false')<>'true' and lower(btrim(payload->>'email'))=pending.email)<>1 or
    not exists(select 1 from public.vsv_references where kind='members' and id=pending.member and not deleted
      and coalesce(payload->>'archived','false')<>'true' and lower(btrim(payload->>'email'))=pending.email)
    then return false; end if;
  insert into public.vsv_access(user_id,email,active,technical_admin) values(p_user,pending.email,true,false);
  insert into public.vsv_association_links(actor,member,assigned_by) values(p_user,pending.member,p_user);
  update public.vsv_invitation_requests set state='linked' where email=pending.email;
  update public.vsv_clock set revision=revision+1 where id;
  return true;
end $$;
revoke all on function public.vsv_finish_public_invite(text,uuid),public.vsv_accept_public_invite(uuid) from public,anon,authenticated;
grant execute on function public.vsv_finish_public_invite(text,uuid),public.vsv_accept_public_invite(uuid) to service_role;
create or replace function public.vsv_claim_invite(p_actor uuid,p_email text) returns boolean
language plpgsql security definer set search_path='' as $$
begin
  perform pg_advisory_xact_lock(19035112);
  perform public.vsv_assert_actor(p_actor,true);
  if exists(select 1 from auth.users where lower(btrim(email))=p_email)
    or exists(select 1 from public.vsv_access where lower(btrim(email))=p_email)
    or exists(select 1 from public.vsv_invitation_requests where email=p_email and state in ('sending','sent','linked','uncertain'))
    then return false; end if;
  insert into public.vsv_invites(email,actor,state) values(p_email,p_actor,'pending')
    on conflict(email) do update set state='pending',actor=p_actor,updated_at=now()
    where vsv_invites.state='failed' and vsv_invites.updated_at<now()-interval '1 minute';
  return found;
end $$;
create function public.vsv_invitation_accounts() returns jsonb
language sql security definer set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object('email',coalesce(nullif(a.email,''),u.email),'active',a.active)),'[]'::jsonb)
  from auth.users u left join public.vsv_access a on a.user_id=u.id
$$;
revoke all on function public.vsv_invitation_accounts() from public,anon,authenticated;
grant execute on function public.vsv_invitation_accounts() to service_role;
create function public.vsv_association_actions(p_actor uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare member_id text;
begin
  perform 1 from public.vsv_clock where id for share;
  perform public.vsv_assert_actor(p_actor);
  member_id:=public.vsv_association_member(p_actor);
  return coalesce((
    select jsonb_agg(to_jsonb(a) order by a.kind,a.title,a.id)
    from (
      select 'vote' as kind,i.id::text,i.content->>'title' as title
      from public.vsv_association_items i
      join public.vsv_association_electors e on e.item=i.id and e.member=member_id
      where i.opened_at is not null and coalesce(i.early_at,i.deadline)>clock_timestamp()
        and (i.kind='publication' or public.vsv_association_board(p_actor))
        and not exists(select 1 from public.vsv_association_ballots b where b.item=i.id and b.member=member_id)
      union all
      select 'task',d.id,d.payload->>'title'
      from public.vsv_documents d where d.kind='hub' and not d.deleted
        and d.payload->>'type'='task' and d.payload->>'ownerId'=member_id
        and d.payload->>'status' not in ('Terminé','Validé','Archivé')
        and public.vsv_visible_document(d.kind,d.id,d.payload,p_actor)
    ) a
  ),'[]'::jsonb);
end $$;
revoke all on function public.vsv_association_actions(uuid) from public,anon,authenticated;
grant execute on function public.vsv_association_actions(uuid) to service_role;
commit;
