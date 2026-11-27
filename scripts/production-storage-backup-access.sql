-- Préparation initiale VSV officiel uniquement. Ouvrir SQL Editor du projet zbbxhhtqcyryabfftbvq.
-- Créer d'abord un compte Auth confirmé et réservé à la sauvegarde, sans accès VSV.
begin;
set local vsv.backup_user_id = 'REMPLACER_PAR_UUID_DU_COMPTE_DE_SAUVEGARDE';

do $setup$
declare
  target uuid := current_setting('vsv.backup_user_id')::uuid;
begin
  if not exists(select 1 from auth.users where id=target and email_confirmed_at is not null)
     or exists(select 1 from public.vsv_access where user_id=target)
     or exists(select 1 from auth.users where id<>target and raw_app_meta_data->'vsv_storage_backup'='true'::jsonb)
  then
    raise exception 'Compte dédié non confirmé, déjà lié à VSV ou identité de sauvegarde déjà attribuée.';
  end if;

  update auth.users
    set raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb) || '{"vsv_storage_backup":true}'::jsonb
    where id=target;
end
$setup$;

create or replace function public.vsv_storage_backup_reader()
returns boolean language sql stable security definer set search_path=''
as $reader$
  select exists (
    select 1 from auth.users u
    where u.id = auth.uid() and u.raw_app_meta_data->'vsv_storage_backup'='true'::jsonb
      and not exists (select 1 from public.vsv_access a where a.user_id=u.id)
  );
$reader$;

revoke all on function public.vsv_storage_backup_reader() from public;
grant execute on function public.vsv_storage_backup_reader() to anon, authenticated;

-- Preserve all existing gates. Only the dedicated identity may use the alternative.
alter policy vsv_private_read_guard on storage.objects using (
  bucket_id <> 'vsv-private' or public.vsv_active() or (select public.vsv_storage_backup_reader())
);
alter policy vsv_admin_file_guard on storage.objects using (
  bucket_id <> 'vsv-private-admin' or public.vsv_admin() or (select public.vsv_storage_backup_reader())
);

drop policy if exists vsv_backup_read on storage.objects;
create policy vsv_backup_read on storage.objects for select to authenticated using (
  bucket_id in ('vsv-private','vsv-private-admin') and (select public.vsv_storage_backup_reader())
);
drop policy if exists vsv_backup_read_scope on storage.objects;
create policy vsv_backup_read_scope on storage.objects as restrictive for select to authenticated using (
  not (select public.vsv_storage_backup_reader()) or bucket_id in ('vsv-private','vsv-private-admin')
);
drop policy if exists vsv_backup_insert_guard on storage.objects;
create policy vsv_backup_insert_guard on storage.objects as restrictive for insert to authenticated with check (
  not (select public.vsv_storage_backup_reader())
);
drop policy if exists vsv_backup_update_guard on storage.objects;
create policy vsv_backup_update_guard on storage.objects as restrictive for update to authenticated using (
  not (select public.vsv_storage_backup_reader())
) with check (not (select public.vsv_storage_backup_reader()));
drop policy if exists vsv_backup_delete_guard on storage.objects;
create policy vsv_backup_delete_guard on storage.objects as restrictive for delete to authenticated using (
  not (select public.vsv_storage_backup_reader())
);

commit;
