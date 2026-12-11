drop policy if exists requests_department_read on public.rfp_requests;
drop policy if exists requests_finance_read on public.rfp_requests;
create policy requests_staff_read on public.rfp_requests
for select using (
  (select public.has_role('finance_reviewer'::public.app_role))
  or (select public.has_role('super_administrator'::public.app_role))
  or (
    (select public.has_role('department_approver'::public.app_role))
    and exists (
      select 1
      from public.profiles
      where profiles.id = (select auth.uid())
        and profiles.active
        and lower(trim(leading '- ' from profiles.department)) = rfp_requests.normalized_department
    )
  )
);

drop policy if exists approvers_admin_write on public.approvers;
create policy approvers_admin_insert on public.approvers
for insert with check ((select public.has_role('administrator'::public.app_role)));
create policy approvers_admin_update on public.approvers
for update using ((select public.has_role('administrator'::public.app_role)))
with check ((select public.has_role('administrator'::public.app_role)));
create policy approvers_admin_delete on public.approvers
for delete using ((select public.has_role('administrator'::public.app_role)));

drop policy if exists approving_heads_admin_write on public.department_approving_heads;
create policy approving_heads_admin_insert on public.department_approving_heads
for insert with check (
  (select public.has_role('administrator'::public.app_role))
  or (select public.has_role('super_administrator'::public.app_role))
);
create policy approving_heads_admin_update on public.department_approving_heads
for update using (
  (select public.has_role('administrator'::public.app_role))
  or (select public.has_role('super_administrator'::public.app_role))
) with check (
  (select public.has_role('administrator'::public.app_role))
  or (select public.has_role('super_administrator'::public.app_role))
);
create policy approving_heads_admin_delete on public.department_approving_heads
for delete using (
  (select public.has_role('administrator'::public.app_role))
  or (select public.has_role('super_administrator'::public.app_role))
);

drop policy if exists settings_admin_write on public.system_settings;
create policy settings_admin_insert on public.system_settings
for insert with check ((select public.has_role('administrator'::public.app_role)));
create policy settings_admin_update on public.system_settings
for update using ((select public.has_role('administrator'::public.app_role)))
with check ((select public.has_role('administrator'::public.app_role)));
create policy settings_admin_delete on public.system_settings
for delete using ((select public.has_role('administrator'::public.app_role)));

drop policy if exists roles_super_admin_write on public.user_roles;
create policy roles_super_admin_insert on public.user_roles
for insert with check ((select public.has_role('super_administrator'::public.app_role)));
create policy roles_super_admin_update on public.user_roles
for update using ((select public.has_role('super_administrator'::public.app_role)))
with check ((select public.has_role('super_administrator'::public.app_role)));
create policy roles_super_admin_delete on public.user_roles
for delete using ((select public.has_role('super_administrator'::public.app_role)));
