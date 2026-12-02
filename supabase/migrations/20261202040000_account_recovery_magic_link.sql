begin;

create table if not exists public.account_recovery_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  old_email text not null,
  new_email text not null,
  status text not null default 'pending'
    check (status in ('pending', 'completed', 'cancelled', 'expired')),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  completed_at timestamptz,
  constraint account_recovery_distinct_emails
    check (lower(trim(old_email)) <> lower(trim(new_email)))
);

create index if not exists account_recovery_requests_user_created_idx
  on public.account_recovery_requests (user_id, created_at desc);

create unique index if not exists account_recovery_requests_one_pending_per_user_idx
  on public.account_recovery_requests (user_id)
  where status = 'pending';

create unique index if not exists account_recovery_requests_pending_new_email_idx
  on public.account_recovery_requests (lower(new_email))
  where status = 'pending';

alter table public.account_recovery_requests enable row level security;
revoke all on table public.account_recovery_requests from public, anon, authenticated;
grant all on table public.account_recovery_requests to service_role;

create or replace function public.issue_account_recovery_request(
  p_user_id uuid,
  p_old_email text,
  p_new_email text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if p_user_id is null
    or p_old_email is null
    or p_new_email is null
    or length(trim(p_old_email)) = 0
    or length(trim(p_new_email)) = 0
    or length(p_old_email) > 254
    or length(p_new_email) > 254
    or lower(trim(p_old_email)) = lower(trim(p_new_email)) then
    raise exception 'Invalid account recovery request';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_user_id::text, 734291));

  update public.account_recovery_requests
    set status = 'cancelled'
    where user_id = p_user_id and status = 'pending';

  insert into public.account_recovery_requests (
    user_id, old_email, new_email, expires_at
  )
  values (
    p_user_id,
    lower(trim(p_old_email)),
    lower(trim(p_new_email)),
    now() + interval '30 minutes'
  )
  returning id into v_id;

  return v_id;
end;
$$;

create or replace function public.complete_account_recovery_request(
  p_request_id uuid,
  p_user_id uuid
)
returns table(old_email text, new_email text, department_keys text[])
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_request public.account_recovery_requests%rowtype;
  v_profile_email text;
  v_profile_active boolean;
  v_profile_protected boolean;
  v_departments text[] := array[]::text[];
begin
  if p_request_id is null or p_user_id is null then
    raise exception 'Invalid account recovery completion';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_user_id::text, 734291));

  select *
    into v_request
    from public.account_recovery_requests
    where id = p_request_id and user_id = p_user_id
    for update;

  if not found then
    raise exception 'ACCOUNT_RECOVERY_NOT_FOUND';
  end if;

  if v_request.status <> 'pending' then
    raise exception 'ACCOUNT_RECOVERY_NOT_PENDING';
  end if;

  if v_request.expires_at <= now() then
    update public.account_recovery_requests
      set status = 'expired'
      where id = p_request_id;
    raise exception 'ACCOUNT_RECOVERY_EXPIRED';
  end if;

  select email, active, protected_account
    into v_profile_email, v_profile_active, v_profile_protected
    from public.profiles
    where id = p_user_id
    for update;

  if not found
    or v_profile_active is distinct from true
    or v_profile_protected is true
    or lower(trim(v_profile_email)) <> lower(trim(v_request.old_email)) then
    raise exception 'ACCOUNT_RECOVERY_PROFILE_MISMATCH';
  end if;

  select coalesce(array_agg(distinct normalized_department), array[]::text[])
    into v_departments
    from public.department_approving_heads
    where user_id = p_user_id;

  update public.profiles
    set email = lower(trim(v_request.new_email)),
        department = null,
        updated_at = now()
    where id = p_user_id;

  delete from public.user_roles where user_id = p_user_id;
  delete from public.finance_email_preferences where user_id = p_user_id;
  delete from public.department_approving_heads where user_id = p_user_id;

  if cardinality(v_departments) > 0 then
    update public.approvers
      set active = false, updated_at = now()
      where normalized_department = any(v_departments)
        and lower(trim(approver_email)) = lower(trim(v_request.old_email));
  end if;

  update public.account_recovery_requests
    set status = 'completed', completed_at = now()
    where id = p_request_id;

  insert into public.audit_logs (
    table_name, record_id, operation, actor_user_id, actor_email, old_values, new_values
  )
  values (
    'account_recovery_requests',
    p_request_id::text,
    'ACCOUNT_RECOVERED',
    p_user_id,
    v_request.old_email,
    pg_catalog.jsonb_build_object('email', v_request.old_email),
    pg_catalog.jsonb_build_object('email', v_request.new_email, 'roles_cleared', true)
  );

  return query select v_request.old_email, v_request.new_email, v_departments;
end;
$$;

revoke all on function public.issue_account_recovery_request(uuid, text, text)
  from public, anon, authenticated;
revoke all on function public.complete_account_recovery_request(uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.issue_account_recovery_request(uuid, text, text)
  to service_role;
grant execute on function public.complete_account_recovery_request(uuid, uuid)
  to service_role;

commit;
