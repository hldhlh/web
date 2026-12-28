-- Apply after academy_auth.sql.
begin;
create table if not exists academy_private.meat_reports (
  store text not null default '缦云店' check (store = '缦云店'),
  round_id uuid primary key,
  business_date date not null,
  kind text not null check (kind in ('count','arrival','morning','tangtian')),
  quantities jsonb not null,
  report_text text not null,
  copied_at timestamptz not null
);
-- Upgrade existing archives without deleting report rows. A duplicate round ID
-- aborts the transaction instead of overwriting either historical record.
do $migration$
begin
  if exists (select 1 from information_schema.columns
    where table_schema='academy_private' and table_name='meat_reports' and column_name='actor_id') then
    alter table academy_private.meat_reports drop constraint meat_reports_pkey,
      add primary key (round_id), drop column actor_id, drop column actor_name;
  end if;
end
$migration$;
create index if not exists meat_reports_date_idx on academy_private.meat_reports (business_date desc, copied_at desc);
alter table academy_private.meat_reports enable row level security;
revoke all on academy_private.meat_reports from public, anon, authenticated;

create or replace function public.academy_meat_reports(p_action text, p_data jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  verified jsonb := public.academy_auth('verify', p_data);
  actor jsonb := verified->'user';
  report jsonb := p_data->'report';
  filter_day date;
  range_end date;
  result jsonb;
begin
  if verified->>'ok' is distinct from 'true' or coalesce(actor->>'id','') = ''
     or actor->>'access' = 'blocked'
     or (actor->>'role' is distinct from 'manager' and actor#>'{shortcutAccess,meat-template}' = 'false'::jsonb) then
    return jsonb_build_object('error','denied');
  end if;

  if p_action = 'dates' then
    if coalesce(p_data->>'from_day','') !~ '^\d{4}-\d{2}-\d{2}$'
       or coalesce(p_data->>'to_day','') !~ '^\d{4}-\d{2}-\d{2}$' then
      return jsonb_build_object('error','invalid_date');
    end if;
    begin
      filter_day := (p_data->>'from_day')::date;
      range_end := (p_data->>'to_day')::date;
    exception when invalid_datetime_format or datetime_field_overflow then
      return jsonb_build_object('error','invalid_date');
    end;
    if range_end - filter_day not between 0 and 41 then
      return jsonb_build_object('error','invalid_date');
    end if;
    select coalesce(jsonb_agg(d.business_date order by d.business_date), '[]'::jsonb) into result
    from (select distinct business_date from academy_private.meat_reports
          where business_date between filter_day and range_end) d;
    return jsonb_build_object('dates',result);
  end if;

  if p_action = 'list' then
    if p_data ? 'business_date' then
      if coalesce(p_data->>'business_date','') !~ '^\d{4}-\d{2}-\d{2}$' then
        return jsonb_build_object('error','invalid_date');
      end if;
      begin
        filter_day := (p_data->>'business_date')::date;
      exception when invalid_datetime_format or datetime_field_overflow then
        return jsonb_build_object('error','invalid_date');
      end;
    end if;
    select coalesce(jsonb_agg(to_jsonb(r) order by r.business_date desc, r.copied_at desc, r.round_id), '[]'::jsonb) into result
    from (select * from academy_private.meat_reports
          where filter_day is null or business_date = filter_day
          order by business_date desc, copied_at desc, round_id
          limit case when filter_day is null then 50 else null end) r;
    return jsonb_build_object('reports',result);
  end if;

  if p_action is distinct from 'save'
     or coalesce(report->>'kind','') not in ('count','arrival','morning','tangtian')
     or coalesce(length(trim(report->>'report_text')),0) not between 1 and 8000
     or jsonb_typeof(report->'quantities') is distinct from 'object'
     or octet_length((report->'quantities')::text) > 12000 then
    return jsonb_build_object('error','invalid_report');
  end if;
  insert into academy_private.meat_reports as existing
    (round_id,business_date,kind,quantities,report_text,copied_at)
  values ((report->>'round_id')::uuid,(report->>'business_date')::date,
    report->>'kind', report->'quantities', report->>'report_text', (report->>'copied_at')::timestamptz)
  on conflict (round_id) do update set
    quantities = excluded.quantities,
    report_text = excluded.report_text, copied_at = excluded.copied_at
  where existing.business_date = excluded.business_date and existing.kind = excluded.kind
    and existing.copied_at < excluded.copied_at;
  return jsonb_build_object('ok',true);
end $$;
revoke all on function public.academy_meat_reports(text,jsonb) from public;
grant execute on function public.academy_meat_reports(text,jsonb) to anon,authenticated;
notify pgrst, 'reload schema';
commit;
