-- Apply after academy_auth.sql, academy_progress.sql and academy_meat_reports.sql.
-- If the feedback edit trigger is enabled, apply the current academy_feedback_edit.sql too.
begin;
create table if not exists academy_private.deleted_staff (id_hash text primary key);
alter table academy_private.deleted_staff enable row level security;
revoke all on academy_private.deleted_staff from public, anon, authenticated;

create or replace function academy_private.strip_deleted_staff_profiles(document jsonb)
returns jsonb language plpgsql set search_path = '' as $$
declare
  profile_path text[];
  staff_id text;
begin
  for profile_path in
    values (array['value','staffDirectory','profiles']), (array['value','taskBoard','staffGroups']),
           (array['value','data','staffDirectory','profiles']), (array['value','data','taskBoard','staffGroups'])
  loop
    if jsonb_typeof(document#>profile_path) is distinct from 'object' then continue; end if;
    for staff_id in select key from jsonb_object_keys(document#>profile_path) as keys(key)
      join academy_private.deleted_staff d on d.id_hash=academy_private.fingerprint(keys.key)
    loop
      document := document #- (profile_path || staff_id);
    end loop;
  end loop;
  return document;
end;
$$;

create or replace function academy_private.guard_deleted_staff_writes()
returns trigger language plpgsql security definer set search_path = '' as $$
declare owner_id text;
begin
  if new.user_id like 'doc:academy/content.json:%' then
    new.payload := academy_private.strip_deleted_staff_profiles(new.payload);
    return new;
  end if;
  if new.user_id like 'doc:academy/daily-feedback.json:%' then
    owner_id := new.payload#>>'{value,createdBy,id}';
  elsif new.user_id not like 'doc:%' then
    owner_id := new.user_id;
  end if;
  if owner_id is not null and exists (select 1 from academy_private.deleted_staff
    where id_hash=academy_private.fingerprint(owner_id)) then
    raise exception '该员工账号已删除';
  end if;
  return new;
end;
$$;

drop trigger if exists academy_deleted_staff_writes on public.academy_progress;
create trigger academy_deleted_staff_writes before insert or update on public.academy_progress
for each row execute function academy_private.guard_deleted_staff_writes();

create or replace function public.academy_delete_staff(p_data jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  verified jsonb;
  manager academy_private.accounts;
  employee academy_private.accounts;
  device text := left(coalesce(p_data->>'deviceId',''),128);
begin
  if octet_length(p_data::text)>8192 then return jsonb_build_object('ok',false,'code','INVALID_REQUEST'); end if;
  verified := public.academy_auth('verify',p_data);
  if verified->>'ok' is distinct from 'true' then return verified; end if;
  if verified#>>'{user,role}' is distinct from 'manager' then return jsonb_build_object('ok',false,'code','FORBIDDEN'); end if;
  select * into manager from academy_private.accounts where id=verified#>>'{user,id}';
  if (select count(*) from academy_private.login_events where user_id=manager.id
      and event='staff_delete_rejected' and occurred_at>now()-interval '10 minutes')>=8 then
    return jsonb_build_object('ok',false,'code','RATE_LIMITED');
  end if;
  if not academy_private.password_matches(manager,p_data->>'managerPassword') then
    perform academy_private.record_event(manager.id,manager.name_key,'staff_delete_rejected','invalid_manager_password',device);
    return jsonb_build_object('ok',false,'code','INVALID_MANAGER_PASSWORD');
  end if;

  select * into employee from academy_private.accounts where id=p_data->>'targetId' and id<>manager.id for update;
  if employee.id is null then return jsonb_build_object('ok',false,'code','ACCOUNT_NOT_FOUND'); end if;
  if employee.profile->>'role' is distinct from 'staff' then return jsonb_build_object('ok',false,'code','MANAGER_PROTECTED'); end if;
  if p_data->>'confirmedName' is distinct from employee.profile->>'name' then
    return jsonb_build_object('ok',false,'code','CONFIRMATION_MISMATCH');
  end if;

  -- Serialize against existing direct REST progress/feedback writers during this transaction.
  lock table public.academy_progress in share row exclusive mode;
  insert into academy_private.deleted_staff(id_hash) values (academy_private.fingerprint(employee.id));
  delete from public.academy_progress where user_id=employee.id or
    (user_id like 'doc:academy/daily-feedback.json:%' and payload#>>'{value,createdBy,id}'=employee.id);
  update public.academy_progress p
    set payload=academy_private.strip_deleted_staff_profiles(p.payload),
        ts=greatest(p.ts+1, floor(extract(epoch from clock_timestamp())*1000)::bigint),
        updated_at=clock_timestamp()
    where p.user_id like 'doc:academy/content.json:%'
      and p.payload is distinct from academy_private.strip_deleted_staff_profiles(p.payload);

  delete from academy_private.meat_reports where actor_id=employee.id;
  delete from academy_private.login_events where user_id=employee.id
    or (user_id is null and account_name=employee.name_key)
    or (event='password_reset_issued' and reason=employee.name_key);
  delete from academy_private.sessions where user_id=employee.id;
  delete from academy_private.accounts where id=employee.id;
  perform academy_private.record_event(manager.id,manager.name_key,'staff_deleted','staff_data_removed',device);
  return jsonb_build_object('ok',true);
end;
$$;
revoke all on function academy_private.strip_deleted_staff_profiles(jsonb) from public, anon, authenticated;
revoke all on function academy_private.guard_deleted_staff_writes() from public, anon, authenticated;
revoke all on function public.academy_delete_staff(jsonb) from public, anon, authenticated;
grant execute on function public.academy_delete_staff(jsonb) to anon, authenticated;
notify pgrst, 'reload schema';
commit;
