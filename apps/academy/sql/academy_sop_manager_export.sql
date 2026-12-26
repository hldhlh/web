-- Apply after academy_sop.sql. Populate preview with the gzip bytes from
-- scripts/sop-preview.cjs (decode its stdout as base64) for the SAME workbook.
-- Replace preview and workbook together when updating the template.
begin;
alter table academy_private.sop_template add column preview bytea;
alter function public.academy_sop(text,jsonb) set schema academy_private;
revoke all on function academy_private.academy_sop(text,jsonb) from public,anon,authenticated;

create function public.academy_sop(p_action text,p_data jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  verified jsonb;
  actor jsonb;
begin
  if p_action in ('read','history') then
    return academy_private.academy_sop(p_action,p_data);
  end if;
  verified := public.academy_auth('verify',p_data);
  actor := verified->'user';
  if verified->>'ok' is distinct from 'true' then
    return jsonb_build_object('error','denied');
  end if;
  if p_action in ('save','export') then
    if actor->>'role' is distinct from 'manager' then
      return jsonb_build_object('error','read_only');
    end if;
    if p_action='export' then return jsonb_build_object('ok',true); end if;
    return academy_private.academy_sop(p_action,p_data);
  end if;
  if p_action='template' and actor->>'role'='manager' then
    return (select jsonb_build_object('file',encode(workbook,'base64'))
            from academy_private.sop_template);
  end if;
  if p_action='preview' and
     (actor->>'role'='manager' or actor#>'{shortcutAccess,sop}'='true'::jsonb) then
    return (select jsonb_build_object('preview',encode(preview,'base64'))
            from academy_private.sop_template where preview is not null);
  end if;
  return jsonb_build_object('error','denied');
end $$;
revoke all on function public.academy_sop(text,jsonb) from public;
grant execute on function public.academy_sop(text,jsonb) to anon,authenticated;
commit;
