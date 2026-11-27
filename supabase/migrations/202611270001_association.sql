begin;

create table public.vsv_association_links (
  actor uuid primary key references public.vsv_access(user_id),
  member text not null unique,
  assigned_by uuid not null references public.vsv_access(user_id),
  assigned_at timestamptz not null default clock_timestamp()
);
create table public.vsv_association_groups (
  id uuid primary key,
  name text not null,
  kind text not null check (kind in ('commission','working-group')),
  description text not null,
  mission text not null,
  permanent boolean not null,
  starts date not null,
  ends date check (ends >= starts),
  archived boolean not null default false,
  coordinator text,
  project text,
  team text unique,
  version integer not null default 1
);
create table public.vsv_association_terms (
  id bigint generated always as identity primary key,
  member text not null,
  role text not null check (role in ('board','president','group')),
  group_id uuid references public.vsv_association_groups,
  starts date not null,
  ends date check (ends >= starts),
  assigned_by uuid not null references public.vsv_access(user_id),
  removed_by uuid references public.vsv_access(user_id),
  reason text not null,
  reference text,
  removal_reason text,
  removal_reference text,
  check ((role='group') = (group_id is not null))
);
create unique index vsv_association_current_president
  on public.vsv_association_terms(role) where role='president' and ends is null;
create unique index vsv_association_current_term
  on public.vsv_association_terms(member,role,coalesce(group_id,'00000000-0000-0000-0000-000000000000'::uuid))
  where ends is null;

create table public.vsv_association_config (
  singleton boolean primary key check(singleton),
  publication_hours integer not null check(publication_hours between 1 and 8760)
);
insert into public.vsv_association_config values(true,24);
create table public.vsv_association_items (
  id uuid primary key,
  kind text not null check(kind in ('project','publication')),
  author text not null,
  content jsonb not null,
  previous uuid references public.vsv_association_items,
  version integer not null default 1,
  created_at timestamptz not null default clock_timestamp(),
  opened_at timestamptz,
  deadline timestamptz,
  duration_hours integer,
  president text,
  president_state text,
  rule text check(rule in ('simple-majority-v1','publication-president-tie-v1')),
  final_tally jsonb,
  early_at timestamptz,
  early_actor uuid references public.vsv_access(user_id),
  early_reason text,
  response jsonb,
  disposition jsonb,
  operational_project text
);
create table public.vsv_association_electors (
  item uuid references public.vsv_association_items,
  member text,
  primary key(item,member)
);
create table public.vsv_association_ballots (
  item uuid,
  member text,
  choice text not null check(choice in ('for','against')),
  reason text not null,
  updated_at timestamptz not null default clock_timestamp(),
  primary key(item,member),
  foreign key(item,member) references public.vsv_association_electors
);
create table public.vsv_association_files (
  id uuid primary key,
  item uuid not null references public.vsv_association_items,
  name text not null,
  mime text not null,
  content text not null
);
create table public.vsv_association_audit (
  id bigint generated always as identity primary key,
  actor uuid not null references public.vsv_access(user_id),
  event text not null,
  subject text,
  detail jsonb not null,
  at timestamptz not null default clock_timestamp()
);
create table public.vsv_association_requests (
  id uuid primary key,
  actor uuid not null references public.vsv_access(user_id),
  fingerprint text not null,
  result jsonb not null
);
create table public.vsv_association_archives (
  fingerprint text primary key,
  data jsonb not null,
  actor uuid not null references public.vsv_access(user_id),
  created_at timestamptz not null default clock_timestamp()
);
create table public.vsv_association_read (
  actor uuid references public.vsv_access(user_id),
  event text,
  primary key(actor,event)
);

do $$
declare name text;
begin
  foreach name in array array['links','groups','terms','config','items','electors','ballots','files','audit','requests','read','archives'] loop
    execute format('alter table public.%I enable row level security','vsv_association_'||name);
    execute format('revoke all on public.%I from public,anon,authenticated','vsv_association_'||name);
  end loop;
end $$;

create function public.vsv_association_member(p_actor uuid) returns text
language sql stable set search_path='' as $$
  select l.member from public.vsv_association_links l
  join public.vsv_references r on r.kind='members' and r.id=l.member and not r.deleted and coalesce(r.payload->>'archived','false')<>'true'
  where l.actor=p_actor
$$;

create function public.vsv_association_board(p_actor uuid) returns boolean
language sql stable set search_path='' as $$
  select exists (
    select 1 from public.vsv_association_terms
    where role='board' and member=public.vsv_association_member(p_actor)
      and starts <= (now() at time zone 'Europe/Paris')::date
      and (ends is null or ends > (now() at time zone 'Europe/Paris')::date)
  )
$$;

create function public.vsv_association_ag_write() returns trigger
language plpgsql set search_path='' as $$
begin
  if tg_op='INSERT' then new.association_ag := true; end if;
  if new.kind in ('convocations','pvs') and not (
    public.vsv_association_board(new.updated_by) or exists (
      select 1 from public.vsv_access where user_id=new.updated_by and active and technical_admin
    )
  ) then
    raise exception 'Écriture des documents d’AG réservée au CA et à la maintenance technique.' using errcode='42501';
  end if;
  return new;
end $$;
alter table public.vsv_documents add column association_ag boolean not null default false;
create trigger vsv_association_ag_write before insert or update on public.vsv_documents
for each row when (new.kind in ('convocations','pvs')) execute function public.vsv_association_ag_write();

create function public.vsv_association_ag_visible(p_kind text,p_new boolean,p_payload jsonb,p_actor uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select not p_new or p_kind not in ('convocations','pvs')
    or coalesce(p_payload->>'status','') in ('Envoyée','Envoyé','Finalisé')
    or public.vsv_association_board(p_actor)
    or exists(select 1 from public.vsv_access where user_id=p_actor and active and technical_admin)
$$;
revoke all on function public.vsv_association_ag_visible(text,boolean,jsonb,uuid) from public,anon;
grant execute on function public.vsv_association_ag_visible(text,boolean,jsonb,uuid) to authenticated;
alter policy active_read on public.vsv_documents using (
  public.vsv_active() and public.vsv_visible_document(kind,id,payload,auth.uid())
  and public.vsv_association_ag_visible(kind,association_ag,payload,auth.uid())
);
create or replace function public.vsv_snapshot(p_actor uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare rows jsonb; rev bigint;
begin
  select revision into rev from public.vsv_clock where id for share;
  perform public.vsv_assert_actor(p_actor);
  select coalesce(jsonb_agg(x order by x."table",x.kind,x.ordinal),'[]') into rows from (
    select 'vsv_documents' as "table",kind,id,payload,version,deleted,ordinal
    from public.vsv_documents where public.vsv_visible_document(kind,id,payload,p_actor)
      and public.vsv_association_ag_visible(kind,association_ag,payload,p_actor)
    union all select 'vsv_references',kind,id,payload,version,deleted,ordinal from public.vsv_references
    union all select 'vsv_operations',kind,id,payload,version,deleted,ordinal from public.vsv_operations
    union all select 'vsv_settings',kind,id,payload,version,deleted,ordinal from public.vsv_settings
  ) x;
  return jsonb_build_object('rows',rows,'revision',rev);
end $$;

create or replace function public.vsv_presence_allowed(p_topic text)
returns boolean language sql stable security definer set search_path='' as $$
  select public.vsv_active() and array_length(string_to_array(p_topic,':'),1)=4
    and split_part(p_topic,':',1)='vsv' and split_part(p_topic,':',2)='doc'
    and exists(select 1 from public.vsv_documents where kind=split_part(p_topic,':',3)
      and id=split_part(p_topic,':',4) and not deleted
      and public.vsv_visible_document(kind,id,payload,auth.uid())
      and public.vsv_association_ag_visible(kind,association_ag,payload,auth.uid()))
$$;

create function public.vsv_association_can_edit_ag(p_actor uuid) returns boolean
language sql stable security definer set search_path='' as $$
  select exists(select 1 from public.vsv_access where user_id=p_actor and active
    and (technical_admin or public.vsv_association_board(p_actor)))
$$;
revoke all on function public.vsv_association_can_edit_ag(uuid) from public,anon,authenticated;
grant execute on function public.vsv_association_can_edit_ag(uuid) to service_role;

create function public.vsv_association_result(p_id uuid) returns jsonb
language sql stable set search_path='' as $$
  with counts as (
    select count(*) as voters, count(*) filter(where choice='for') as yes,
      count(*) filter(where choice='against') as no,
      max(choice) filter(where member=i.president) as tie
    from public.vsv_association_items i
    join public.vsv_association_ballots b on b.item=i.id where i.id=p_id
  ), eligible as (
    select count(*) as members from public.vsv_association_electors where item=p_id
  )
  select jsonb_build_object('eligible',members,'voters',voters,'for',yes,'against',no,
    'nonVoters',members-voters,'tieBreak',case when yes=no and voters>0 then tie end,
    'outcome',case when yes>no or (yes=no and tie='for') then 'approved'
                   when no>yes or (yes=no and tie='against') then 'refused' else 'pending' end)
  from counts cross join eligible
$$;

-- Optional materialization. Clock-based authorization does not depend on a scheduler.
create function public.vsv_association_seal() returns integer
language plpgsql security definer set search_path='' as $$
declare sealed integer;
begin
  perform 1 from public.vsv_clock where id for update;
  update public.vsv_association_items
    set final_tally=public.vsv_association_result(id)
    where final_tally is null and coalesce(early_at,deadline)<=clock_timestamp();
  get diagnostics sealed = row_count;
  return sealed;
end $$;
revoke all on function public.vsv_association_seal() from public,anon,authenticated;
grant execute on function public.vsv_association_seal() to service_role;

create function public.vsv_association_events(p_member text,p_board boolean,p_at timestamptz)
returns table(event_key text,item uuid,group_id uuid,event_at timestamptz,label text,priority boolean)
language sql stable set search_path='' as $$
  select 'submitted:'||i.id,i.id,null::uuid,i.opened_at,'Nouvelle proposition à traiter',true
    from public.vsv_association_items i where p_board and i.kind='project' and i.opened_at is not null
  union all
  select 'closed:'||i.id,i.id,null::uuid,coalesce(i.early_at,i.deadline),
    case when i.kind='project' and i.response is null then 'Vote terminé · réponse à préparer'
         when i.kind='project' then 'Vote de projet terminé' else 'Vote de publication terminé' end,
    case when i.kind='project' then i.response is null else i.disposition is null end
    from public.vsv_association_items i where p_board and coalesce(i.early_at,i.deadline)<=p_at
  union all
  select 'response:'||i.id,i.id,null::uuid,(i.response->>'at')::timestamptz,'Réponse du CA disponible',false
    from public.vsv_association_items i where i.author=p_member and i.response is not null
  union all
  select 'assignment:'||t.id,null::uuid,g.id,
    t.starts::timestamp at time zone 'Europe/Paris','Affectation au groupe '||g.name,false
    from public.vsv_association_terms t join public.vsv_association_groups g on g.id=t.group_id
    where t.member=p_member and t.starts<=(p_at at time zone 'Europe/Paris')::date
$$;
revoke all on function public.vsv_association_events(text,boolean,timestamptz) from public,anon,authenticated;

create function public.vsv_association(p_actor uuid,p jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
<<governance>>
declare
  op text := p->>'op';
  item_id uuid := nullif(p->>'item','')::uuid;
  request_id uuid := nullif(p->>'request','')::uuid;
  target text := nullif(p->>'member','');
  role_name text := p->>'role';
  group_key uuid := nullif(p->>'group','')::uuid;
  actor_member text;
  admin boolean;
  board boolean;
  manager boolean;
  at_time timestamptz;
  effective date;
  proposal public.vsv_association_items;
  group_row public.vsv_association_groups;
  previous_request public.vsv_association_requests;
  previous_vote public.vsv_association_ballots;
  result jsonb := '{"ok":true}';
  content jsonb;
  tally jsonb;
  reasons jsonb;
  eligible_president text;
  president_count integer;
  presiding_member text;
  hours integer;
  closed boolean;
  can_read boolean;
  view_items jsonb;
  notices jsonb;
  notice_id text;
  reason text := btrim(coalesce(p->>'reason',''));
  reference text := nullif(btrim(coalesce(p->>'reference','')),'');
begin
  -- All governance mutations serialize with access suspension and shared-record changes.
  if op is null then raise exception 'Action associative requise.'; end if;
  if op in ('list','profile','file','backup','summary-backup','archive-download') then
    perform 1 from public.vsv_clock where id for share;
  else
    perform 1 from public.vsv_clock where id for update;
  end if;
  perform public.vsv_assert_actor(p_actor);
  at_time := clock_timestamp();
  actor_member := public.vsv_association_member(p_actor);
  select technical_admin into admin from public.vsv_access where user_id=p_actor;
  board := public.vsv_association_board(p_actor);
  manager := admin or board;
  if op in ('list','profile') then
    select count(*),min(t.member) into president_count,presiding_member
    from public.vsv_association_terms t where t.role='president'
      and t.starts<=(at_time at time zone 'Europe/Paris')::date
      and (t.ends is null or t.ends>(at_time at time zone 'Europe/Paris')::date);
  end if;
  if op not in ('list','profile','file','backup','summary-backup','archive-download') then
    if request_id is null then raise exception 'Identifiant de requête requis.'; end if;
    select * into previous_request from public.vsv_association_requests where id=request_id;
    if found then
      if previous_request.actor<>p_actor or previous_request.fingerprint<>encode(sha256(convert_to(p::text,'UTF8')),'hex') then
        raise exception 'Identifiant de requête déjà utilisé.';
      end if;
      if op='diagnostic' then perform public.vsv_assert_actor(p_actor,true); end if;
      return previous_request.result;
    end if;
  end if;

  if item_id is not null then
    select * into proposal from public.vsv_association_items where id=item_id;
  end if;
  can_read := proposal.id is not null and ((manager and proposal.opened_at is not null) or coalesce(proposal.author=actor_member,false)
    or (proposal.opened_at is not null and proposal.kind='publication' and actor_member is not null));
  closed := proposal.opened_at is not null and coalesce(proposal.early_at,proposal.deadline)<=at_time;

  if op='profile' then
    return jsonb_build_object('member',actor_member,'board',board,'admin',admin,
      'isPresident',coalesce(president_count=1 and presiding_member=actor_member,false),
      'unread',(select count(*) from public.vsv_association_events(actor_member,board,at_time) e
        where not exists(select 1 from public.vsv_association_read r where r.actor=p_actor and r.event=e.event_key)));
  elsif op='list' then
    select coalesce(jsonb_agg((to_jsonb(i)-'president'-'content'-'final_tally') ||
      jsonb_build_object('content',i.content,'files',(
        select coalesce(jsonb_agg(jsonb_build_object('id',f.id,'name',f.name,'mime',f.mime)),'[]'::jsonb)
        from public.vsv_association_files f where f.item=i.id
      ),'mine',coalesce(i.author=actor_member,false),'closed',coalesce(coalesce(i.early_at,i.deadline)<=at_time,false),
      'eligibleToVote',(i.kind='publication' or board) and exists(select 1 from public.vsv_association_electors e where e.item=i.id and e.member=actor_member),
      'tally',case when i.opened_at is not null then
        case when coalesce(i.early_at,i.deadline)<=at_time
          and (i.kind='publication' or manager or i.response is not null)
          then coalesce(i.final_tally,public.vsv_association_result(i.id))
          else public.vsv_association_result(i.id)-'outcome'-'tieBreak' end end,
      'myVote',(select jsonb_build_object('choice',b.choice,'reason',b.reason) from public.vsv_association_ballots b
        where b.item=i.id and b.member=actor_member),
      'refusals',case when board and i.kind='project' and coalesce(i.early_at,i.deadline)<=at_time then
        (select jsonb_agg(b.reason order by b.reason) from public.vsv_association_ballots b where b.item=i.id and b.choice='against') end)
      order by i.created_at desc),'[]'::jsonb) into view_items
    from public.vsv_association_items i where (manager and i.opened_at is not null) or i.author=actor_member
      or (i.opened_at is not null and i.kind='publication' and actor_member is not null);
    select coalesce(jsonb_agg(jsonb_build_object('key',e.event_key,'item',e.item,'group',e.group_id,
      'label',e.label,'priority',e.priority,'read',r.event is not null) order by e.event_at desc),'[]'::jsonb)
      into notices from public.vsv_association_events(actor_member,board,at_time) e
      left join public.vsv_association_read r on r.actor=p_actor and r.event=e.event_key;
    return jsonb_build_object('now',at_time,'member',actor_member,'board',board,'admin',admin,
      'president',case president_count when 0 then 'Aucun' when 1 then presiding_member else 'À vérifier' end,
      'isPresident',coalesce(president_count=1 and presiding_member=actor_member,false),
      'hours',(select publication_hours from public.vsv_association_config),
      'items',view_items,'notifications',notices,
      'ownVotes',coalesce((select jsonb_agg(jsonb_build_object('kind',i.kind,'title',i.content->>'title',
          'choice',b.choice,'reason',b.reason,'at',b.updated_at) order by b.updated_at desc)
        from public.vsv_association_ballots b join public.vsv_association_items i on i.id=b.item
        where b.member=actor_member),'[]'::jsonb),
      'groups',coalesce((select jsonb_agg(to_jsonb(g) || jsonb_build_object('members',
        (select coalesce(jsonb_agg(t.member order by t.member),'[]'::jsonb) from public.vsv_association_terms t
         where t.group_id=g.id and t.starts<=(at_time at time zone 'Europe/Paris')::date
           and (t.ends is null or t.ends>(at_time at time zone 'Europe/Paris')::date))) order by name)
        from public.vsv_association_groups g where actor_member is not null or manager),'[]'::jsonb),
      'terms',case when manager then (select coalesce(jsonb_agg(to_jsonb(t) order by id desc),'[]'::jsonb)
        from public.vsv_association_terms t) else '[]'::jsonb end,
      'archives',case when admin then (select coalesce(jsonb_agg(to_jsonb(x) order by x.created_at desc),'[]'::jsonb)
        from (select fingerprint,actor,created_at from public.vsv_association_archives) x) else '[]'::jsonb end,
      'accounts',case when admin then (select coalesce(jsonb_agg(jsonb_build_object('id',a.user_id,'email',a.email,
        'member',l.member) order by a.email),'[]'::jsonb) from public.vsv_access a
        left join public.vsv_association_links l on l.actor=a.user_id where a.active) else '[]'::jsonb end);
  elsif op='summary-backup' then
    content := public.vsv_association(p_actor,'{"op":"list"}'::jsonb);
    select coalesce(jsonb_agg((i.value-'myVote'-'refusals') || jsonb_build_object('files',
      (select coalesce(jsonb_agg(jsonb_build_object('id',f.id,'name',f.name,'mime',f.mime,'base64',f.content)),'[]'::jsonb)
       from public.vsv_association_files f where f.item=(i.value->>'id')::uuid))),'[]'::jsonb)
      into view_items from jsonb_array_elements(content->'items') i;
    return jsonb_build_object('schema','association-summary-v1','items',view_items,'groups',content->'groups',
      'terms',content->'terms','notifications',content->'notifications');
  elsif op='backup' then
    perform public.vsv_assert_actor(p_actor,true);
    insert into public.vsv_association_audit(actor,event,detail) values(p_actor,'backup','{}');
    select jsonb_build_object('schema',1,
      'links',(select jsonb_agg(l) from public.vsv_association_links l),
      'terms',(select jsonb_agg(t) from public.vsv_association_terms t),
      'groups',(select jsonb_agg(g) from public.vsv_association_groups g),
      'items',(select jsonb_agg(i) from public.vsv_association_items i),
      'electors',(select jsonb_agg(e) from public.vsv_association_electors e),
      'ballots',(select jsonb_agg(b) from public.vsv_association_ballots b),
      'audit',(select jsonb_agg(a) from public.vsv_association_audit a),
      'reads',(select jsonb_agg(r) from public.vsv_association_read r),
      'files',(select jsonb_agg(f) from public.vsv_association_files f),
      'settings',(select jsonb_agg(c) from public.vsv_association_config c)) into result;
    return result;
  elsif op='archive-backup' then
    perform public.vsv_assert_actor(p_actor,true);
    content := p->'archive';
    if jsonb_typeof(content) is distinct from 'object' or content->'schema' is distinct from '1'::jsonb
      or exists(select 1 from unnest(array['links','terms','groups','items','electors','ballots','audit','reads','files','settings']) as key
        where not (content ? key) or jsonb_typeof(content->key) not in ('array','null'))
    then raise exception 'Format de sauvegarde associative invalide.'; end if;
    insert into public.vsv_association_archives(fingerprint,data,actor)
      values(encode(sha256(convert_to(content::text,'UTF8')),'hex'),content,p_actor) on conflict do nothing;
    -- The archive remains inert and never enters the live authority or notification tables.
  elsif op='archive-download' then
    perform public.vsv_assert_actor(p_actor,true);
    select a.data into result from public.vsv_association_archives a where a.fingerprint=p->>'fingerprint';
    if not found then raise exception 'Archive introuvable.'; end if;
    insert into public.vsv_association_audit(actor,event,subject,detail)
      values(p_actor,'archive-download',p->>'fingerprint','{}');
    return result;
  elsif op='file' then
    if not can_read then raise exception 'Pièce jointe inaccessible.' using errcode='42501'; end if;
    select jsonb_build_object('name',f.name,'mime',f.mime,'base64',f.content) into result
      from public.vsv_association_files f where f.id=(p->>'file')::uuid and f.item=item_id;
    if not found then raise exception 'Pièce jointe introuvable.'; end if;
    return result;
  elsif op in ('link','relink') then
    perform public.vsv_assert_actor(p_actor,true);
    if not exists(select 1 from public.vsv_references where kind='members' and id=target and not deleted and coalesce(payload->>'archived','false')<>'true') then
      raise exception 'Adhérent introuvable.';
    end if;
    if not exists(select 1 from public.vsv_access where user_id=(p->>'account')::uuid and active)
      then raise exception 'Compte actif requis.'; end if;
    if op='relink' then
      if reason='' then raise exception 'Motif de correction requis.'; end if;
      if exists(select 1 from public.vsv_association_electors where member=p->>'previousMember')
        or exists(select 1 from public.vsv_association_items where author=p->>'previousMember')
        then raise exception 'L’identité est déjà utilisée dans un dossier ou un scrutin.'; end if;
      update public.vsv_association_links set member=target,assigned_by=p_actor,assigned_at=at_time
        where actor=(p->>'account')::uuid and member=p->>'previousMember';
      if not found then raise exception 'Liaison modifiée, rechargez les données.'; end if;
    else
      insert into public.vsv_association_links values((p->>'account')::uuid,target,p_actor,at_time);
    end if;
  elsif op in ('appoint','remove') then
    if not manager then raise exception 'Gestion réservée au CA.' using errcode='42501'; end if;
    effective := (p->>'effective')::date;
    if effective is null or reason='' then
      raise exception 'Indiquez une date d’effet et un motif.';
    end if;
    if role_name is null or role_name not in ('board','president','group') or
      (role_name='group')<>(group_key is not null) then raise exception 'Fonction invalide.'; end if;
    if op='appoint' then
      if not exists(select 1 from public.vsv_references where kind='members' and id=target and not deleted and coalesce(payload->>'archived','false')<>'true')
      then raise exception 'Adhérent introuvable.'; end if;
      if role_name='president' then
        update public.vsv_association_terms set ends=effective,removed_by=p_actor,
          removal_reason=governance.reason,removal_reference=governance.reference where role='president' and ends is null;
      end if;
      if role_name='group' and not exists(select 1 from public.vsv_association_groups where id=group_key and not archived)
      then raise exception 'Groupe actif requis.'; end if;
      if exists(select 1 from public.vsv_association_terms where member=target and role=role_name
        and group_id is not distinct from group_key and ends>effective) then raise exception 'Chevauchement des fonctions.'; end if;
      if role_name='president' and exists(select 1 from public.vsv_association_terms where role='president' and ends>effective)
      then raise exception 'Chevauchement des présidences.'; end if;
      insert into public.vsv_association_terms(member,role,group_id,starts,assigned_by,reason,reference)
        values(target,role_name,group_key,effective,p_actor,reason,reference);
    else
      update public.vsv_association_terms set ends=effective,removed_by=p_actor,removal_reason=governance.reason,
        removal_reference=governance.reference where member=target and role=role_name
        and group_id is not distinct from group_key and ends is null;
      if not found then raise exception 'Fonction active introuvable.'; end if;
    end if;
  elsif op='group' then
    if not manager then raise exception 'Gestion réservée au CA.' using errcode='42501'; end if;
    if nullif(btrim(p->>'name'),'') is null then raise exception 'Nom du groupe requis.'; end if;
    select * into group_row from public.vsv_association_groups where id=group_key;
    if coalesce(group_row.version,0) is distinct from (p->>'version')::integer then raise exception 'Version du groupe modifiée.'; end if;
    if target is not null and not exists(select 1 from public.vsv_references where kind='members' and id=target and not deleted and coalesce(payload->>'archived','false')<>'true')
    then raise exception 'Coordinateur introuvable.'; end if;
    if nullif(p->>'project','') is not null and not exists(
      select 1 from public.vsv_documents where kind='projects' and id=p->>'project' and not deleted)
    then raise exception 'Projet lié introuvable.'; end if;
    if nullif(p->>'team','') is not null and not exists(
      select 1 from public.vsv_documents where kind='hub' and id=p->>'team' and not deleted and payload->>'type'='team')
    then raise exception 'Équipe de bénévolat introuvable.'; end if;
    insert into public.vsv_association_groups(id,name,kind,description,mission,permanent,starts,ends,archived,coordinator,project,team,version)
      values(group_key,p->>'name',p->>'kind',coalesce(p->>'description',''),coalesce(p->>'mission',''),
        (p->>'permanent')::boolean,(p->>'starts')::date,nullif(p->>'ends','')::date,
        coalesce((p->>'archived')::boolean,false),target,nullif(p->>'project',''),nullif(p->>'team',''),coalesce(group_row.version,0)+1)
    on conflict(id) do update set name=excluded.name,kind=excluded.kind,description=excluded.description,
      mission=excluded.mission,permanent=excluded.permanent,starts=excluded.starts,ends=excluded.ends,
      archived=excluded.archived,coordinator=excluded.coordinator,project=excluded.project,team=excluded.team,version=excluded.version;
  elsif op='duration' then
    if not manager then raise exception 'Réglage réservé au CA.' using errcode='42501'; end if;
    update public.vsv_association_config set publication_hours=(p->>'hours')::integer;
  elsif op='draft' then
    if actor_member is null then raise exception 'Associez votre compte à une fiche d’adhérent.' using errcode='42501'; end if;
    if proposal.id is not null and (proposal.author<>actor_member or proposal.opened_at is not null or proposal.kind is distinct from p->>'kind')
    then raise exception 'Ce brouillon ne peut pas être modifié.' using errcode='42501'; end if;
    if coalesce(proposal.version,0) is distinct from (p->>'version')::integer then raise exception 'Version du brouillon modifiée.'; end if;
    content := p->'content';
    if jsonb_typeof(content) is distinct from 'object' or length(content::text)>60000
      or nullif(btrim(content->>'title'),'') is null or exists(
        select 1 from jsonb_each(content) x where x.key not in ('title','description','goal','needs','links','notes')
          or jsonb_typeof(x.value)<>'string') then raise exception 'Titre et contenu valides requis.'; end if;
    if proposal.id is null and p->>'previous' is not null and not exists (
      select 1 from public.vsv_association_items
      where id=(p->>'previous')::uuid and author=actor_member and opened_at is not null and kind='publication' and p->>'kind'='publication'
    ) then raise exception 'Version précédente inaccessible.'; end if;
    insert into public.vsv_association_items(id,kind,author,content,previous) values
      (item_id,p->>'kind',actor_member,content,(p->>'previous')::uuid)
      on conflict(id) do update set content=excluded.content,version=public.vsv_association_items.version+1;
  elsif op='attach' then
    if actor_member is null or proposal.author is distinct from actor_member or proposal.opened_at is not null then
      raise exception 'Brouillon personnel requis.' using errcode='42501';
    end if;
    if p->>'mime' not in ('image/png','image/jpeg','image/webp','application/pdf') or
      length(p->>'base64')>(case when p->>'mime'='application/pdf' then 6990508 else 300000 end)
      then raise exception 'Format ou taille refusé.'; end if;
    if (select count(*) from public.vsv_association_files where item=item_id)>=10 then raise exception 'Dix pièces jointes maximum.'; end if;
    if proposal.version is distinct from (p->>'version')::integer then raise exception 'Version du brouillon modifiée.'; end if;
    insert into public.vsv_association_files values(request_id,item_id,left(p->>'name',150),p->>'mime',p->>'base64');
    update public.vsv_association_items set version=version+1 where id=item_id;
  elsif op='open' then
    if actor_member is null or proposal.author is distinct from actor_member or proposal.opened_at is not null then
      raise exception 'Brouillon personnel requis.' using errcode='42501';
    end if;
    if proposal.version is distinct from (p->>'version')::integer then raise exception 'Rechargez la version actuelle avant de soumettre.'; end if;
    if nullif(btrim(proposal.content->>'description'),'') is null then raise exception 'Le contenu à soumettre est requis.'; end if;
    if proposal.kind='project' then
      hours := 72;
    else
      select publication_hours into hours from public.vsv_association_config;
      select count(*),min(t.member) into president_count,eligible_president from public.vsv_association_terms t
        where t.role='president' and t.starts<=(at_time at time zone 'Europe/Paris')::date
        and (t.ends is null or t.ends>(at_time at time zone 'Europe/Paris')::date);
    end if;
    update public.vsv_association_items set opened_at=at_time,deadline=at_time+make_interval(hours=>hours),
      duration_hours=hours,rule=case when proposal.kind='project' then 'simple-majority-v1'
        else 'publication-president-tie-v1' end,president=case when president_count=1 then eligible_president end,
      president_state=case president_count when 0 then 'absent' when 1 then 'unique' else
        case when proposal.kind='publication' then 'ambiguous' end end where id=item_id;
    insert into public.vsv_association_electors
      select item_id,l.member from public.vsv_association_links l join public.vsv_access a on a.user_id=l.actor
      where a.active and public.vsv_association_member(l.actor) is not null
        and (proposal.kind='publication' or public.vsv_association_board(l.actor));
  elsif op='vote' then
    if proposal.opened_at is null or closed or (proposal.kind='project' and not board) or not exists(
      select 1 from public.vsv_association_electors where item=item_id and member=actor_member
    ) then raise exception 'Vote fermé ou compte non habilité.' using errcode='42501'; end if;
    if proposal.kind='project' and p->>'choice'='against' and reason='' then raise exception 'Justification requise.'; end if;
    select * into previous_vote from public.vsv_association_ballots where item=item_id and member=actor_member;
    if previous_vote.member is not null then
      insert into public.vsv_association_audit(actor,event,subject,detail) values
        (p_actor,'previous-vote',item_id::text,to_jsonb(previous_vote));
    end if;
    insert into public.vsv_association_ballots values(item_id,actor_member,p->>'choice',reason,at_time)
      on conflict on constraint vsv_association_ballots_pkey do update set
        choice=excluded.choice,reason=excluded.reason,updated_at=excluded.updated_at;
  elsif op='close' then
    if not board or proposal.kind is distinct from 'project' or proposal.opened_at is null or closed
      or p->'confirmed' is distinct from 'true'::jsonb or reason=''
    then raise exception 'Clôture anticipée du CA avec confirmation et motif requise.'; end if;
    update public.vsv_association_items set early_at=at_time,early_actor=p_actor,early_reason=reason,
      final_tally=public.vsv_association_result(item_id) where id=item_id;
  elsif op in ('respond','correct','disposition') then
    if not board or not closed then raise exception 'Action réservée au CA après la clôture.' using errcode='42501'; end if;
    tally := coalesce(proposal.final_tally,public.vsv_association_result(item_id));
    if op='disposition' then
      if proposal.kind<>'publication' or coalesce(p->>'decision','') not in ('review','retained','rejected','published')
      then raise exception 'Décision de publication invalide.'; end if;
      if reason='' and ((p->>'decision' in ('retained','published') and tally->>'outcome'<>'approved') or
        (p->>'decision'='rejected' and tally->>'outcome'<>'refused')) then raise exception 'Motif de la décision requis.'; end if;
      if proposal.disposition->>'at' is distinct from nullif(p->>'expected','') then
        raise exception 'Suivi modifié entre-temps. Rechargez le dossier.';
      end if;
      update public.vsv_association_items set final_tally=tally,disposition=jsonb_build_object('decision',p->>'decision',
        'reason',reason,'date',nullif(p->>'date','')::date,'link',p->>'link','at',at_time) where id=item_id;
    else
      if proposal.kind<>'project' or p->'confirmed' is distinct from 'true'::jsonb or
        coalesce(p->>'decision','') not in ('approved','refused') or
        (op='respond')<>(proposal.response is null) then raise exception 'Validation explicite de la réponse requise.'; end if;
      if op='correct' and proposal.response->>'at' is distinct from p->>'expected'
      then raise exception 'Réponse modifiée entre-temps. Rechargez le dossier.'; end if;
      if (p->>'decision'='refused' and nullif(btrim(p->>'message'),'') is null) or
        ((p->>'decision'<>tally->>'outcome' or op='correct') and reason='')
        then raise exception 'Justification ou motif de décision requis.'; end if;
      if proposal.response is not null then
        insert into public.vsv_association_audit(actor,event,subject,detail) values
          (p_actor,'previous-response',item_id::text,proposal.response);
      end if;
      update public.vsv_association_items set final_tally=tally,response=jsonb_build_object('decision',p->>'decision',
        'message',coalesce(p->>'message',''),'reason',reason,'reference',reference,'at',at_time) where id=item_id;
      delete from public.vsv_association_read where event='response:'||item_id::text;
    end if;
  elsif op='prepare' then
    if not board or proposal.kind is distinct from 'project' or proposal.response->>'decision' is distinct from 'approved'
    then raise exception 'Proposition approuvée et droit CA requis.' using errcode='42501'; end if;
    if proposal.operational_project is null then
      content := (p->'template') || jsonb_build_object('id',item_id,'name',proposal.content->>'title',
        'summary',proposal.content->>'description','goals',coalesce(proposal.content->>'goal',''),
        'need',coalesce(proposal.content->>'needs',''),'status','Brouillon','updatedAt',at_time);
      insert into public.vsv_documents(kind,id,payload,updated_by) values('projects',item_id::text,content,p_actor);
      update public.vsv_clock set revision=revision+1 where id;
      update public.vsv_association_items set operational_project=item_id::text where id=item_id;
    end if;
    result := jsonb_build_object('project',item_id);
  elsif op='detach' then
    if actor_member is null or proposal.author is distinct from actor_member or proposal.opened_at is not null
      or proposal.version is distinct from (p->>'version')::integer
    then raise exception 'Brouillon personnel à jour requis.' using errcode='42501'; end if;
    delete from public.vsv_association_files where item=item_id and id=(p->>'file')::uuid;
    update public.vsv_association_items set version=version+1 where id=item_id;
  elsif op='diagnostic' then
    perform public.vsv_assert_actor(p_actor,true);
    if proposal.id is null or reason='' then raise exception 'Scrutin et motif de diagnostic requis.'; end if;
    select jsonb_build_object('ballots',coalesce(jsonb_agg(to_jsonb(b) order by member),'[]'::jsonb))
      into result from public.vsv_association_ballots b where b.item=item_id;
  elsif op='read' then
    notice_id := p->>'event';
    if not exists(select 1 from public.vsv_association_events(actor_member,board,at_time)
      where event_key=notice_id)
    then raise exception 'Notification inaccessible.' using errcode='42501'; end if;
    if p->'read'='true'::jsonb then
      insert into public.vsv_association_read values(p_actor,notice_id) on conflict do nothing;
    else
      delete from public.vsv_association_read where actor=p_actor and event=notice_id;
    end if;
  else
    raise exception 'Action associative inconnue.';
  end if;

  if op in ('appoint','remove','link','relink') then update public.vsv_clock set revision=revision+1 where id; end if;
  if op not in ('read','draft','attach','detach','vote') then
    insert into public.vsv_association_audit(actor,event,subject,detail) values
      (p_actor,op,coalesce(item_id::text,target,group_key::text),case when op='archive-backup' then '{}'::jsonb else p-'request' end);
  end if;
  insert into public.vsv_association_requests values(request_id,p_actor,
    encode(sha256(convert_to(p::text,'UTF8')),'hex'),result);
  return result;
end $$;

revoke all on function public.vsv_association_member(uuid),public.vsv_association_board(uuid),
  public.vsv_association_ag_write(), public.vsv_association_result(uuid),public.vsv_association(uuid,jsonb)
  from public,anon,authenticated;
grant execute on function public.vsv_association(uuid,jsonb) to service_role;
commit;
