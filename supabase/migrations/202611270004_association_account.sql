begin;

alter table public.vsv_association_links add column method text not null default 'existing'
  check (method in ('existing','manual','verified-email','invitation'));
alter table public.vsv_association_links alter column method set default 'manual';

create table public.vsv_association_link_alerts (
  actor uuid primary key references public.vsv_access(user_id),
  event uuid not null unique default gen_random_uuid(),
  reason text not null,
  recorded_at timestamptz not null default clock_timestamp()
);
create table public.vsv_personal_appearance (
  actor uuid primary key references public.vsv_access(user_id),
  color text not null check (color ~ '^#[0-9a-f]{6}$')
);
alter table public.vsv_association_link_alerts enable row level security;
alter table public.vsv_personal_appearance enable row level security;
revoke all on public.vsv_association_link_alerts,public.vsv_personal_appearance from public,anon,authenticated;

create function public.vsv_normalize_member_email(value text) returns text
language sql immutable set search_path='' as $email$
  select lower(public.vsv_paheko_id(value))
$email$;

alter function public.vsv_commit(uuid,uuid,text,bigint,jsonb,jsonb,text) rename to vsv_commit_before_member_email;
revoke all on function public.vsv_commit_before_member_email(uuid,uuid,text,bigint,jsonb,jsonb,text) from service_role;
create function public.vsv_commit(p_actor uuid,p_id uuid,p_fingerprint text,p_revision bigint,p_changes jsonb,
  p_result jsonb,p_migration text default null) returns jsonb
language plpgsql security definer set search_path='' as $commit$
begin
  if exists(select 1 from jsonb_array_elements(p_changes) c
    where c->>'table'='vsv_references' and c->>'kind'='members') then
    perform 1 from public.vsv_clock where id for update;
    perform public.vsv_assert_actor(p_actor);
    if not exists(select 1 from public.vsv_access a where a.user_id=p_actor and a.technical_admin)
      and exists(
        select 1 from jsonb_array_elements(p_changes) c
        left join public.vsv_references r on r.kind='members' and r.id=c->>'id'
        cross join lateral (select public.vsv_normalize_member_email(r.payload->>'email') as previous,
          case when c->'deleted'='true'::jsonb then '' else
            public.vsv_normalize_member_email(c->'payload'->>'email') end as incoming) e
        where c->>'table'='vsv_references' and c->>'kind'='members' and (
          e.previous<>e.incoming or (e.incoming<>'' and (
            (r.payload->>'activity'='active' and coalesce(r.payload->>'archived','false')<>'true') is distinct from
            (c->'payload'->>'activity'='active' and coalesce(c->'payload'->>'archived','false')<>'true'))))) then
      raise exception 'Le courriel et le statut des fiches utilisées pour la liaison des comptes sont réservés à l’administration technique.';
    end if;
  end if;
  return public.vsv_commit_before_member_email(p_actor,p_id,p_fingerprint,p_revision,p_changes,p_result,p_migration);
end
$commit$;

create function public.vsv_link_verified_member(p_actor uuid) returns void
language plpgsql security definer set search_path='' as $link$
declare
  address text;
  candidate text;
  candidates integer;
  issue text;
begin
  perform 1 from public.vsv_clock where id for update;
  perform public.vsv_assert_actor(p_actor);
  if public.vsv_association_member(p_actor) is not null then
    delete from public.vsv_association_link_alerts where actor=p_actor;
    if found then update public.vsv_clock set revision=revision+1 where id; end if;
    return;
  end if;
  if exists(select 1 from public.vsv_association_links where actor=p_actor) then
    issue := 'linked-inactive';
  else
    select public.vsv_normalize_member_email(email) into address
      from auth.users where id=p_actor and email_confirmed_at is not null;
    if address is null then
      issue := 'email-unverified';
    elsif address='' then
      issue := 'email-missing';
    else
      select count(*),min(r.id) into candidates,candidate
      from public.vsv_references r where r.kind='members' and not r.deleted
        and coalesce(r.payload->>'archived','false')<>'true' and r.payload->>'activity'='active'
        and public.vsv_normalize_member_email(r.payload->>'email')=address;
      if candidates>1 then issue := 'shared-email';
      elsif candidates=0 then issue := 'member-missing';
      elsif exists(select 1 from public.vsv_association_links where member=candidate) then issue := 'already-linked';
      else
        insert into public.vsv_association_links(actor,member,assigned_by,method)
          values(p_actor,candidate,p_actor,'verified-email');
        insert into public.vsv_association_audit(actor,event,subject,detail)
          values(p_actor,'link',candidate,jsonb_build_object('method','verified-email'));
        delete from public.vsv_association_link_alerts where actor=p_actor;
        update public.vsv_clock set revision=revision+1 where id;
        return;
      end if;
    end if;
  end if;
  insert into public.vsv_association_link_alerts(actor,reason) values(p_actor,issue)
    on conflict(actor) do update set reason=excluded.reason,event=excluded.event,recorded_at=excluded.recorded_at
    where vsv_association_link_alerts.reason is distinct from excluded.reason;
  if found then update public.vsv_clock set revision=revision+1 where id; end if;
end
$link$;

create function public.vsv_tag_link_method() returns trigger
language plpgsql set search_path='' as $method$
begin
  if tg_op='UPDATE' and old.member is distinct from new.member then
    new.method := 'manual';
  elsif tg_op='INSERT' and new.method='manual' and new.actor=new.assigned_by and exists(
    select 1 from public.vsv_invitation_requests where invited_user=new.actor and member=new.member and state='sent'
  ) then
    new.method := 'invitation';
  end if;
  return new;
end
$method$;
create trigger vsv_tag_link_method before insert or update on public.vsv_association_links
  for each row execute function public.vsv_tag_link_method();

create function public.vsv_set_personal_color(p_actor uuid,p_color text) returns void
language plpgsql security definer set search_path='' as $color$
begin
  perform 1 from public.vsv_clock where id for update;
  perform public.vsv_assert_actor(p_actor);
  if p_color is null then
    delete from public.vsv_personal_appearance where actor=p_actor;
  elsif p_color !~ '^#[0-9a-fA-F]{6}$' then
    raise exception 'Couleur hexadécimale invalide.';
  else
    insert into public.vsv_personal_appearance(actor,color) values(p_actor,lower(p_color))
    on conflict(actor) do update set color=excluded.color where vsv_personal_appearance.color<>excluded.color;
  end if;
  if found then update public.vsv_clock set revision=revision+1 where id; end if;
end
$color$;

alter function public.vsv_snapshot(uuid) rename to vsv_snapshot_before_personal_color;
revoke all on function public.vsv_snapshot_before_personal_color(uuid) from service_role;
create function public.vsv_snapshot(p_actor uuid) returns jsonb
language sql security definer set search_path='' as $snapshot$
  select public.vsv_snapshot_before_personal_color(p_actor) ||
    jsonb_build_object('personalColor',(select color from public.vsv_personal_appearance where actor=p_actor))
$snapshot$;

alter table public.vsv_association_items
  add column withdrawn_at timestamptz,
  add column withdrawn_by uuid references public.vsv_access(user_id),
  add column withdrawn_reason text,
  add column withdrawal_kind text check (withdrawal_kind in ('author','administrator')),
  add constraint vsv_association_withdrawal_complete check (
    num_nonnulls(withdrawn_at,withdrawn_by,withdrawn_reason,withdrawal_kind) in (0,4));

alter function public.vsv_association_events(text,boolean,timestamptz) rename to vsv_association_events_before_withdrawal;
create function public.vsv_association_events(p_member text,p_board boolean,p_at timestamptz)
returns table(event_key text,item uuid,group_id uuid,event_at timestamptz,label text,priority boolean)
language sql stable set search_path='' as $events$
  select e.* from public.vsv_association_events_before_withdrawal(p_member,p_board,p_at) e
  where not exists(select 1 from public.vsv_association_items i where i.id=e.item and i.withdrawn_at is not null)
$events$;

create function public.vsv_member_link_notices(p_actor uuid) returns jsonb
language sql stable set search_path='' as $alerts$
  select coalesce(jsonb_agg(jsonb_build_object('key','member-link:'||i.event,'linkIssue',i.reason,
    'label','Liaison compte–adhérent à vérifier · '||coalesce(nullif(a.email,''),a.user_id::text),
    'priority',true,'read',r.event is not null) order by i.recorded_at desc),'[]'::jsonb)
  from public.vsv_association_link_alerts i join public.vsv_access a on a.user_id=i.actor
  left join public.vsv_association_read r on r.actor=p_actor and r.event='member-link:'||i.event
  where a.active and public.vsv_association_member(a.user_id) is null
$alerts$;

alter function public.vsv_association(uuid,jsonb) rename to vsv_association_before_withdrawal;
revoke all on function public.vsv_association_before_withdrawal(uuid,jsonb) from service_role;
create function public.vsv_association(p_actor uuid,p jsonb) returns jsonb
language plpgsql security definer set search_path='' as $association$
declare
  op text := p->>'op';
  item_id uuid := nullif(p->>'item','')::uuid;
  request_id uuid;
  item public.vsv_association_items;
  admin boolean;
  board boolean;
  mine boolean;
  member_id text;
  result jsonb;
  file_data jsonb;
  notices jsonb;
  reason text;
  fingerprint text;
  event_key text;
  recorded public.vsv_association_requests;
  at_time timestamptz;
begin
  if op in ('list','profile','file','backup','archive-download') then
    perform 1 from public.vsv_clock where id for share;
  else
    perform 1 from public.vsv_clock where id for update;
  end if;
  perform public.vsv_assert_actor(p_actor);
  select a.technical_admin into admin from public.vsv_access a where a.user_id=p_actor;
  member_id := public.vsv_association_member(p_actor);
  board := public.vsv_association_board(p_actor);

  if op='summary-backup' then
    raise exception 'Utilisez la sauvegarde dans Paramètres.' using errcode='42501';
  elsif op='read' and p->>'event' like 'member-link:%' then
    event_key := p->>'event';
    if not admin or not exists(select 1 from jsonb_array_elements(public.vsv_member_link_notices(p_actor)) n
      where n->>'key'=event_key) then
      raise exception 'Notification inaccessible.' using errcode='42501';
    end if;
    if p->'read'='true'::jsonb then
      insert into public.vsv_association_read values(p_actor,event_key) on conflict do nothing;
    else
      delete from public.vsv_association_read r where r.actor=p_actor and r.event=event_key;
    end if;
    return '{"ok":true}'::jsonb;
  end if;

  if item_id is not null then
    select * into item from public.vsv_association_items where id=item_id;
    mine := coalesce(item.author=member_id,false);
    if op in ('withdraw','delete-proposal') then
      if item.id is null or (op='withdraw' and not mine) or (op='delete-proposal' and not admin) then
        raise exception 'Retrait de la proposition interdit.' using errcode='42501';
      end if;
      reason := btrim(coalesce(p->>'reason',''));
      request_id := nullif(p->>'request','')::uuid;
      if p->'confirmed' is distinct from 'true'::jsonb or reason='' or char_length(reason)>2000 or request_id is null then
        raise exception 'Confirmation, motif et identifiant de requête requis.';
      end if;
      fingerprint := encode(sha256(convert_to(p::text,'UTF8')),'hex');
      select * into recorded from public.vsv_association_requests where id=request_id;
      if found then
        if recorded.actor<>p_actor or recorded.fingerprint<>fingerprint then
          raise exception 'Identifiant de requête déjà utilisé.';
        end if;
        return recorded.result;
      end if;
      if item.withdrawn_at is not null then return '{"ok":true}'::jsonb; end if;
      if (p->>'version')::integer is distinct from item.version then
        raise exception 'Rechargez la version actuelle avant le retrait.';
      end if;
      at_time := clock_timestamp();
      update public.vsv_association_items i set withdrawn_at=at_time,withdrawn_by=p_actor,withdrawn_reason=reason,
        withdrawal_kind=case when op='withdraw' then 'author' else 'administrator' end,
        version=i.version+1,
        early_at=case when i.opened_at is not null and coalesce(i.early_at,i.deadline)>at_time then at_time else i.early_at end,
        final_tally=case when i.opened_at is not null then coalesce(i.final_tally,public.vsv_association_result(i.id)) end
      where i.id=item_id;
      insert into public.vsv_association_audit(actor,event,subject,detail)
        values(p_actor,op,item_id::text,jsonb_build_object('reason',reason));
      result := '{"ok":true}'::jsonb;
      insert into public.vsv_association_requests values(request_id,p_actor,fingerprint,result);
      update public.vsv_clock set revision=revision+1 where id;
      return result;
    end if;
    if op='draft' and p->>'previous' is not null and exists(select 1 from public.vsv_association_items i
      where i.id=(p->>'previous')::uuid and i.author=member_id and i.withdrawn_at is not null) then
      raise exception 'Proposition retirée.';
    end if;
    if item.withdrawn_at is not null and op not in ('file','diagnostic') then
      if not (admin or mine or (item.opened_at is not null and
        (board or (item.kind='publication' and member_id is not null)))) then
        raise exception 'Proposition inaccessible.' using errcode='42501';
      end if;
      raise exception 'Proposition retirée.';
    end if;
    if op='file' and (item.withdrawn_at is not null or (admin and item.opened_at is null)) then
      if not (admin or mine or (board and item.opened_at is not null)) then
        raise exception 'Pièce jointe inaccessible.' using errcode='42501';
      end if;
      select jsonb_build_object('name',f.name,'mime',f.mime,'base64',f.content) into file_data
        from public.vsv_association_files f where f.id=(p->>'file')::uuid and f.item=item_id;
      if not found then raise exception 'Pièce jointe introuvable.'; end if;
      return file_data;
    end if;
  end if;

  result := public.vsv_association_before_withdrawal(p_actor,p);
  if op in ('list','profile') then
    result := result || jsonb_build_object('linkState',case when member_id is null then
      (select i.reason from public.vsv_association_link_alerts i where i.actor=p_actor) end);
    if admin then
      notices := public.vsv_member_link_notices(p_actor);
      result := result || case when op='list' then jsonb_build_object('notifications',notices||(result->'notifications'))
        else jsonb_build_object('unread',(result->>'unread')::integer+
          (select count(*) from jsonb_array_elements(notices) n where n->'read'='false'::jsonb)) end;
    end if;
  end if;
  if op='list' then
    -- Preserve the usual visibility, with a tombstone for former publication readers.
    result := jsonb_set(result,'{items}',coalesce((
      select jsonb_agg(case when j.value->>'withdrawn_at' is not null
        and not (admin or board or j.value->'mine'='true'::jsonb) then
        jsonb_build_object('id',j.value->'id','kind',j.value->'kind','withdrawn_at',j.value->'withdrawn_at',
          'tombstone',true)
        when not admin then j.value-'withdrawn_by' else j.value end order by j.ord)
      from jsonb_array_elements(result->'items') with ordinality j(value,ord)
    ),'[]'::jsonb));
    if admin then
      result := jsonb_set(result,'{items}',(result->'items')||coalesce((
        select jsonb_agg((to_jsonb(i)-'president'-'final_tally')||jsonb_build_object('mine',false,'closed',false,
          'files',(select coalesce(jsonb_agg(jsonb_build_object('id',f.id,'name',f.name,'mime',f.mime)),'[]'::jsonb)
            from public.vsv_association_files f where f.item=i.id)) order by i.created_at desc)
        from public.vsv_association_items i where i.opened_at is null and i.author is distinct from member_id
      ),'[]'::jsonb));
      result := jsonb_set(result,'{accounts}',coalesce((
        select jsonb_agg(a || jsonb_build_object('linkState',i.reason,'method',l.method))
        from jsonb_array_elements(result->'accounts') a
        left join public.vsv_association_link_alerts i on i.actor=(a->>'id')::uuid
          and public.vsv_association_member(i.actor) is null
        left join public.vsv_association_links l on l.actor=(a->>'id')::uuid
      ),'[]'::jsonb));
    end if;
  elsif op='backup' then
    result := result || jsonb_build_object(
      'linkAlerts',(select jsonb_agg(i) from public.vsv_association_link_alerts i),
      'personalAppearance',(select jsonb_agg(s) from public.vsv_personal_appearance s));
  end if;
  return result;
end
$association$;

revoke all on function public.vsv_normalize_member_email(text),
  public.vsv_commit(uuid,uuid,text,bigint,jsonb,jsonb,text),public.vsv_link_verified_member(uuid),public.vsv_tag_link_method(),
  public.vsv_set_personal_color(uuid,text),public.vsv_snapshot(uuid),
  public.vsv_member_link_notices(uuid),public.vsv_association_events(text,boolean,timestamptz),
  public.vsv_association(uuid,jsonb) from public,anon,authenticated;
grant execute on function public.vsv_commit(uuid,uuid,text,bigint,jsonb,jsonb,text),
  public.vsv_link_verified_member(uuid),public.vsv_set_personal_color(uuid,text),
  public.vsv_snapshot(uuid),public.vsv_association(uuid,jsonb) to service_role;
commit;
