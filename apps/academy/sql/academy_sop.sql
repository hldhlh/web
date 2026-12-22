create table academy_private.sop_template (
  id boolean primary key default true check(id), workbook bytea not null
);
create table academy_private.sop_versions (
  rev bigint primary key, data jsonb not null, author text not null,
  saved_at timestamptz not null default clock_timestamp()
);
alter table academy_private.sop_template enable row level security;
alter table academy_private.sop_versions enable row level security;
revoke all on academy_private.sop_template, academy_private.sop_versions from public,anon,authenticated;
insert into academy_private.sop_versions values(0,'{}','原始模板');

create or replace function public.academy_sop(p_action text,p_data jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  auth_result jsonb := public.academy_auth('verify',p_data);
  actor jsonb := auth_result->'user';
  current_rev bigint;
  snapshot jsonb;
begin
  if auth_result->>'ok' is distinct from 'true' or
     (actor->>'role' is distinct from 'manager' and actor#>'{shortcutAccess,sop}' is distinct from 'true'::jsonb)
  then return jsonb_build_object('error','denied'); end if;
  if p_action in ('save','export') and actor->>'role' is distinct from 'manager' then
    return jsonb_build_object('error','read_only');
  end if;
  if p_action='export' then
    return jsonb_build_object('ok',true);
  elsif p_action='template' then
    return (select jsonb_build_object('file',encode(workbook,'base64')) from academy_private.sop_template);
  elsif p_action='history' then
    return (select jsonb_build_object('items',jsonb_agg(h)) from
      (select rev,author,saved_at from academy_private.sop_versions
       where rev<coalesce((p_data->>'before')::bigint,9223372036854775807) order by rev desc limit 50) h);
  elsif p_action='save' then
    perform pg_advisory_xact_lock(182739,310);
  elsif p_action<>'read' or p_action is null then raise exception 'unknown action';
  end if;
  select max(rev) into current_rev from academy_private.sop_versions;
  if p_action='save' then
    if current_rev is distinct from (p_data->>'base')::bigint then return jsonb_build_object('error','conflict'); end if;
    snapshot := p_data->'data';
    if jsonb_typeof(snapshot) is distinct from 'object' or octet_length(snapshot::text)>8388608 then raise exception 'invalid snapshot'; end if;
    current_rev := current_rev+1;
    insert into academy_private.sop_versions(rev,data,author) values(current_rev,snapshot,actor->>'name');
    perform realtime.send(jsonb_build_object('rev',current_rev),'changed','academy-sop',false);
    return jsonb_build_object('rev',current_rev);
  end if;
  if p_data ? 'version' then current_rev := (p_data->>'version')::bigint;
  elsif current_rev=(p_data->>'base')::bigint then return jsonb_build_object('rev',current_rev); end if;
  return (select jsonb_build_object('rev',rev,'data',data) from academy_private.sop_versions where rev=current_rev);
end $$;
revoke all on function public.academy_sop(text,jsonb) from public;
grant execute on function public.academy_sop(text,jsonb) to anon,authenticated;
