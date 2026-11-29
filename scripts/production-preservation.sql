-- Lock the write clock before reading the application records.
set local lock_timeout='5s';
select 1 from public.vsv_clock where id for update;

create temporary table vsv_release_init (id boolean) on commit drop;

create function pg_temp.vsv_release_fingerprints()
returns table(relation text,digest text)
language plpgsql as $$
declare name text;
        exclude_columns text[];
        defaults jsonb;
begin
  foreach name in array array[
    'auth.users','auth.identities','storage.objects','storage.buckets',
    'public.vsv_documents','public.vsv_references','public.vsv_operations','public.vsv_settings',
    'public.vsv_access','public.vsv_files','public.vsv_admin_files','public.vsv_invites',
    'public.vsv_rsvp','public.vsv_mail_jobs','public.vsv_connector_tokens',
    'public.vsv_association_links','public.vsv_association_items','public.vsv_association_ballots',
    'public.vsv_association_electors','public.vsv_association_read','public.vsv_association_groups',
    'public.vsv_association_link_alerts','public.vsv_personal_appearance','public.vsv_association_dismissals'
  ] loop
    if to_regclass(name) is null then
      if name in ('auth.users','auth.identities','storage.objects','storage.buckets',
          'public.vsv_documents','public.vsv_references','public.vsv_operations','public.vsv_settings',
          'public.vsv_access','public.vsv_files','public.vsv_invites') then
        raise exception 'Socle de production incomplet.';
      end if;
      continue;
    end if;
    -- Additive column defaults can appear on existing records.
    exclude_columns := case name when 'public.vsv_documents' then array['association_ag']
      when 'public.vsv_association_items' then array['author_name']
      when 'public.vsv_access' then array['can_send_mail'] else array[]::text[] end;
    defaults := case name when 'public.vsv_association_links' then '{"method":"existing"}'::jsonb
      when 'public.vsv_association_items' then
        '{"withdrawn_at":null,"withdrawn_by":null,"withdrawn_reason":null,"withdrawal_kind":null}'::jsonb
      else '{}'::jsonb end;
    if name='public.vsv_access' then
      return query execute format(
        'select %L, encode(sha256(convert_to(coalesce(string_agg(h,'''' order by h),''''),''UTF8'')),''hex'')
         from (select encode(sha256(convert_to((to_jsonb(t)||jsonb_build_object(''can_send_mail'',
           coalesce(to_jsonb(t)->''can_send_mail'',''false''::jsonb)))::text,''UTF8'')),''hex'') h from %s t) hashes',
        name,to_regclass(name));
      continue;
    end if;
    return query execute format(
      'select %L, encode(sha256(convert_to(coalesce(string_agg(h,'''' order by h),''''),''UTF8'')),''hex'')
       from (select encode(sha256(convert_to((($2||to_jsonb(t))-$1)::text,''UTF8'')),''hex'') h from %s t) hashes',
      name,to_regclass(name)) using exclude_columns,defaults;
  end loop;
end $$;
