begin;

-- Use the same permission as the API, including the current access status.
create function public.vsv_guard_ag_document() returns trigger
language plpgsql security definer set search_path='' as $$
declare ag boolean := new.kind in ('convocations','pvs');
begin
  if tg_op='UPDATE' then
    ag := ag or old.kind in ('convocations','pvs');
  end if;
  if ag and not public.vsv_association_can_edit_ag(new.updated_by) then
    raise exception 'Écriture des documents d’AG réservée au CA et à la maintenance technique.' using errcode='42501';
  end if;
  if tg_op='INSERT' and ag then new.association_ag := true; end if;
  return new;
end $$;
revoke all on function public.vsv_guard_ag_document() from public,anon,authenticated;

drop trigger vsv_association_ag_write on public.vsv_documents;
create trigger vsv_association_ag_write before insert or update on public.vsv_documents
for each row execute function public.vsv_guard_ag_document();

revoke insert,update,delete,truncate on public.vsv_documents from public,anon,authenticated;

commit;
