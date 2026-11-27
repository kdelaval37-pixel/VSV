begin;

alter table public.vsv_association_items add column author_name text;

create function public.vsv_capture_proposal_author() returns trigger
language plpgsql set search_path='' as $$
begin
  if old.opened_at is null and new.opened_at is not null then
    select coalesce(nullif(btrim(r.payload->>'fullName'),''),
      nullif(btrim(concat_ws(' ',r.payload->>'firstName',r.payload->>'lastName')),''))
    into new.author_name
    from public.vsv_references r
    where r.kind='members' and r.id=new.author and not r.deleted;
  else
    new.author_name := old.author_name;
  end if;
  return new;
end $$;
revoke all on function public.vsv_capture_proposal_author() from public,anon,authenticated;
create trigger vsv_capture_proposal_author before update of opened_at,author_name on public.vsv_association_items
for each row execute function public.vsv_capture_proposal_author();

do $projection$
declare definition text := pg_get_functiondef('public.vsv_association(uuid,jsonb)'::regprocedure);
        marker constant text := 'to_jsonb(i)-''president''-''content''-''final_tally''';
begin
  if strpos(definition,marker)=0 then raise exception 'Projection associative inattendue'; end if;
  execute replace(definition,marker,marker||$columns$-'author_name') ||
    case when manager then jsonb_build_object('author_name',i.author_name) else '{}'::jsonb end ||
    (jsonb_build_object('inElectorate',exists(select 1 from public.vsv_association_electors e
       where e.item=i.id and e.member=actor_member))$columns$);
end
$projection$;
commit;
