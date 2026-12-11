drop policy if exists profiles_self_read on public.profiles;
create policy profiles_self_read on public.profiles
for select using (
  (id = (select auth.uid()))
  or (select public.has_role('administrator'::public.app_role))
);

drop policy if exists requests_department_read on public.rfp_requests;
create policy requests_department_read on public.rfp_requests
for select using (
  (select public.has_role('department_approver'::public.app_role))
  and exists (
    select 1
    from public.profiles
    where profiles.id = (select auth.uid())
      and profiles.active
      and lower(trim(leading '- ' from profiles.department)) = rfp_requests.normalized_department
  )
);

drop policy if exists roles_staff_read on public.user_roles;
create policy roles_staff_read on public.user_roles
for select using (
  user_id = (select auth.uid())
  or (select public.has_role('administrator'::public.app_role))
);
