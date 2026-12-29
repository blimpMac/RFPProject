-- Only the active Finance Head may process every category. The existing
-- release function still requires an assigned Finance Member.
create or replace function private.lock_assigned_request(p_id uuid, p_user uuid)
returns public.rfp_requests language plpgsql security invoker set search_path = ''
as $$
declare req public.rfp_requests;
begin
  select * into req from public.rfp_requests where id = p_id for update;
  if not found then raise exception 'Request not found'; end if;
  if exists (select 1 from public.it_administrators where user_id = p_user and active) then
    raise exception 'IT accounts cannot process requests.' using errcode = '42501';
  end if;
  perform 1 from public.profiles p
    join public.user_roles u on u.user_id = p.id
    where p.id = p_user and p.active and u.role = 'super_administrator'
    for share of p, u;
  if found then return req; end if;
  perform 1 from public.finance_email_preferences f
    join public.profiles p on p.id = f.user_id and p.active
    join public.user_roles u on u.user_id = f.user_id and u.role = 'finance_reviewer'
    where f.user_id = p_user and req.finance_category = any(f.allowed_types)
    for share of f, p, u;
  if not found then
    raise exception 'This request type is not assigned to you.' using errcode = '42501';
  end if;
  return req;
end $$;

-- Run inside both finalization transactions. A checklist, deleted file or
-- unfinished upload never qualifies. Keep previous submissions unchanged.
create or replace function private.require_rfp_document()
returns trigger language plpgsql security invoker set search_path = ''
as $$
begin
  perform 1 from public.request_attachments a
    where a.request_id = new.id and a.status = 'available'
      and a.storage_path is not null and a.size_bytes > 0
    limit 1 for share;
  if not found then
    raise exception 'Attach at least one external document before submitting.' using errcode = '23514';
  end if;
  return new;
end $$;
revoke all on function private.require_rfp_document() from public, anon, authenticated;
create trigger require_rfp_document before update of final_status on public.rfp_requests
for each row when (old.final_status in ('Draft Uploading','Returned to Requestor')
  and new.final_status = 'Pending Department Approval')
execute function private.require_rfp_document();

-- Auth owns login addresses. Update the directory, active routing and audit
-- trail together, without deleting roles, team assignments, or history.
create or replace function public.sync_managed_staff_email(
  p_actor uuid, p_user uuid, p_previous text, p_email text
) returns void language plpgsql security invoker set search_path = ''
as $$
begin
  if p_actor = p_user or not exists (
    select 1 from public.profiles p join public.user_roles u on u.user_id=p.id
    where p.id=p_actor and p.active and u.role='super_administrator'
  ) or exists (select 1 from public.it_administrators where user_id in (p_actor,p_user) and active)
    or exists (select 1 from public.user_roles where user_id=p_user and role='super_administrator') then
    raise exception 'This account cannot be changed.' using errcode='42501';
  end if;
  update public.profiles set email=p_email
    where id=p_user and not coalesce(protected_account,false) and lower(email)=lower(p_previous);
  if not found then raise exception 'Account changed. Reload the directory.'; end if;
  update public.approvers a set approver_email=p_email
    where a.active and lower(a.approver_email)=lower(p_previous)
      and exists (select 1 from public.department_approving_heads h
        where h.user_id=p_user and h.normalized_department=a.normalized_department);
  update public.approval_tokens set revoked_at=now()
    where lower(reviewer_email)=lower(p_previous) and used_at is null and revoked_at is null;
  update public.email_notifications set status='cancelled', last_error='Staff address changed'
    where lower(recipient_email)=lower(p_previous) and template_key='supervisor_review'
      and status in ('queued','retry','failed');
  insert into public.audit_logs(table_name,record_id,operation,actor_user_id,actor_email,old_values,new_values)
    select 'profiles',p_user::text,'UPDATE',p_actor,email,
      jsonb_build_object('email',p_previous),jsonb_build_object('email',p_email)
    from public.profiles where id=p_actor;
end $$;
revoke all on function public.sync_managed_staff_email(uuid,uuid,text,text) from public, anon, authenticated;
grant execute on function public.sync_managed_staff_email(uuid,uuid,text,text) to service_role;

-- The original advance carries its own number, and liquidation records
-- carry the verified advance number even if filed in a later month.
alter table public.rfp_requests add column ca_reference text generated always as
  (case when rfp_type='Cash Advance (CA)' then rfp_number
    when rfp_type='CA Liquidation' then raw_record->>'ca_reference' end) stored;
alter table public.form_responses add column ca_reference text;
update public.form_responses f set ca_reference=r.ca_reference
  from public.rfp_requests r where f.matched_request_id=r.id and r.ca_reference is not null;
create function private.copy_ca_reference() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
  select r.ca_reference into new.ca_reference from public.rfp_requests r where r.id=new.matched_request_id;
  return new;
end $$;
revoke all on function private.copy_ca_reference() from public,anon,authenticated;
create trigger form_ca_reference before insert or update of matched_request_id on public.form_responses
for each row execute function private.copy_ca_reference();
create function private.sync_ca_reference() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
  update public.form_responses set ca_reference=new.ca_reference where matched_request_id=new.id;
  return new;
end $$;
revoke all on function private.sync_ca_reference() from public,anon,authenticated;
create trigger sync_ca_reference after update on public.rfp_requests
for each row when (new.ca_reference is distinct from old.ca_reference)
execute function private.sync_ca_reference();
