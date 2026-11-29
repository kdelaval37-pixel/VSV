begin;

create function public.vsv_admit_publication_voter(p_actor uuid) returns void
language plpgsql security definer set search_path='' as $admit$
declare member_id text;
        admitted_at timestamptz;
begin
  select public.vsv_association_member(a.user_id) into member_id
    from public.vsv_access a where a.user_id=p_actor and a.active;
  -- Regular list refreshes do not need an exclusive lock once the member is enrolled.
  if member_id is null or not exists(
    select 1 from public.vsv_association_items i where i.kind='publication'
      and i.opened_at is not null and i.withdrawn_at is null and i.final_tally is null
      and coalesce(i.early_at,i.deadline)>clock_timestamp()
      and not exists(select 1 from public.vsv_association_electors e where e.item=i.id and e.member=member_id)
  ) then return; end if;

  -- Serialize admission with opening, closing, withdrawal and access changes.
  perform 1 from public.vsv_clock where id for update;
  admitted_at := clock_timestamp();
  select public.vsv_association_member(a.user_id) into member_id
    from public.vsv_access a where a.user_id=p_actor and a.active;
  if member_id is null then return; end if;
  insert into public.vsv_association_electors(item,member)
    select i.id,member_id from public.vsv_association_items i where i.kind='publication'
      and i.opened_at is not null and i.withdrawn_at is null and i.final_tally is null
      and coalesce(i.early_at,i.deadline)>admitted_at
    on conflict on constraint vsv_association_electors_pkey do nothing;
  if found then update public.vsv_clock set revision=revision+1 where id; end if;
end
$admit$;

create function public.vsv_admit_linked_publication_voter() returns trigger
language plpgsql set search_path='' as $link$
begin
  perform public.vsv_admit_publication_voter(new.actor);
  return null;
end
$link$;
create trigger vsv_admit_linked_publication_voter
  after insert or update of member on public.vsv_association_links
  for each row execute function public.vsv_admit_linked_publication_voter();

-- Also reconcile accounts that were already linked under the previous opening-only rule.
alter function public.vsv_association(uuid,jsonb) rename to vsv_association_before_late_voters;
create function public.vsv_association(p_actor uuid,p jsonb) returns jsonb
language plpgsql security definer set search_path='' as $association$
begin
  if p->>'op' in ('list','profile') or (p->>'op'='vote' and exists(
    select 1 from public.vsv_association_items i
    where i.id=nullif(p->>'item','')::uuid and i.kind='publication'
  )) then
    perform public.vsv_admit_publication_voter(p_actor);
  end if;
  return public.vsv_association_before_late_voters(p_actor,p);
end
$association$;

revoke all on function public.vsv_admit_publication_voter(uuid),public.vsv_admit_linked_publication_voter(),
  public.vsv_association_before_late_voters(uuid,jsonb) from public,anon,authenticated,service_role;
revoke all on function public.vsv_association(uuid,jsonb) from public,anon,authenticated;
grant execute on function public.vsv_association(uuid,jsonb) to service_role;

commit;
