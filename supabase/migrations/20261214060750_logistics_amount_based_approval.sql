-- The roster order determines the ceiling, not the caller or a submitted name.
create or replace function private.logistics_approval_position(p_department text, p_amount numeric)
returns smallint language sql immutable security invoker set search_path = '' as $$
  select case
    when regexp_replace(lower(trim(coalesce(p_department,''))), '[[:space:]-]+', '', 'g')
      in ('logistics','greenlightlogistics','greenmetallogistics')
    then case when p_amount is null or p_amount <= 0 then null
              when p_amount <= 30000 then 1::smallint else 2::smallint end
    else null
  end;
$$;

create or replace function private.logistics_approval_head(p_department text, p_amount numeric)
returns table (user_id uuid, email text, full_name text)
language plpgsql stable security invoker set search_path = '' as $$
begin
  return query
    select p.id, lower(p.email), coalesce(nullif(trim(p.full_name),''),p.email)
    from public.department_approving_heads h
    join public.profiles p on p.id=h.user_id and p.active
    join auth.users u on u.id=p.id and u.email_confirmed_at is not null
    where h.normalized_department=lower(trim(leading '- ' from p_department))
      and h.position=private.logistics_approval_position(p_department,p_amount)
      and exists(select 1 from public.user_roles r where r.user_id=p.id and r.role='department_approver')
      and nullif(trim(p.email),'') is not null
      and lower(p.email)=lower(u.email);
  if not found then
    raise exception 'The required Logistics approval tier has no active, confirmed Department Head';
  end if;
end;
$$;
revoke all on function private.logistics_approval_position(text,numeric) from public,anon,authenticated;
revoke all on function private.logistics_approval_head(text,numeric) from public,anon,authenticated;
grant execute on function private.logistics_approval_position(text,numeric) to service_role;
grant execute on function private.logistics_approval_head(text,numeric) to service_role;

CREATE OR REPLACE FUNCTION public.start_rfp_submission(p_request jsonb, p_idempotency_key uuid, p_tracking_hash text, p_attachments jsonb DEFAULT '[]'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare req public.rfp_requests; approver public.approvers; item jsonb;
        idx integer:=0; head_names text; head_count integer; logistics_head record;
begin
  select * into req from public.rfp_requests where idempotency_key=p_idempotency_key;
  if found then return jsonb_build_object('requestId',req.id,'rfpNumber',req.rfp_number,'status',req.final_status,'duplicate',true); end if;
  select * into approver from public.approvers
    where active and normalized_department=lower(trim(leading '- ' from p_request->>'department')) limit 1;
  if not found then raise exception 'No active approver is assigned to this department'; end if;
  select count(*),string_agg(coalesce(nullif(trim(p.full_name),''),'Approving Head'),', ' order by h.position)
    into head_count,head_names from public.department_approving_heads h join public.profiles p on p.id=h.user_id and p.active
    where h.normalized_department=lower(trim(leading '- ' from p_request->>'department'));
  if head_count not between 1 and 2 then head_names:=approver.approver_name; end if;
  if private.logistics_approval_position(p_request->>'department',(p_request->>'amount')::numeric) is not null then
    select * into logistics_head from private.logistics_approval_head(p_request->>'department',(p_request->>'amount')::numeric);
    head_names:=logistics_head.full_name;
    approver.approver_email:=logistics_head.email;
  end if;
  insert into public.rfp_requests(
    rfp_number,requestor_email,requestor_name,department,normalized_department,project_class,rfp_type,normalized_rfp_type,
    supplier_payee,purpose_description,amount,required_payment_date,approving_head,approver_id,approver_email,
    public_tracking_hash,idempotency_key,final_status,last_action
  ) values (
    public.next_rfp_number(p_request->>'rfpType'),lower(p_request->>'requestorEmail'),p_request->>'requestorName',p_request->>'department',lower(trim(leading '- ' from p_request->>'department')),
    p_request->>'projectClass',p_request->>'rfpType',lower(trim(leading '- ' from p_request->>'rfpType')),p_request->>'supplierPayee',
    p_request->>'purposeDescription',(p_request->>'amount')::numeric,(p_request->>'requiredPaymentDate')::date,head_names,
    approver.id,approver.approver_email,p_tracking_hash,p_idempotency_key,'Draft Uploading','Draft Created'
  ) returning * into req;
  for item in select * from jsonb_array_elements(p_attachments) loop
    idx:=idx+1;
    insert into public.request_attachments(request_id,original_filename,storage_path,mime_type,size_bytes)
    values(req.id,item->>'name',req.id::text||'/'||idx::text||'-'||regexp_replace(item->>'name','[^A-Za-z0-9._-]','_','g'),item->>'type',(item->>'size')::bigint);
  end loop;
  return jsonb_build_object('requestId',req.id,'rfpNumber',req.rfp_number,'status',req.final_status,'duplicate',false);
end;
$function$;

CREATE OR REPLACE FUNCTION public.finalize_rfp_submission(p_request_id uuid, p_review_token_hash text, p_review_token_ciphertext text, p_review_expires_at timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare req public.rfp_requests; reviewer record; reviewer_count integer:=0; logistics_head record;
begin
  select * into req from public.rfp_requests where id=p_request_id for update;
  if not found then raise exception 'Request not found'; end if;
  if req.final_status <> 'Draft Uploading' then return jsonb_build_object('rfpNumber',req.rfp_number,'status',req.final_status,'duplicate',true); end if;
  if exists(select 1 from public.request_attachments where request_id=req.id and status <> 'available') then raise exception 'All declared attachments must be uploaded before submission'; end if;
  if private.logistics_approval_position(req.department,req.amount) is not null then
    select * into logistics_head from private.logistics_approval_head(req.department,req.amount);
    update public.rfp_requests set approver_email=logistics_head.email,approving_head=logistics_head.full_name
      where id=req.id returning * into req;
  end if;
  update public.rfp_requests set submitted_at=now(),department_approval='Pending',finance_review='Not Started',
    final_status='Pending Department Approval',last_action='Submitted',version=version+1 where id=req.id returning * into req;
  insert into public.approval_logs(request_id,rfp_number,occurred_at,action,actor_email,new_status)
    values(req.id,req.rfp_number,req.submitted_at,'Submitted',req.requestor_email,'Pending Department Approval');
  insert into public.form_responses(source_timestamp,requestor_email,requestor_name,department,normalized_department,project_class,rfp_type,
    normalized_rfp_type,supplier_payee,purpose_description,amount,required_payment_date,approving_head,matched_request_id,match_status,match_method,raw_record)
  values(req.submitted_at,req.requestor_email,req.requestor_name,req.department,req.normalized_department,req.project_class,req.rfp_type,
    req.normalized_rfp_type,req.supplier_payee,req.purpose_description,req.amount,req.required_payment_date,req.approving_head,req.id,'matched','native_submission','{}');
  insert into public.approval_tokens(request_id,token_hash,reviewer_email,expires_at)
    values(req.id,p_review_token_hash,req.approver_email,p_review_expires_at);
  for reviewer in select p.id,p.email from public.department_approving_heads h join public.profiles p on p.id=h.user_id and p.active
    where h.normalized_department=req.normalized_department
      and (private.logistics_approval_position(req.department,req.amount) is null or
           (h.position=private.logistics_approval_position(req.department,req.amount) and lower(p.email)=lower(req.approver_email)))
    order by h.position loop
    reviewer_count:=reviewer_count+1;
    insert into public.email_notifications(request_id,template_key,recipient_email,subject,payload,deduplication_key)
    values(req.id,'supervisor_review',lower(reviewer.email),'Review required: '||req.rfp_number,
      jsonb_build_object('reviewTokenCiphertext',p_review_token_ciphertext),req.id::text||':supervisor_review:'||reviewer.id::text);
  end loop;
  if reviewer_count=0 then
    insert into public.email_notifications(request_id,template_key,recipient_email,subject,payload,deduplication_key)
    values(req.id,'supervisor_review',req.approver_email,'Review required: '||req.rfp_number,
      jsonb_build_object('reviewTokenCiphertext',p_review_token_ciphertext),req.id::text||':supervisor_review');
  end if;
  return jsonb_build_object('rfpNumber',req.rfp_number,'status',req.final_status,'requestId',req.id);
end $function$;

CREATE OR REPLACE FUNCTION public.resubmit_returned_request(p_request_id uuid, p_tracking_hash text, p_review_token_hash text, p_review_token_ciphertext text, p_review_expires_at timestamp with time zone, p_correction_note text)
 RETURNS rfp_requests
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare req public.rfp_requests; previous_status text; notification_version integer; reviewer record; reviewer_count integer:=0; logistics_head record;
begin
  if nullif(trim(p_correction_note),'') is null then raise exception 'A correction note is required'; end if;
  select * into req from public.rfp_requests where id=p_request_id and public_tracking_hash=p_tracking_hash for update;
  if not found then raise exception 'Invalid tracking credential'; end if;
  if req.final_status <> 'Returned to Requestor' then raise exception 'Only a request returned to the requestor can be resubmitted'; end if;
  if private.logistics_approval_position(req.department,req.amount) is not null then
    select * into logistics_head from private.logistics_approval_head(req.department,req.amount);
    update public.rfp_requests set approver_email=logistics_head.email,approving_head=logistics_head.full_name
      where id=req.id returning * into req;
  end if;
  previous_status:=req.final_status; notification_version:=req.version+1;
  update public.approval_tokens set revoked_at=now() where request_id=req.id and used_at is null and revoked_at is null;
  update public.rfp_requests set department_approval='Pending',department_approval_at=null,
    department_approval_remarks=null,finance_review='Not Started',finance_review_at=null,finance_remarks=null,
    final_status='Pending Department Approval',last_action='Resubmitted by Requestor',version=notification_version
    where id=req.id returning * into req;
  insert into public.approval_tokens(request_id,token_hash,reviewer_email,expires_at)
    values(req.id,p_review_token_hash,req.approver_email,p_review_expires_at);
  insert into public.approval_logs(request_id,rfp_number,action,actor_email,remarks,previous_status,new_status)
    values(req.id,req.rfp_number,'Resubmitted by Requestor',req.requestor_email,trim(p_correction_note),previous_status,'Pending Department Approval');
  for reviewer in select p.id,p.email from public.department_approving_heads h join public.profiles p on p.id=h.user_id and p.active
    where h.normalized_department=req.normalized_department
      and (private.logistics_approval_position(req.department,req.amount) is null or
           (h.position=private.logistics_approval_position(req.department,req.amount) and lower(p.email)=lower(req.approver_email)))
    order by h.position loop
    reviewer_count:=reviewer_count+1;
    insert into public.email_notifications(request_id,template_key,recipient_email,subject,payload,deduplication_key)
    values(req.id,'supervisor_review',lower(reviewer.email),'Review required: '||req.rfp_number,
      jsonb_build_object('reviewTokenCiphertext',p_review_token_ciphertext,'correctionNote',trim(p_correction_note)),
      req.id::text||':supervisor_review:resubmit:'||notification_version||':'||reviewer.id::text);
  end loop;
  if reviewer_count=0 then
    insert into public.email_notifications(request_id,template_key,recipient_email,subject,payload,deduplication_key)
    values(req.id,'supervisor_review',req.approver_email,'Review required: '||req.rfp_number,
      jsonb_build_object('reviewTokenCiphertext',p_review_token_ciphertext,'correctionNote',trim(p_correction_note)),
      req.id::text||':supervisor_review:resubmit:'||notification_version);
  end if;
  return req;
end $function$;

CREATE OR REPLACE FUNCTION public.decide_department_request(p_request_id uuid, p_decision text, p_remarks text, p_actor_email text, p_actor_user_id uuid DEFAULT NULL::uuid)
 RETURNS rfp_requests
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare req public.rfp_requests; next_status text; action_name text; notification_key text; reviewer record; notification_version integer;
begin
 if p_decision not in ('approve','reject','return') then raise exception 'Invalid department decision'; end if;
 if p_decision in ('reject','return') and nullif(trim(p_remarks),'') is null then raise exception 'Remarks are required when rejecting or returning a request'; end if;
 select * into req from public.rfp_requests where id=p_request_id for update;
 if not found then raise exception 'Request not found'; end if;
 if req.final_status <> 'Pending Department Approval' then raise exception 'This request is not awaiting department approval'; end if;
 if private.logistics_approval_position(req.department,req.amount) is not null and not exists (
   select 1 from private.logistics_approval_head(req.department,req.amount) h
   where h.email=lower(p_actor_email) and h.user_id=p_actor_user_id
 ) then raise exception 'This request belongs to the other Logistics approval tier'; end if;

 next_status:=case p_decision when 'approve' then 'Pending Finance Review' when 'reject' then 'Department Rejected' else 'Returned to Requestor' end;
 action_name:=case p_decision when 'approve' then 'Department Approved' when 'reject' then 'Department Rejected' else 'Returned for Correction' end;
 notification_key:=case p_decision when 'approve' then 'department_approved' when 'reject' then 'department_rejected' else 'department_returned' end;
 notification_version:=req.version+1;
 update public.rfp_requests set
  department_approval=case p_decision when 'approve' then 'Approved' when 'reject' then 'Rejected' else 'Returned' end,
  department_approval_at=now(),department_approval_remarks=nullif(trim(p_remarks),''),
  department_approved_by=p_actor_user_id,
  finance_review=case when p_decision='approve' then 'Pending' else finance_review end,
  finance_review_at=case when p_decision='approve' then null else finance_review_at end,
  final_status=next_status,last_action=action_name,version=notification_version
 where id=req.id returning * into req;
 update public.approval_tokens set revoked_at=now() where request_id=req.id and used_at is null and revoked_at is null;
 insert into public.approval_logs(request_id,rfp_number,action,actor_email,actor_user_id,remarks,previous_status,new_status)
 values(req.id,req.rfp_number,action_name,lower(p_actor_email),p_actor_user_id,nullif(trim(p_remarks),''),'Pending Department Approval',next_status);
 insert into public.email_notifications(request_id,template_key,recipient_email,subject,payload,deduplication_key)
 values(req.id,notification_key,req.requestor_email,
  req.rfp_number||case p_decision when 'approve' then ' approved by department' when 'reject' then ' rejected by department' else ' returned for correction' end,
  jsonb_build_object('remarks',nullif(trim(p_remarks),'')),req.id::text||':department_dashboard:'||p_decision||':'||notification_version);
 if p_decision='approve' then
  for reviewer in select distinct lower(u.email) email from auth.users u join public.user_roles ur on ur.user_id=u.id where ur.role='finance_reviewer' and u.email is not null loop
   insert into public.email_notifications(request_id,template_key,recipient_email,subject,payload,deduplication_key)
   values(req.id,'finance_review_required',reviewer.email,'Finance review required: '||req.rfp_number,'{}',req.id::text||':finance_review:'||notification_version||':'||reviewer.email)
   on conflict(deduplication_key) do nothing;
  end loop;
 end if;
 return req;
end $function$;

CREATE OR REPLACE FUNCTION public.department_rereview_action(p_request_id uuid, p_decision text, p_remarks text, p_actor_email text, p_actor_user_id uuid)
 RETURNS rfp_requests
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare req public.rfp_requests; next_status text; action_name text; notification_key text; reviewer record; notification_version integer;
begin
 if p_decision not in ('approve','reject','return') then raise exception 'Invalid department re-review action'; end if;
 if p_decision in ('reject','return') and nullif(trim(p_remarks),'') is null then raise exception 'Remarks are required when rejecting or returning a request'; end if;
 select * into req from public.rfp_requests where id=p_request_id for update;
 if not found then raise exception 'Request not found'; end if;
 if req.final_status <> 'Returned to Department Approver' then raise exception 'Request is not awaiting department re-review'; end if;
 if private.logistics_approval_position(req.department,req.amount) is not null and not exists (
   select 1 from private.logistics_approval_head(req.department,req.amount) h
   where h.email=lower(p_actor_email) and h.user_id=p_actor_user_id
 ) then raise exception 'This request belongs to the other Logistics approval tier'; end if;

 next_status:=case p_decision when 'approve' then 'Pending Finance Review' when 'reject' then 'Department Rejected' else 'Returned to Requestor' end;
 action_name:=case p_decision when 'approve' then 'Department Re-approved' when 'reject' then 'Department Rejected' else 'Returned for Correction' end;
 notification_key:=case p_decision when 'approve' then 'department_approved' when 'reject' then 'department_rejected' else 'department_returned' end;
 notification_version:=req.version+1;
 update public.rfp_requests set
  department_approval=case p_decision when 'approve' then 'Approved' when 'reject' then 'Rejected' else 'Returned' end,
  department_approval_at=now(),department_approval_remarks=nullif(trim(p_remarks),''),
  department_approved_by=p_actor_user_id,
  finance_review=case when p_decision='approve' then 'Pending' else finance_review end,
  finance_review_at=case when p_decision='approve' then null else finance_review_at end,
  final_status=next_status,last_action=action_name,version=notification_version
 where id=req.id returning * into req;
 insert into public.approval_logs(request_id,rfp_number,action,actor_email,actor_user_id,remarks,previous_status,new_status)
 values(req.id,req.rfp_number,action_name,lower(p_actor_email),p_actor_user_id,nullif(trim(p_remarks),''),'Returned to Department Approver',next_status);
 insert into public.email_notifications(request_id,template_key,recipient_email,subject,payload,deduplication_key)
 values(req.id,notification_key,req.requestor_email,
  req.rfp_number||case p_decision when 'approve' then ' approved by department' when 'reject' then ' rejected by department' else ' returned for correction' end,
  jsonb_build_object('remarks',nullif(trim(p_remarks),'')),req.id::text||':department_rereview:'||p_decision||':'||notification_version);
 if p_decision='approve' then
  for reviewer in select distinct lower(u.email) email from auth.users u join public.user_roles ur on ur.user_id=u.id where ur.role='finance_reviewer' and u.email is not null loop
   insert into public.email_notifications(request_id,template_key,recipient_email,subject,payload,deduplication_key)
   values(req.id,'finance_review_required',reviewer.email,'Finance re-review required: '||req.rfp_number,'{}',req.id::text||':finance_rereview:'||notification_version||':'||reviewer.email)
   on conflict(deduplication_key) do nothing;
  end loop;
 end if;
 return req;
end $function$;

CREATE OR REPLACE FUNCTION public.consume_department_review(p_token_hash text, p_decision text, p_remarks text)
 RETURNS rfp_requests
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  req public.rfp_requests;
  tok public.approval_tokens;
  next_status text;
  action_name text;
  notification_key text;
  notification_subject text;
  reviewer record;
  notification_version integer;
begin
  if p_decision not in ('approve','reject','return') then
    raise exception 'Invalid decision';
  end if;
  if p_decision in ('reject','return') and nullif(trim(p_remarks),'') is null then
    raise exception 'Remarks are required when rejecting or returning a request';
  end if;

  select * into tok
  from public.approval_tokens
  where token_hash=p_token_hash
  for update;
  if not found or tok.used_at is not null or tok.revoked_at is not null or tok.expires_at < now() then
    raise exception 'Review credential is invalid or expired';
  end if;

  select * into req
  from public.rfp_requests
  where id=tok.request_id
  for update;
  if req.final_status <> 'Pending Department Approval' then
    raise exception 'This request has already been decided';
  end if;
 if private.logistics_approval_position(req.department,req.amount) is not null and not exists (
   select 1 from private.logistics_approval_head(req.department,req.amount) h
   where h.email=lower(tok.reviewer_email)
 ) then raise exception 'This request belongs to the other Logistics approval tier'; end if;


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

  update public.rfp_requests
  set department_approval=case p_decision
      when 'approve' then 'Approved'
      when 'reject' then 'Rejected'
      else 'Returned'
    end,
    department_approval_at=now(),
    department_approval_remarks=nullif(trim(p_remarks),''),
    final_status=next_status,
    last_action=action_name,
    version=notification_version
  where id=req.id
  returning * into req;

  update public.approval_tokens set used_at=now() where id=tok.id;
  insert into public.approval_logs(
    request_id,rfp_number,action,actor_email,remarks,previous_status,new_status
  ) values (
    req.id,req.rfp_number,action_name,lower(tok.reviewer_email),nullif(trim(p_remarks),''),
    'Pending Department Approval',next_status
  );
  insert into public.email_notifications(
    request_id,template_key,recipient_email,subject,payload,deduplication_key
  ) values (
    req.id,notification_key,req.requestor_email,notification_subject,
    jsonb_build_object('remarks',nullif(trim(p_remarks),'')),
    req.id::text||':department_'||p_decision||':'||notification_version||':requestor'
  );

  if p_decision='approve' then
    for reviewer in
      select distinct lower(u.email) email
      from auth.users u
      join public.user_roles ur on ur.user_id=u.id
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
end $function$;
