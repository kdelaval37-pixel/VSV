begin;

alter function public.vsv_association(uuid,jsonb) rename to vsv_association_before_board_duration;
create function public.vsv_association(p_actor uuid,p jsonb) returns jsonb
language plpgsql security definer set search_path='' as $association$
begin
  if p->>'op'='duration' then
    -- Serialize the mandate check with appointments, removals and suspensions.
    perform 1 from public.vsv_clock where id for update;
    perform public.vsv_assert_actor(p_actor);
    if not public.vsv_association_board(p_actor) then
      raise exception 'Réglage de la durée réservé au CA.' using errcode='42501';
    end if;
  end if;
  return public.vsv_association_before_board_duration(p_actor,p);
end
$association$;

revoke all on function public.vsv_association_before_board_duration(uuid,jsonb) from public,anon,authenticated,service_role;
revoke all on function public.vsv_association(uuid,jsonb) from public,anon,authenticated;
grant execute on function public.vsv_association(uuid,jsonb) to service_role;

commit;
