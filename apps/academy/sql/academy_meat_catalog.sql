-- Apply after academy_auth.sql.
begin;
create table if not exists academy_private.meat_catalog (
  kind text primary key check (kind in ('count','arrival','morning','tangtian')),
  revision integer not null check (revision > 0),
  catalog jsonb not null
);
alter table academy_private.meat_catalog enable row level security;
revoke all on academy_private.meat_catalog from public, anon, authenticated;

create table if not exists academy_private.meat_units (
  singleton boolean primary key default true check (singleton),
  revision integer not null check (revision > 0),
  units jsonb not null
);
alter table academy_private.meat_units enable row level security;
revoke all on academy_private.meat_units from public, anon, authenticated;
insert into academy_private.meat_units (revision,units)
select 1, jsonb_agg(jsonb_build_object('id','unit-' || position,'name',name,'legacy',name) order by position)
from unnest(array['kg','斤','条','件','份','包','袋','箱']) with ordinality as seed(name,position)
on conflict (singleton) do nothing;

create or replace function public.academy_meat_catalog(p_action text, p_data jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  verified jsonb := public.academy_auth('verify', p_data);
  actor jsonb := verified->'user';
  result jsonb;
  workflow text := p_data->>'kind';
  incoming jsonb := p_data->'catalog';
  current_revision integer;
  written_revision integer;
  section text;
  rows jsonb;
  active_units jsonb;
  unit_revision integer;
begin
  if verified->>'ok' is distinct from 'true' or actor->>'access' = 'blocked'
     or (actor->>'role' is distinct from 'manager' and actor#>'{shortcutAccess,meat-template}' = 'false'::jsonb) then
    return jsonb_build_object('error','denied');
  end if;
  select u.units,u.revision into active_units,unit_revision from academy_private.meat_units u;
  if p_action = 'read' then
    select coalesce(jsonb_object_agg(c.kind,jsonb_build_object('revision',c.revision,'catalog',c.catalog)), '{}'::jsonb)
    into result from academy_private.meat_catalog c;
    return jsonb_build_object('configs',result,'unitConfig',jsonb_build_object('revision',unit_revision,'units',active_units));
  end if;
  if coalesce(p_action,'') not in ('save','save_units') or actor->>'role' is distinct from 'manager' then
    return jsonb_build_object('error','denied');
  end if;
  if p_action = 'save_units' then
    rows := p_data->'units';
    if coalesce(p_data->>'revision','') !~ '^\d{1,9}$' or jsonb_typeof(rows) is distinct from 'array' then
      return jsonb_build_object('error','invalid_units');
    end if;
    if jsonb_array_length(rows) not between 1 and 40
       or exists (select 1 from jsonb_array_elements(rows) as item
                  where coalesce(item->>'id','') !~ '^unit-[a-z0-9-]{1,40}$'
                    or coalesce(item->>'name','') !~ '^[^[:space:]<>&]{1,12}$'
                    or item->>'name' = '无单位'
                    or coalesce(item->>'legacy','') !~ '^[^[:space:]<>&]{0,12}$')
       or (select count(distinct item->>'id') from jsonb_array_elements(rows) as item) <> jsonb_array_length(rows)
       or (select count(distinct item->>'name') from jsonb_array_elements(rows) as item) <> jsonb_array_length(rows) then
      return jsonb_build_object('error','invalid_units');
    end if;
    update academy_private.meat_units as u
    set revision=u.revision+1, units=rows
    where u.singleton and u.revision=(p_data->>'revision')::integer
    returning u.revision into written_revision;
    if written_revision is null then return jsonb_build_object('error','conflict'); end if;
    return jsonb_build_object('revision',written_revision,'units',rows);
  end if;
  if coalesce(workflow,'') not in ('count','arrival','morning','tangtian')
     or coalesce(p_data->>'revision','') !~ '^\d{1,9}$'
     or jsonb_typeof(incoming) is distinct from 'object' then
    return jsonb_build_object('error','invalid_catalog');
  end if;
  current_revision := (p_data->>'revision')::integer;
  foreach section in array array['stock','orders'] loop
    rows := incoming->section;
    if jsonb_typeof(rows) is distinct from 'array' then return jsonb_build_object('error','invalid_catalog'); end if;
    if jsonb_array_length(rows) > 40 or (section = 'stock' and jsonb_array_length(rows) = 0)
       or exists (select 1 from jsonb_array_elements(rows) as item
                  where jsonb_typeof(item) is distinct from 'object'
                    or coalesce(item->>'id','') !~ ('^' || workflow || '-' || section || '-[a-z0-9-]{1,40}$')
                    or coalesce(length(trim(item->>'name')),0) not between 1 and 40
                    or (coalesce(item->>'unit','?') not in ('','无单位') and not exists (
                      select 1 from jsonb_array_elements(active_units) as unit
                      where (item->>'unitId' is null and unit->>'name' = item->>'unit')
                         or (unit->>'id' = item->>'unitId' and unit->>'name' = item->>'unit')
                    )))
       or (select count(distinct item->>'id') from jsonb_array_elements(rows) as item) <> jsonb_array_length(rows)
       or (select count(distinct trim(item->>'name')) from jsonb_array_elements(rows) as item) <> jsonb_array_length(rows) then
      return jsonb_build_object('error','invalid_catalog');
    end if;
  end loop;

  if current_revision = 0 then
    insert into academy_private.meat_catalog as c(kind,revision,catalog) values (workflow,1,incoming)
    on conflict (kind) do nothing returning c.revision into written_revision;
  else
    update academy_private.meat_catalog as c set revision=c.revision+1, catalog=incoming
    where c.kind=workflow and c.revision=current_revision returning c.revision into written_revision;
  end if;
  if written_revision is null then return jsonb_build_object('error','conflict'); end if;
  return jsonb_build_object('revision',written_revision,'catalog',incoming);
end $$;

revoke all on function public.academy_meat_catalog(text,jsonb) from public;
grant execute on function public.academy_meat_catalog(text,jsonb) to anon,authenticated;
notify pgrst, 'reload schema';
commit;
