-- A Finance member confirms an approved check was actually handed over.
-- Existing releases stay untouched until reconciled explicitly. No backfill.
create function public.confirm_check_release(
  p_request_id uuid, p_expected_version integer, p_actor_user_id uuid,
  p_actor_email text, p_remarks text
) returns public.rfp_requests
language plpgsql security invoker set search_path = ''
as $$
declare
  req public.rfp_requests;
  prior text;
  already_released boolean;
  wf jsonb;
  receipt jsonb;
  note text := nullif(btrim(p_remarks), '');
  actor text := lower(btrim(p_actor_email));
begin
  if nullif(actor, '') is null or not exists (
    select 1 from public.profiles p
      join public.user_roles r on r.user_id = p.id
    where p.id = p_actor_user_id and p.active and r.role = 'finance_reviewer'
      and not exists (select 1 from public.user_roles h
                      where h.user_id = p.id and h.role = 'super_administrator')
      and not exists (select 1 from public.it_administrators i
                      where i.user_id = p.id and i.active)
  ) then
    raise exception 'An active Finance Member must confirm release';
  end if;

  select * into req from public.rfp_requests where id = p_request_id for update;
  if not found or req.version is distinct from p_expected_version then
    raise exception 'Request changed. Refresh before confirming release.';
  end if;
  prior := req.final_status;
  already_released := prior in ('Check Released', 'Payment Released');
  if (not already_released and prior not in ('Check Approval','Awaiting Signatory','Check Releasing'))
     or req.department_approval <> 'Approved' or req.finance_review <> 'Approved' then
    raise exception 'Only an approved request awaiting release or reconciliation can be paid';
  end if;

  wf := coalesce(req.raw_record->'finance_workflow', '{}'::jsonb);
  receipt := coalesce(req.raw_record->'finance_receipt', '{}'::jsonb);
  if not already_released then
    wf := wf || jsonb_build_object('check_released_at', now(), 'check_released_by', actor);
    insert into public.approval_logs
      (request_id,rfp_number,action,actor_email,actor_user_id,remarks,previous_status,new_status)
    values (req.id,req.rfp_number,'Check Released',actor,p_actor_user_id,note,prior,'Check Released');
  end if;

  wf := wf || jsonb_build_object('payment_completed_at', now(), 'payment_completed_by', actor,
                                 'updated_at', now(), 'updated_by', actor);
  receipt := receipt || jsonb_build_object(
    'processing', coalesce(receipt->'processing','{}'::jsonb) || jsonb_build_object('status','Paid'),
    'updated_at', now(), 'updated_by', actor
  );
  update public.rfp_requests set
    final_status = 'Paid', last_action = 'Payment Completed', version = version + 1,
    raw_record = raw_record || jsonb_build_object('finance_workflow', wf, 'finance_receipt', receipt)
  where id = req.id returning * into req;

  -- The daily CA/RF liquidation job uses this exact event name and timestamp.
  insert into public.approval_logs
    (request_id,rfp_number,occurred_at,action,actor_email,actor_user_id,remarks,previous_status,new_status)
  values (req.id,req.rfp_number,clock_timestamp(),'Payment Completed',actor,p_actor_user_id,note,
          case when already_released then prior else 'Check Released' end,'Paid');
  insert into public.email_notifications
    (request_id,template_key,recipient_email,subject,payload,deduplication_key)
  values (req.id,'payment_completed',req.requestor_email,req.rfp_number || ' payment completed',
          jsonb_build_object('checkReleased', not already_released),
          req.id::text || ':payment_completed:' || req.version);
  return req;
end;
$$;
revoke all on function public.confirm_check_release(uuid,integer,uuid,text,text) from public, anon, authenticated;
grant execute on function public.confirm_check_release(uuid,integer,uuid,text,text) to service_role;
