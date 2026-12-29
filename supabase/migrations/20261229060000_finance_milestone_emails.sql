-- Keep the existing assignment lock and version check. A failed queue insert
-- must roll back the status change so a retry cannot lose or duplicate mail.
create function public.apply_finance_update_with_notice(
  p_request_id uuid, p_actor_user_id uuid, p_expected_version integer,
  p_changes jsonb, p_notice text
) returns public.rfp_requests
language plpgsql security invoker set search_path = '' as $$
declare
  req public.rfp_requests;
  wf jsonb;
  event jsonb;
  recipients text[];
  title text;
  details jsonb;
  recipient_email_address text;
begin
  req := public.apply_finance_update(p_request_id,p_actor_user_id,p_expected_version,p_changes);
  wf := req.raw_record->'finance_workflow';
  if p_notice = 'processing_started' then
    -- The original Finance reviewer can differ from the person verifying
    -- hard copies for a legacy request.
    select lower(p.email) into recipient_email_address from public.profiles p
      where p.active and p.id = req.finance_reviewed_by;
    if recipient_email_address is null then raise exception 'Finance reviewer unavailable'; end if;
    recipients := array[recipient_email_address];
    title := req.rfp_number || ' is processing';
    details := jsonb_build_object('processingDueAt',wf->>'processing_due_at',
      'plannedCheckDate',wf->>'processing_day3');
  elsif p_notice = 'payment_progress' then
    event := req.raw_record->'payment_events'->-1;
    if event->>'stage' is null or event->>'stage' is distinct from req.last_action
      or event->>'at' is null then raise exception 'Missing payment event'; end if;
    -- Company-qualified department and amount select exactly one position,
    -- including the two Logistics tiers. Never email the entire roster.
    select lower(p.email) into recipient_email_address
    from public.department_approving_heads h join public.profiles p on p.id=h.user_id and p.active
    where h.normalized_department=req.normalized_department
      and h.position=coalesce(private.logistics_approval_position(req.department,req.amount),1);
    recipients := array[req.requestor_email,recipient_email_address];
    title := req.rfp_number || ' · ' || (event->>'stage');
    details := jsonb_build_object('stage',event->>'stage','at',event->>'at');
  else
    raise exception 'Invalid Finance notification';
  end if;
  insert into public.email_notifications(request_id,template_key,recipient_email,subject,payload,deduplication_key)
    select req.id,p_notice,address,title,details,req.id::text||':'||p_notice||':'||req.version||':'||address
    from (select distinct lower(trim(email)) address from unnest(recipients) as t(email)
      where nullif(trim(email),'') is not null) addresses
    on conflict(deduplication_key) do nothing;
  return req;
end $$;
revoke all on function public.apply_finance_update_with_notice(uuid,uuid,integer,jsonb,text) from public,anon,authenticated;
grant execute on function public.apply_finance_update_with_notice(uuid,uuid,integer,jsonb,text) to service_role;
