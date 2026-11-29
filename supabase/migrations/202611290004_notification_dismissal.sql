begin;

create table public.vsv_association_dismissals (
  actor uuid references public.vsv_access(user_id),
  event text,
  primary key(actor,event)
);
alter table public.vsv_association_dismissals enable row level security;
revoke all on public.vsv_association_dismissals from public,anon,authenticated,service_role;

create function public.vsv_association_notice_keys(p_actor uuid,p_at timestamptz)
returns table(event text) language sql stable set search_path='' as $notices$
  select e.event_key from public.vsv_association_events(
    public.vsv_association_member(p_actor),public.vsv_association_board(p_actor),p_at) e
  union all
  select n.value->>'key' from public.vsv_access a
    cross join lateral jsonb_array_elements(public.vsv_member_link_notices(p_actor)) n
    where a.user_id=p_actor and a.active and a.technical_admin
$notices$;
revoke all on function public.vsv_association_notice_keys(uuid,timestamptz) from public,anon,authenticated,service_role;

alter function public.vsv_association(uuid,jsonb) rename to vsv_association_before_dismissal;
create function public.vsv_association(p_actor uuid,p jsonb) returns jsonb
language plpgsql security definer set search_path='' as $association$
declare op text := p->>'op';
        notice_key text := p->>'event';
        result jsonb;
begin
  if op='dismiss-notification' then
    perform 1 from public.vsv_clock where id for update;
    perform public.vsv_assert_actor(p_actor);
    if exists(select 1 from public.vsv_association_dismissals d where d.actor=p_actor and d.event=notice_key) then
      return '{"ok":true}'::jsonb;
    end if;
    if not exists(select 1 from public.vsv_association_notice_keys(p_actor,clock_timestamp()) n where n.event=notice_key) then
      raise exception 'Notification inaccessible.' using errcode='42501';
    end if;
    insert into public.vsv_association_dismissals(actor,event) values(p_actor,notice_key);
    update public.vsv_clock set revision=revision+1 where id;
    return '{"ok":true}'::jsonb;
  end if;

  result := public.vsv_association_before_dismissal(p_actor,p);
  if op='list' then
    return jsonb_set(result,'{notifications}',coalesce((
      select jsonb_agg(n.value order by n.position)
      from jsonb_array_elements(result->'notifications') with ordinality n(value,position)
      where not exists(select 1 from public.vsv_association_dismissals d
        where d.actor=p_actor and d.event=n.value->>'key')
    ),'[]'::jsonb));
  elsif op='profile' then
    return result || jsonb_build_object('unread',(
      select count(*) from public.vsv_association_notice_keys(p_actor,clock_timestamp()) n
      where not exists(select 1 from public.vsv_association_dismissals d where d.actor=p_actor and d.event=n.event)
        and not exists(select 1 from public.vsv_association_read r where r.actor=p_actor and r.event=n.event)
    ));
  elsif op='backup' then
    return result || jsonb_build_object('dismissals',(select jsonb_agg(d) from public.vsv_association_dismissals d));
  end if;
  return result;
end
$association$;

revoke all on function public.vsv_association_before_dismissal(uuid,jsonb) from public,anon,authenticated,service_role;
revoke all on function public.vsv_association(uuid,jsonb) from public,anon,authenticated;
grant execute on function public.vsv_association(uuid,jsonb) to service_role;

commit;
