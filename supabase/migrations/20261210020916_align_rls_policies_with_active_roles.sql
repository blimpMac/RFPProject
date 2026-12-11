alter policy profiles_self_read on public.profiles to authenticated
  using (id = (select auth.uid()) or (select public.has_role('super_administrator'::public.app_role)));
alter policy profiles_admin_update on public.profiles to authenticated
  using ((select public.has_role('super_administrator'::public.app_role)))
  with check ((select public.has_role('super_administrator'::public.app_role)));

alter policy roles_staff_read on public.user_roles to authenticated
  using (user_id = (select auth.uid()) or (select public.has_role('super_administrator'::public.app_role)));

alter policy approvers_staff_read on public.approvers to authenticated
  using ((select public.is_staff()));
alter policy approvers_admin_insert on public.approvers to authenticated
  with check ((select public.has_role('super_administrator'::public.app_role)));
alter policy approvers_admin_update on public.approvers to authenticated
  using ((select public.has_role('super_administrator'::public.app_role)))
  with check ((select public.has_role('super_administrator'::public.app_role)));
alter policy approvers_admin_delete on public.approvers to authenticated
  using ((select public.has_role('super_administrator'::public.app_role)));

alter policy approving_heads_staff_read on public.department_approving_heads to authenticated
  using ((select public.is_staff()));
alter policy approving_heads_admin_insert on public.department_approving_heads to authenticated
  with check ((select public.has_role('super_administrator'::public.app_role)));
alter policy approving_heads_admin_update on public.department_approving_heads to authenticated
  using ((select public.has_role('super_administrator'::public.app_role)))
  with check ((select public.has_role('super_administrator'::public.app_role)));
alter policy approving_heads_admin_delete on public.department_approving_heads to authenticated
  using ((select public.has_role('super_administrator'::public.app_role)));

alter policy settings_staff_read on public.system_settings to authenticated
  using ((select public.is_staff()));
alter policy settings_admin_insert on public.system_settings to authenticated
  with check ((select public.has_role('super_administrator'::public.app_role)));
alter policy settings_admin_update on public.system_settings to authenticated
  using ((select public.has_role('super_administrator'::public.app_role)))
  with check ((select public.has_role('super_administrator'::public.app_role)));
alter policy settings_admin_delete on public.system_settings to authenticated
  using ((select public.has_role('super_administrator'::public.app_role)));

alter policy forms_admin_read on public.form_responses to authenticated
  using ((select public.has_role('super_administrator'::public.app_role)));
alter policy process_ref_admin_read on public.process_flow_reference_data to authenticated
  using ((select public.has_role('super_administrator'::public.app_role)));
alter policy audit_admin_read on public.audit_logs to authenticated
  using ((select public.has_role('super_administrator'::public.app_role)));
alter policy migration_admin_read on public.migration_batches to authenticated
  using ((select public.has_role('super_administrator'::public.app_role)));
alter policy row_maps_admin_read on public.migration_row_maps to authenticated
  using ((select public.has_role('super_administrator'::public.app_role)));
alter policy snapshots_admin_read on public.migration_source_snapshots to authenticated
  using ((select public.has_role('super_administrator'::public.app_role)));

alter policy logs_staff_read on public.approval_logs to authenticated
  using (
    (select public.has_role('super_administrator'::public.app_role))
    or (select public.has_role('finance_reviewer'::public.app_role))
    or exists (
      select 1 from public.rfp_requests r
      join public.profiles p on p.id = (select auth.uid()) and p.active
      where r.id = approval_logs.request_id
        and (select public.has_role('department_approver'::public.app_role))
        and lower(trim(leading '- ' from p.department)) = r.normalized_department
    )
  );

alter policy attachments_staff_read on public.request_attachments to authenticated
  using (
    (select public.has_role('super_administrator'::public.app_role))
    or (select public.has_role('finance_reviewer'::public.app_role))
    or exists (
      select 1 from public.rfp_requests r
      join public.profiles p on p.id = (select auth.uid()) and p.active
      where r.id = request_attachments.request_id
        and (select public.has_role('department_approver'::public.app_role))
        and lower(trim(leading '- ' from p.department)) = r.normalized_department
    )
  );

alter policy process_flow_staff_read on public.process_flow_steps to authenticated
  using ((select public.is_staff()));

alter policy requests_staff_read on public.rfp_requests to authenticated
  using (
    (select public.has_role('finance_reviewer'::public.app_role))
    or (select public.has_role('super_administrator'::public.app_role))
    or (
      (select public.has_role('department_approver'::public.app_role))
      and exists (
        select 1 from public.profiles p
        where p.id = (select auth.uid())
          and p.active
          and lower(trim(leading '- ' from p.department)) = rfp_requests.normalized_department
      )
    )
  );

alter policy storage_staff_read on storage.objects to authenticated
  using (bucket_id = 'rfp-attachments' and (select public.is_staff()));
