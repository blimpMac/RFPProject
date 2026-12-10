begin;

-- Role helpers are SECURITY DEFINER because they read the protected role table.
-- They are only needed by authenticated RLS checks and trusted server operations.
revoke all on function public.has_role(public.app_role) from public, anon;
revoke all on function public.is_staff() from public, anon;
grant execute on function public.has_role(public.app_role) to authenticated, service_role;
grant execute on function public.is_staff() to authenticated, service_role;

-- Use only the current application role model. The legacy administrator role
-- is not assigned by the application and must not grant access.
drop policy if exists profiles_self_read on public.profiles;
create policy profiles_self_read on public.profiles
  for select to authenticated
  using (id = (select auth.uid()) or (select public.has_role('super_administrator'::public.app_role)));

drop policy if exists profiles_admin_update on public.profiles;
create policy profiles_admin_update on public.profiles
  for update to authenticated
  using ((select public.has_role('super_administrator'::public.app_role)))
  with check ((select public.has_role('super_administrator'::public.app_role)));

drop policy if exists roles_staff_read on public.user_roles;
create policy roles_staff_read on public.user_roles
  for select to authenticated
  using (user_id = (select auth.uid()) or (select public.has_role('super_administrator'::public.app_role)));

drop policy if exists roles_super_admin_write on public.user_roles;
drop policy if exists roles_super_admin_insert on public.user_roles;
drop policy if exists roles_super_admin_update on public.user_roles;
drop policy if exists roles_super_admin_delete on public.user_roles;
create policy roles_super_admin_insert on public.user_roles
  for insert to authenticated
  with check ((select public.has_role('super_administrator'::public.app_role)));
create policy roles_super_admin_update on public.user_roles
  for update to authenticated
  using ((select public.has_role('super_administrator'::public.app_role)))
  with check ((select public.has_role('super_administrator'::public.app_role)));
create policy roles_super_admin_delete on public.user_roles
  for delete to authenticated
  using ((select public.has_role('super_administrator'::public.app_role)));

drop policy if exists approvers_staff_read on public.approvers;
create policy approvers_staff_read on public.approvers
  for select to authenticated using ((select public.is_staff()));

drop policy if exists approvers_admin_write on public.approvers;
drop policy if exists approvers_super_admin_insert on public.approvers;
drop policy if exists approvers_super_admin_update on public.approvers;
drop policy if exists approvers_super_admin_delete on public.approvers;
create policy approvers_super_admin_insert on public.approvers
  for insert to authenticated
  with check ((select public.has_role('super_administrator'::public.app_role)));
create policy approvers_super_admin_update on public.approvers
  for update to authenticated
  using ((select public.has_role('super_administrator'::public.app_role)))
  with check ((select public.has_role('super_administrator'::public.app_role)));
create policy approvers_super_admin_delete on public.approvers
  for delete to authenticated
  using ((select public.has_role('super_administrator'::public.app_role)));

drop policy if exists approving_heads_staff_read on public.department_approving_heads;
create policy approving_heads_staff_read on public.department_approving_heads
  for select to authenticated using ((select public.is_staff()));

drop policy if exists approving_heads_admin_write on public.department_approving_heads;
drop policy if exists approving_heads_super_admin_insert on public.department_approving_heads;
drop policy if exists approving_heads_super_admin_update on public.department_approving_heads;
drop policy if exists approving_heads_super_admin_delete on public.department_approving_heads;
create policy approving_heads_super_admin_insert on public.department_approving_heads
  for insert to authenticated
  with check ((select public.has_role('super_administrator'::public.app_role)));
create policy approving_heads_super_admin_update on public.department_approving_heads
  for update to authenticated
  using ((select public.has_role('super_administrator'::public.app_role)))
  with check ((select public.has_role('super_administrator'::public.app_role)));
create policy approving_heads_super_admin_delete on public.department_approving_heads
  for delete to authenticated
  using ((select public.has_role('super_administrator'::public.app_role)));

-- Combine department and finance visibility into one SELECT policy so the
-- planner evaluates one permissive policy rather than multiple overlapping ones.
drop policy if exists requests_department_read on public.rfp_requests;
drop policy if exists requests_finance_read on public.rfp_requests;
drop policy if exists requests_admin_read on public.rfp_requests;
create policy requests_staff_read on public.rfp_requests
  for select to authenticated
  using (
    (select public.has_role('finance_reviewer'::public.app_role))
    or (select public.has_role('super_administrator'::public.app_role))
    or (
      (select public.has_role('department_approver'::public.app_role))
      and exists (
        select 1
        from public.profiles p
        where p.id = (select auth.uid())
          and p.active
          and lower(trim(leading '- ' from p.department)) = rfp_requests.normalized_department
      )
    )
  );

drop policy if exists forms_admin_read on public.form_responses;
create policy forms_admin_read on public.form_responses
  for select to authenticated
  using ((select public.has_role('super_administrator'::public.app_role)));

drop policy if exists process_ref_admin_read on public.process_flow_reference_data;
create policy process_ref_admin_read on public.process_flow_reference_data
  for select to authenticated
  using ((select public.has_role('super_administrator'::public.app_role)));

drop policy if exists settings_staff_read on public.system_settings;
create policy settings_staff_read on public.system_settings
  for select to authenticated using ((select public.is_staff()));

drop policy if exists settings_admin_write on public.system_settings;
drop policy if exists settings_super_admin_insert on public.system_settings;
drop policy if exists settings_super_admin_update on public.system_settings;
drop policy if exists settings_super_admin_delete on public.system_settings;
create policy settings_super_admin_insert on public.system_settings
  for insert to authenticated
  with check ((select public.has_role('super_administrator'::public.app_role)));
create policy settings_super_admin_update on public.system_settings
  for update to authenticated
  using ((select public.has_role('super_administrator'::public.app_role)))
  with check ((select public.has_role('super_administrator'::public.app_role)));
create policy settings_super_admin_delete on public.system_settings
  for delete to authenticated
  using ((select public.has_role('super_administrator'::public.app_role)));

drop policy if exists audit_admin_read on public.audit_logs;
create policy audit_admin_read on public.audit_logs
  for select to authenticated
  using ((select public.has_role('super_administrator'::public.app_role)));

drop policy if exists migration_admin_read on public.migration_batches;
create policy migration_admin_read on public.migration_batches
  for select to authenticated
  using ((select public.has_role('super_administrator'::public.app_role)));

drop policy if exists row_maps_admin_read on public.migration_row_maps;
create policy row_maps_admin_read on public.migration_row_maps
  for select to authenticated
  using ((select public.has_role('super_administrator'::public.app_role)));

drop policy if exists snapshots_admin_read on public.migration_source_snapshots;
create policy snapshots_admin_read on public.migration_source_snapshots
  for select to authenticated
  using ((select public.has_role('super_administrator'::public.app_role)));

-- Ensure the remaining staff-only policies are explicitly authenticated and
-- avoid per-row auth function evaluation.
drop policy if exists logs_staff_read on public.approval_logs;
create policy logs_staff_read on public.approval_logs
  for select to authenticated
  using (
    (select public.has_role('super_administrator'::public.app_role))
    or (select public.has_role('finance_reviewer'::public.app_role))
    or exists (
      select 1
      from public.rfp_requests r
      join public.profiles p on p.id = (select auth.uid()) and p.active
      where r.id = approval_logs.request_id
        and (select public.has_role('department_approver'::public.app_role))
        and lower(trim(leading '- ' from p.department)) = r.normalized_department
    )
  );

drop policy if exists attachments_staff_read on public.request_attachments;
create policy attachments_staff_read on public.request_attachments
  for select to authenticated
  using (
    (select public.has_role('super_administrator'::public.app_role))
    or (select public.has_role('finance_reviewer'::public.app_role))
    or exists (
      select 1
      from public.rfp_requests r
      join public.profiles p on p.id = (select auth.uid()) and p.active
      where r.id = request_attachments.request_id
        and (select public.has_role('department_approver'::public.app_role))
        and lower(trim(leading '- ' from p.department)) = r.normalized_department
    )
  );

drop policy if exists process_flow_staff_read on public.process_flow_steps;
create policy process_flow_staff_read on public.process_flow_steps
  for select to authenticated using ((select public.is_staff()));

commit;
