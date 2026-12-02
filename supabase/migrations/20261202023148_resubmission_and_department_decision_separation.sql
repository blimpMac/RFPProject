begin;

create table if not exists public.requestor_resubmission_tokens (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.rfp_requests(id) on delete cascade,
  token_hash text not null unique,
  expires_at timestamptz not null,
  used_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists requestor_resubmission_tokens_request_idx
  on public.requestor_resubmission_tokens(request_id, created_at desc);
alter table public.requestor_resubmission_tokens enable row level security;
revoke all on public.requestor_resubmission_tokens from public, anon, authenticated;
grant all on public.requestor_resubmission_tokens to service_role;

create or replace function public.decide_department_request(
  p_request_id uuid,
  p_decision text,
  p_remarks text,
  p_actor_email text,
  p_actor_user_id uuid default null
) returns public.rfp_requests
language plpgsql security definer set search_path=public
as $$
declare
  req public.rfp_requests;
  next_status text;
  action_name text;
  notification_key text;
  notification_subject text;
  reviewer record;
  notification_version integer;
begin
  if p_decision not in ('approve','reject','return') then
    raise exception 'Invalid department decision';
  end if;
  if p_decision in ('reject','return') and nullif(trim(p_remarks),'') is null then
    raise exception 'Remarks are required when rejecting or returning a request';
  end if;
  select * into req from public.rfp_requests where id=p_request_id for update;
  if not found then raise exception 'Request not found'; end if;
  if req.final_status <> 'Pending Department Approval' then
    raise exception 'This request is not awaiting department approval';
  end if;

  next_status := case p_decision
    when 'approve' then 'Pending Finance Review'
    when 'reject' then 'Department Rejected'
    else 'Returned to Requestor'
  end;
  action_name := case p_decision
    when 'approve' then 'Department Approved'
    when 'reject' then 'Department Rejected'
    else 'Returned for Correction'
  end;
  notification_key := case p_decision
    when 'approve' then 'department_approved'
    when 'reject' then 'department_rejected'
    else 'department_returned'
  end;
  notification_subject := req.rfp_number || case p_decision
    when 'approve' then ' approved by department'
    when 'reject' then ' rejected by department'
    else ' returned for correction'
  end;
  notification_version := req.version + 1;

  update public.rfp_requests set
    department_approval = case p_decision when 'approve' then 'Approved' when 'reject' then 'Rejected' else 'Returned' end,
    department_approval_at = now(),
    department_approval_remarks = nullif(trim(p_remarks),''),
    department_approved_by = p_actor_user_id,
    finance_review = case when p_decision='approve' then 'Pending' else finance_review end,
    finance_review_at = case when p_decision='approve' then null else finance_review_at end,
    final_status = next_status,
    last_action = action_name,
    version = notification_version
  where id=req.id returning * into req;

  update public.approval_tokens set revoked_at=now()
    where request_id=req.id and used_at is null and revoked_at is null;

  insert into public.approval_logs(
    request_id,rfp_number,action,actor_email,actor_user_id,remarks,previous_status,new_status
  ) values (
    req.id,req.rfp_number,action_name,lower(p_actor_email),p_actor_user_id,
    nullif(trim(p_remarks),''),'Pending Department Approval',next_status
  );

  insert into public.email_notifications(
    request_id,template_key,recipient_email,subject,payload,deduplication_key
  ) values (
    req.id,notification_key,req.requestor_email,notification_subject,
    jsonb_build_object('remarks',nullif(trim(p_remarks),'')),
    req.id::text||':department_dashboard:'||p_decision||':'||notification_version
  );

  if p_decision='approve' then
    for reviewer in
      select distinct lower(u.email) email
      from auth.users u join public.user_roles ur on ur.user_id=u.id
      where ur.role='finance_reviewer' and u.email is not null
    loop
      insert into public.email_notifications(
        request_id,template_key,recipient_email,subject,payload,deduplication_key
      ) values (
        req.id,'finance_review_required',reviewer.email,
        'Finance review required: '||req.rfp_number,'{}',
        req.id::text||':finance_review:'||notification_version||':'||reviewer.email
      ) on conflict(deduplication_key) do nothing;
    end loop;
  end if;
  return req;
end $$;

create or replace function public.department_rereview_action(
  p_request_id uuid,
  p_decision text,
  p_remarks text,
  p_actor_email text,
  p_actor_user_id uuid
) returns public.rfp_requests
language plpgsql security definer set search_path=public
as $$
declare
  req public.rfp_requests;
  next_status text;
  action_name text;
  notification_key text;
  reviewer record;
  notification_version integer;
begin
  if p_decision not in ('approve','reject','return') then
    raise exception 'Invalid department re-review action';
  end if;
  if p_decision in ('reject','return') and nullif(trim(p_remarks),'') is null then
    raise exception 'Remarks are required when rejecting or returning a request';
  end if;
  select * into req from public.rfp_requests where id=p_request_id for update;
  if not found then raise exception 'Request not found'; end if;
  if req.final_status <> 'Returned to Department Approver' then
    raise exception 'Request is not awaiting department re-review';
  end if;

  next_status := case p_decision
    when 'approve' then 'Pending Finance Review'
    when 'reject' then 'Department Rejected'
    else 'Returned to Requestor'
  end;
  action_name := case p_decision
    when 'approve' then 'Department Re-approved'
    when 'reject' then 'Department Rejected'
    else 'Returned for Correction'
  end;
  notification_key := case p_decision
    when 'approve' then 'department_approved'
    when 'reject' then 'department_rejected'
    else 'department_returned'
  end;
  notification_version := req.version+1;

  update public.rfp_requests set
    department_approval=case p_decision when 'approve' then 'Approved' when 'reject' then 'Rejected' else 'Returned' end,
    department_approval_at=now(),
    department_approval_remarks=nullif(trim(p_remarks),''),
    department_approved_by=p_actor_user_id,
    finance_review=case when p_decision='approve' then 'Pending' else finance_review end,
    finance_review_at=case when p_decision='approve' then null else finance_review_at end,
    final_status=next_status,last_action=action_name,version=notification_version
  where id=req.id returning * into req;

  insert into public.approval_logs(
    request_id,rfp_number,action,actor_email,actor_user_id,remarks,previous_status,new_status
  ) values (
    req.id,req.rfp_number,action_name,lower(p_actor_email),p_actor_user_id,
    nullif(trim(p_remarks),''),'Returned to Department Approver',next_status
  );

  insert into public.email_notifications(
    request_id,template_key,recipient_email,subject,payload,deduplication_key
  ) values (
    req.id,notification_key,req.requestor_email,
    req.rfp_number||case p_decision when 'approve' then ' approved by department' when 'reject' then ' rejected by department' else ' returned for correction' end,
    jsonb_build_object('remarks',nullif(trim(p_remarks),'')),
    req.id::text||':department_rereview:'||p_decision||':'||notification_version
  );

  if p_decision='approve' then
    for reviewer in
      select distinct lower(u.email) email
      from auth.users u join public.user_roles ur on ur.user_id=u.id
      where ur.role='finance_reviewer' and u.email is not null
    loop
      insert into public.email_notifications(
        request_id,template_key,recipient_email,subject,payload,deduplication_key
      ) values (
        req.id,'finance_review_required',reviewer.email,
        'Finance re-review required: '||req.rfp_number,'{}',
        req.id::text||':finance_rereview:'||notification_version||':'||reviewer.email
      ) on conflict(deduplication_key) do nothing;
    end loop;
  end if;
  return req;
end $$;

revoke all on function public.decide_department_request(uuid,text,text,text,uuid) from public,anon,authenticated;
revoke all on function public.department_rereview_action(uuid,text,text,text,uuid) from public,anon,authenticated;
grant execute on function public.decide_department_request(uuid,text,text,text,uuid) to service_role;
grant execute on function public.department_rereview_action(uuid,text,text,text,uuid) to service_role;

commit;
