-- Literal substring search across business fields. Do not flatten raw records
-- or credentials into searchable text. Only the server can invoke these RPCs.
create function public.search_monitor_requests(p_search text)
returns setof public.rfp_requests language sql stable security invoker
set search_path = ''
as $$
  select r.* from public.rfp_requests r
  where strpos(lower(concat_ws(chr(31),
    r.rfp_number, r.ca_reference, r.project_class, r.requestor_name, r.requestor_email,
    r.company, r.department, r.supplier_payee, r.purpose_description, r.approving_head,
    r.rfp_type, r.raw_record->>'request_type', r.final_status, r.finance_review, r.department_approval,
    case when r.final_status <> 'Paid' then r.raw_record #>> '{payment_events,-1,stage}' end,
    r.amount, to_char(r.amount, 'FM999999999999990.00'),
    '₱' || to_char(r.amount, 'FM999,999,999,999,990.00'),
    (r.submitted_at at time zone 'Asia/Manila')::date, r.required_payment_date, r.planned_check_date,
    (r.updated_at at time zone 'Asia/Manila')::date
  )), lower(btrim(p_search))) > 0
$$;

create function public.search_monitor_forms(p_search text)
returns setof public.form_responses language sql stable security invoker
set search_path = ''
as $$
  select f.* from public.form_responses f
  left join public.rfp_requests r on r.id=f.matched_request_id
  where strpos(lower(concat_ws(chr(31),
    r.rfp_number, f.ca_reference, f.project_class, f.requestor_name, f.requestor_email,
    f.company, f.department, f.supplier_payee, f.purpose_description, f.approving_head,
    f.rfp_type, f.match_status, r.raw_record->>'request_type', r.final_status, r.finance_review, r.department_approval,
    case when r.final_status <> 'Paid' then r.raw_record #>> '{payment_events,-1,stage}' end,
    f.amount, to_char(f.amount, 'FM999999999999990.00'),
    '₱' || to_char(f.amount, 'FM999,999,999,999,990.00'),
    (f.source_timestamp at time zone 'Asia/Manila')::date, f.required_payment_date, r.planned_check_date,
    (r.updated_at at time zone 'Asia/Manila')::date
  )), lower(btrim(p_search))) > 0
$$;
revoke all on function public.search_monitor_requests(text),public.search_monitor_forms(text)
  from public, anon, authenticated;
grant execute on function public.search_monitor_requests(text),public.search_monitor_forms(text)
  to service_role;
