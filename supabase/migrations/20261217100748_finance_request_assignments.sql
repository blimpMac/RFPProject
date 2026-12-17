-- The existing Finance Head checklist is the only source of category assignments.
-- No staff assignments, status changes or backdated notifications are created here.
comment on table public.finance_email_preferences is
  'Finance Head assignments for member alerts, queue access and actions. Empty or missing means none.';
alter table public.rfp_requests add column finance_category text
  generated always as (public.finance_request_email_category(rfp_type)) stored;
create index rfp_finance_category_submitted_idx
  on public.rfp_requests(finance_category, submitted_at desc);

-- Restrict direct authenticated reads as well as server-side service role queries.
-- NULL preserves existing non-member policies. An empty array denies every category.
create function private.my_finance_categories() returns text[]
language sql stable security definer set search_path = '' as $$
  select case when private.has_role('finance_reviewer') and not private.has_role('super_administrator')
    then coalesce((
      select f.allowed_types from public.finance_email_preferences f
      join public.profiles p on p.id = f.user_id and p.active
      where f.user_id = auth.uid()
        and not exists (select 1 from public.it_administrators i where i.user_id = f.user_id and i.active)
    ), '{}'::text[])
  end
$$;
revoke all on function private.my_finance_categories() from public,anon;
grant execute on function private.my_finance_categories() to authenticated;

create policy finance_request_scope on public.rfp_requests as restrictive for select to authenticated
  using ((select private.my_finance_categories()) is null
         or finance_category = any ((select private.my_finance_categories())::text[]));
create policy finance_log_scope on public.approval_logs as restrictive for select to authenticated
  using ((select private.my_finance_categories()) is null
         or exists (select 1 from public.rfp_requests r where r.id = approval_logs.request_id));
create policy finance_attachment_scope on public.request_attachments as restrictive for select to authenticated
  using ((select private.my_finance_categories()) is null
         or exists (select 1 from public.rfp_requests r where r.id = request_attachments.request_id));
create policy finance_file_scope on storage.objects as restrictive for select to authenticated
  using (bucket_id <> 'rfp-attachments' or (select private.my_finance_categories()) is null
         or exists (select 1 from public.request_attachments a where a.storage_path = objects.name
                    and a.storage_bucket = objects.bucket_id and a.status = 'available'));

-- Lock the current request and the actor's checklist for the duration of each write.
-- A concurrent reassignment and an approval cannot silently pass each other.
create function private.lock_assigned_request(p_id uuid, p_user uuid)
returns public.rfp_requests language plpgsql security invoker set search_path = '' as $$
declare req public.rfp_requests;
begin
  select * into req from public.rfp_requests where id = p_id for update;
  if not found then raise exception 'Request not found'; end if;
  perform 1 from public.finance_email_preferences f
    join public.profiles p on p.id = f.user_id and p.active
    join public.user_roles u on u.user_id = f.user_id and u.role = 'finance_reviewer'
    where f.user_id = p_user and req.finance_category = any(f.allowed_types)
      and not exists (select 1 from public.user_roles h where h.user_id = p_user and h.role = 'super_administrator')
      and not exists (select 1 from public.it_administrators i where i.user_id = p_user and i.active)
    for share of f, p, u;
  if not found then
    raise exception 'This request type is not assigned to you.' using errcode = '42501';
  end if;
  return req;
end $$;

-- Keep the established workflow logic and audit history behind guarded service RPCs.
alter function public.finance_workflow_action(uuid,text,text,text,uuid,date,text) set schema private;
alter function public.confirm_check_release(uuid,integer,uuid,text,text) set schema private;
create function public.finance_workflow_action(
  p_request_id uuid, p_action text, p_remarks text, p_actor_email text, p_actor_user_id uuid,
  p_planned_check_date date default null, p_change_reason text default null
) returns public.rfp_requests language plpgsql security invoker set search_path = '' as $$
begin
  perform private.lock_assigned_request(p_request_id,p_actor_user_id);
  return private.finance_workflow_action(p_request_id,p_action,p_remarks,p_actor_email,
                                        p_actor_user_id,p_planned_check_date,p_change_reason);
end $$;

create function public.confirm_check_release(
  p_request_id uuid, p_expected_version integer, p_actor_user_id uuid, p_actor_email text, p_remarks text
) returns public.rfp_requests language plpgsql security invoker set search_path = '' as $$
begin
  perform private.lock_assigned_request(p_request_id,p_actor_user_id);
  return private.confirm_check_release(p_request_id,p_expected_version,p_actor_user_id,p_actor_email,p_remarks);
end $$;

-- Server-validated receipt and stage edits, limited to the existing writable fields.
create function public.apply_finance_update(
  p_request_id uuid, p_actor_user_id uuid, p_expected_version integer, p_changes jsonb
) returns public.rfp_requests language plpgsql security invoker set search_path = '' as $$
declare req public.rfp_requests; changes public.rfp_requests;
begin
  req := private.lock_assigned_request(p_request_id,p_actor_user_id);
  if req.version is distinct from p_expected_version then
    raise exception 'Request changed. Refresh and try again.';
  end if;
  changes := jsonb_populate_record(req,p_changes);
  update public.rfp_requests set
    raw_record = changes.raw_record, finance_review = changes.finance_review,
    finance_review_at = changes.finance_review_at, finance_reviewed_by = changes.finance_reviewed_by,
    finance_remarks = changes.finance_remarks, planned_check_date = changes.planned_check_date,
    check_date_last_updated = changes.check_date_last_updated,
    check_date_change_reason = changes.check_date_change_reason,
    final_status = changes.final_status, last_action = changes.last_action,
    version = req.version + 1
  where id = req.id returning * into req;
  return req;
end $$;

revoke all on function private.lock_assigned_request(uuid,uuid),
  public.finance_workflow_action(uuid,text,text,text,uuid,date,text),
  public.confirm_check_release(uuid,integer,uuid,text,text),
  public.apply_finance_update(uuid,uuid,integer,jsonb) from public,anon,authenticated;
grant execute on function private.lock_assigned_request(uuid,uuid),
  public.finance_workflow_action(uuid,text,text,text,uuid,date,text),
  public.confirm_check_release(uuid,integer,uuid,text,text),
  public.apply_finance_update(uuid,uuid,integer,jsonb) to service_role;
notify pgrst, 'reload schema';
-- A Finance Member with no saved checklist must not receive every request alert.
-- Keep legacy/non-member destinations and non-member templates unchanged.
create or replace function public.finance_notification_allowed(
  p_recipient_email text, p_request_type text, p_template_key text
) returns boolean
language plpgsql stable set search_path = ''
as $allowed$
declare
  selected text[];
  is_finance_member boolean := false;
begin
  if p_template_key not in (
    'finance_review_required', 'hard_copy_verification_required', 'liquidation_submitted'
  ) then return true; end if;

  select p.active and not exists (select 1 from public.it_administrators it where it.user_id = p.id and it.active), pref.allowed_types into is_finance_member, selected
  from public.profiles p
  join public.user_roles ur on ur.user_id = p.id and ur.role = 'finance_reviewer'
  left join public.finance_email_preferences pref on pref.user_id = p.id
  where lower(p.email) = lower(btrim(coalesce(p_recipient_email, '')))
  and not exists (
    select 1 from public.user_roles head
    where head.user_id = p.id and head.role = 'super_administrator'
  )
  limit 1;

  -- Preserve delivery to legacy destinations that are not Finance Member accounts.
  if not found then return true; end if;
  -- A Finance Member must have an explicit checklist before receiving request alerts.
  if is_finance_member is not true or selected is null then return false; end if;
  return public.finance_request_email_category(p_request_type) = any(selected);
end
$allowed$;

revoke all on function public.finance_notification_allowed(text,text,text)
  from public, anon, authenticated;
grant execute on function public.finance_notification_allowed(text,text,text) to service_role;
comment on function public.finance_notification_allowed(text,text,text) is
  'Finance Member request-category filter. Unconfigured Finance Members receive no request alerts; the sender also checks queued jobs before delivery.';
