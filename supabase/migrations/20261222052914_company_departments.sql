-- The full company-qualified label is the existing approval and access key.
-- Keep the Finance Head check here as well as in the authenticated API.
create or replace function public.manage_rfp_department(
  p_actor uuid, p_original text, p_primary text, p_secondary text
) returns void language plpgsql security invoker set search_path = '' as $$
declare
  options jsonb;
  existing text[];
  next_labels text[];
  old_key text := lower(p_original);
  candidate text;
  base_name text;
  target_company text;
  finance_label text;
  closed_statuses constant text[] := array[
    'Paid','Check Released','Payment Released','Liquidation Complete',
    'Department Rejected','Finance Rejected','Cancelled'
  ];
begin
  if not exists (
    select 1 from public.profiles p join public.user_roles r on r.user_id=p.id
    where p.id=p_actor and p.active and r.role='super_administrator'
    and not exists (select 1 from public.it_administrators i where i.user_id=p.id and i.active)
  ) then raise exception 'Only the Finance Head may change departments.'; end if;

  select value into options from public.system_settings where key='submission_options' for update;
  if jsonb_typeof(options->'departments') is distinct from 'array' then
    raise exception 'Department settings are unavailable.';
  end if;
  existing := array(select jsonb_array_elements_text(options->'departments'));
  finance_label := coalesce(options->>'financeDepartment','Finance');
  if p_original is not null and not (p_original=any(existing)) then
    raise exception 'This department has changed. Reload Account Management.';
  end if;
  if p_primary is null or p_secondary=p_primary then
    raise exception 'Choose distinct department names.';
  end if;
  if p_original=finance_label and (p_secondary is not null or p_primary ~* ' - (Greenlight|GEMCOR)$') then
    raise exception 'Finance retains the system Finance Head across companies.';
  end if;
  foreach candidate in array array_remove(array[p_primary,p_secondary],null) loop
    base_name := regexp_replace(candidate,' - (Greenlight|GEMCOR)$','','i');
    if length(candidate)>100 or btrim(base_name)='' or
       (lower(base_name)='finance' and p_original is distinct from finance_label) then
      raise exception 'Use a valid, non-reserved department name.';
    end if;
    if exists (
      select 1 from unnest(existing) d where d is distinct from p_original and
        (lower(d)=lower(candidate) or
         lower(regexp_replace(d,' - (Greenlight|GEMCOR)$','','i'))=lower(base_name)
         and (candidate=base_name or d !~* ' - (Greenlight|GEMCOR)$'))
    ) then raise exception 'Department already exists. Edit the existing department to separate it by company.'; end if;
    if lower(candidate) is distinct from old_key and (
        exists(select 1 from public.department_approving_heads where normalized_department=lower(candidate))
        or exists(select 1 from public.approvers where normalized_department=lower(candidate) and active)
        or exists(select 1 from public.rfp_requests where normalized_department=lower(candidate))
    ) then raise exception 'This name already has assignments or request history. Choose a distinct name.'; end if;
  end loop;

  if p_primary=p_original and p_secondary is null then return; end if;
  if p_original is null then
    next_labels := array_append(existing,p_primary);
  elsif p_original is distinct from p_primary then
    next_labels := array_replace(existing,p_original,p_primary);
    target_company := case
      when p_primary ~ ' - Greenlight$' then 'Greenlight Power Inc.'
      when p_primary ~ ' - GEMCOR$' then 'Greenmetal Electric Manufacturing Corp.' end;

    -- A split never copies a head to the second company or silently transfers
    -- an open request to a different company's queue.
    if target_company is not null and exists (
      select 1 from public.rfp_requests where normalized_department=old_key
        and company is distinct from target_company
        and final_status <> all(closed_statuses)
    ) then
      raise exception 'Open requests belong to another company. Keep their company with the current head or finish those requests first.';
    end if;
    update public.department_approving_heads set department=p_primary where normalized_department=old_key;
    update public.approvers set department=p_primary where normalized_department=old_key;
    update public.profiles set department=p_primary where lower(department)=old_key;
    -- Keep issued receipts and completed records intact.
    update public.rfp_requests set department=p_primary, normalized_department=lower(p_primary)
      where normalized_department=old_key
        and final_status <> all(closed_statuses);
    update public.form_responses f set department=p_primary, normalized_department=lower(p_primary)
      from public.rfp_requests r where f.matched_request_id=r.id
      and f.normalized_department=old_key and r.department=p_primary;
    if p_original=finance_label then
      options := jsonb_set(options,'{financeDepartment}',to_jsonb(p_primary));
    end if;
  else
    next_labels := existing;
  end if;
  if p_secondary is not null then next_labels := array_append(next_labels,p_secondary); end if;
  update public.system_settings set value=jsonb_set(options,'{departments}',to_jsonb(next_labels)),
    updated_by=p_actor,updated_at=now() where key='submission_options';
end;
$$;
revoke all on function public.manage_rfp_department(uuid,text,text,text) from public, anon, authenticated;
grant execute on function public.manage_rfp_department(uuid,text,text,text) to service_role;

-- A company suffix must not remove the Logistics amount tiers.
create or replace function private.logistics_approval_position(p_department text, p_amount numeric)
returns smallint language sql immutable security invoker set search_path = '' as $$
  select case
    when regexp_replace(regexp_replace(lower(trim(coalesce(p_department,''))),
      ' - (greenlight|gemcor)$','','g'), '[[:space:]-]+', '', 'g')
      in ('logistics','greenlightlogistics','greenmetallogistics')
    then case when p_amount is null or p_amount <= 0 then null
              when p_amount <= 30000 then 1::smallint else 2::smallint end
    else null
  end;
$$;
revoke all on function private.logistics_approval_position(text,numeric) from public, anon, authenticated;
grant execute on function private.logistics_approval_position(text,numeric) to service_role;
