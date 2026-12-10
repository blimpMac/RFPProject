begin;
select plan(66);
select has_table('public','rfp_requests','rfp_requests exists');
select has_table('public','form_responses','form_responses exists');
select has_table('public','migration_source_snapshots','immutable snapshots exist');
select has_function('public','next_rfp_number',array[]::text[],'atomic number function exists');
select has_function('public','consume_department_review',array['text','text','text'],'atomic department decision exists');
select has_function('public','finance_workflow_action',array['uuid','text','text','text','uuid','date','text'],'finance workflow exists');
select has_function('public','record_submission_attempt',array['text','integer','integer'],'atomic public rate limit exists');
select ok(not has_function_privilege('anon','public.prevent_mutation()','EXECUTE'),'trigger-only immutability function is not callable by anon');
select ok(not has_function_privilege('authenticated','public.prevent_mutation()','EXECUTE'),'trigger-only immutability function is not callable by authenticated users');
select ok(not has_function_privilege('anon','public.touch_updated_at()','EXECUTE'),'trigger-only timestamp function is not callable by anon');
select ok(not has_function_privilege('authenticated','public.touch_updated_at()','EXECUTE'),'trigger-only timestamp function is not callable by authenticated users');
select col_type_is('public','rfp_requests','amount','numeric(14,2)','money is exact numeric');
select col_is_pk('public','rfp_requests','id','request UUID is primary key');
select col_is_unique('public','rfp_requests','rfp_number','human RFP number is unique');
select policies_are('public','rfp_requests',array['requests_staff_read'],'request visibility is consolidated into one authenticated policy');
select policies_are('public','user_roles',array['roles_staff_read','roles_super_admin_delete','roles_super_admin_insert','roles_super_admin_update'],'role writes are limited to explicit super-admin actions');
select is((select count(*)::int from pg_policies where schemaname='public' and tablename='rfp_requests' and cmd='SELECT'),1,'RFP requests have one consolidated SELECT policy');
select ok(not exists (
  select 1 from pg_policies
  where schemaname='public'
  group by tablename, roles, cmd, permissive
  having count(*) > 1
),'public policies do not contain duplicate permissive rules');
select ok(not exists (
  select 1 from pg_policies
  where schemaname='public'
    and (
      (position('auth.uid()' in lower(coalesce(qual,'') || coalesce(with_check,''))) > 0
       and position('select auth.uid()' in lower(coalesce(qual,'') || coalesce(with_check,''))) = 0)
      or
      (position('auth.jwt()' in lower(coalesce(qual,'') || coalesce(with_check,''))) > 0
       and position('select auth.jwt()' in lower(coalesce(qual,'') || coalesce(with_check,''))) = 0)
    )
),'RLS auth helpers are evaluated once per statement');
select ok(not has_function_privilege('anon','private.has_role(public.app_role)','EXECUTE'),'anonymous users cannot execute the private role helper');
select ok(not has_function_privilege('anon','private.is_staff()','EXECUTE'),'anonymous users cannot execute the private staff helper');
select ok(has_function_privilege('authenticated','private.has_role(public.app_role)','EXECUTE'),'authenticated RLS checks can execute the private role helper');
select ok(has_function_privilege('authenticated','private.is_staff()','EXECUTE'),'authenticated RLS checks can execute the private staff helper');
select ok(not exists (select 1 from pg_policies where schemaname='public' and coalesce(qual,'')||coalesce(with_check,'') ~* 'administrator' and coalesce(qual,'')||coalesce(with_check,'') !~* 'super_administrator'),'public policies do not authorize the legacy administrator role');
select ok(to_regprocedure('public.has_role(public.app_role)') is null and to_regprocedure('public.is_staff()') is null,'SECURITY DEFINER helpers are not exposed in public schema');
select ok(has_schema_privilege('authenticated','private','USAGE'),'authenticated RLS policies can access the private helper schema');
select results_eq($$select public.next_rfp_number() ~ '^RFP-[0-9]{4}-[0-9]{4,}$'$$,array[true],'RFP format is preserved');
select results_eq($$select public.next_rfp_number('Cash Advance (CA)') ~ '^CA-[0-9]{4}-[0-9]{4,}$'$$,array[true],'CA format is supported');
select results_eq($$select public.next_rfp_number('CA Liquidation') ~ '^CA-[0-9]{4}-[0-9]{4,}$'$$,array[true],'CA liquidation uses the CA sequence');
select results_eq($$select public.next_rfp_number('Revolving Fund (RF)') ~ '^RF-[0-9]{4}-[0-9]{4,}$'$$,array[true],'RF format is supported');
select results_eq($$select public.next_rfp_number('RF Liquidation') ~ '^RF-[0-9]{4}-[0-9]{4,}$'$$,array[true],'RF liquidation uses the RF sequence');
select is((select delete_rule from information_schema.referential_constraints where constraint_schema='public' and constraint_name='approval_logs_actor_user_id_fkey'),'SET NULL','approval log actors do not block user deletion');
select is((select delete_rule from information_schema.referential_constraints where constraint_schema='public' and constraint_name='department_approving_heads_created_by_fkey'),'SET NULL','department roster creator history does not block user deletion');
select is((select delete_rule from information_schema.referential_constraints where constraint_schema='public' and constraint_name='migration_batches_created_by_fkey'),'SET NULL','migration creator history does not block user deletion');
select is((select delete_rule from information_schema.referential_constraints where constraint_schema='public' and constraint_name='rfp_requests_department_approved_by_fkey'),'SET NULL','department approval history does not block user deletion');
select is((select delete_rule from information_schema.referential_constraints where constraint_schema='public' and constraint_name='rfp_requests_finance_reviewed_by_fkey'),'SET NULL','finance review history does not block user deletion');
select is((select delete_rule from information_schema.referential_constraints where constraint_schema='public' and constraint_name='system_settings_updated_by_fkey'),'SET NULL','settings history does not block user deletion');
select is((select delete_rule from information_schema.referential_constraints where constraint_schema='public' and constraint_name='user_roles_granted_by_fkey'),'SET NULL','role grant history does not block user deletion');
select * from finish();
rollback;
$$,array[true],'RFP format is preserved');
select results_eq($$select public.next_rfp_number('Cash Advance (CA)') ~ '^CA-[0-9]{4}-[0-9]{4,}$'$$,array[true],'CA format is supported');
select results_eq($$select public.next_rfp_number('CA Liquidation') ~ '^CA-[0-9]{4}-[0-9]{4,}$'$$,array[true],'CA liquidation uses the CA sequence');
select results_eq($$select public.next_rfp_number('Revolving Fund (RF)') ~ '^RF-[0-9]{4}-[0-9]{4,}$'$$,array[true],'RF format is supported');
select results_eq($$select public.next_rfp_number('RF Liquidation') ~ '^RF-[0-9]{4}-[0-9]{4,}$'$$,array[true],'RF liquidation uses the RF sequence');
select is((select delete_rule from information_schema.referential_constraints where constraint_schema='public' and constraint_name='approval_logs_actor_user_id_fkey'),'SET NULL','approval log actors do not block user deletion');
select is((select delete_rule from information_schema.referential_constraints where constraint_schema='public' and constraint_name='department_approving_heads_created_by_fkey'),'SET NULL','department roster creator history does not block user deletion');
select is((select delete_rule from information_schema.referential_constraints where constraint_schema='public' and constraint_name='migration_batches_created_by_fkey'),'SET NULL','migration creator history does not block user deletion');
select is((select delete_rule from information_schema.referential_constraints where constraint_schema='public' and constraint_name='rfp_requests_department_approved_by_fkey'),'SET NULL','department approval history does not block user deletion');
select is((select delete_rule from information_schema.referential_constraints where constraint_schema='public' and constraint_name='rfp_requests_finance_reviewed_by_fkey'),'SET NULL','finance review history does not block user deletion');
select is((select delete_rule from information_schema.referential_constraints where constraint_schema='public' and constraint_name='system_settings_updated_by_fkey'),'SET NULL','settings history does not block user deletion');
select is((select delete_rule from information_schema.referential_constraints where constraint_schema='public' and constraint_name='user_roles_granted_by_fkey'),'SET NULL','role grant history does not block user deletion');
select * from finish();
rollback;
$$,array[true],'CA format is supported');
select results_eq($$select public.next_rfp_number('CA Liquidation') ~ '^CA-[0-9]{4}-[0-9]{4,}$'$$,array[true],'CA liquidation uses the CA sequence');
select results_eq($$select public.next_rfp_number('Revolving Fund (RF)') ~ '^RF-[0-9]{4}-[0-9]{4,}$'$$,array[true],'RF format is supported');
select results_eq($$select public.next_rfp_number('RF Liquidation') ~ '^RF-[0-9]{4}-[0-9]{4,}$'$$,array[true],'RF liquidation uses the RF sequence');
select is((select delete_rule from information_schema.referential_constraints where constraint_schema='public' and constraint_name='approval_logs_actor_user_id_fkey'),'SET NULL','approval log actors do not block user deletion');
select is((select delete_rule from information_schema.referential_constraints where constraint_schema='public' and constraint_name='department_approving_heads_created_by_fkey'),'SET NULL','department roster creator history does not block user deletion');
select is((select delete_rule from information_schema.referential_constraints where constraint_schema='public' and constraint_name='migration_batches_created_by_fkey'),'SET NULL','migration creator history does not block user deletion');
select is((select delete_rule from information_schema.referential_constraints where constraint_schema='public' and constraint_name='rfp_requests_department_approved_by_fkey'),'SET NULL','department approval history does not block user deletion');
select is((select delete_rule from information_schema.referential_constraints where constraint_schema='public' and constraint_name='rfp_requests_finance_reviewed_by_fkey'),'SET NULL','finance review history does not block user deletion');
select is((select delete_rule from information_schema.referential_constraints where constraint_schema='public' and constraint_name='system_settings_updated_by_fkey'),'SET NULL','settings history does not block user deletion');
select is((select delete_rule from information_schema.referential_constraints where constraint_schema='public' and constraint_name='user_roles_granted_by_fkey'),'SET NULL','role grant history does not block user deletion');
select * from finish();
rollback;
$$,array[true],'RFP format is preserved');
select results_eq($$select public.next_rfp_number('Cash Advance (CA)') ~ '^CA-[0-9]{4}-[0-9]{4,}$'$$,array[true],'CA format is supported');
select results_eq($$select public.next_rfp_number('CA Liquidation') ~ '^CA-[0-9]{4}-[0-9]{4,}$'$$,array[true],'CA liquidation uses the CA sequence');
select results_eq($$select public.next_rfp_number('Revolving Fund (RF)') ~ '^RF-[0-9]{4}-[0-9]{4,}$'$$,array[true],'RF format is supported');
select results_eq($$select public.next_rfp_number('RF Liquidation') ~ '^RF-[0-9]{4}-[0-9]{4,}$'$$,array[true],'RF liquidation uses the RF sequence');
select is((select delete_rule from information_schema.referential_constraints where constraint_schema='public' and constraint_name='approval_logs_actor_user_id_fkey'),'SET NULL','approval log actors do not block user deletion');
select is((select delete_rule from information_schema.referential_constraints where constraint_schema='public' and constraint_name='department_approving_heads_created_by_fkey'),'SET NULL','department roster creator history does not block user deletion');
select is((select delete_rule from information_schema.referential_constraints where constraint_schema='public' and constraint_name='migration_batches_created_by_fkey'),'SET NULL','migration creator history does not block user deletion');
select is((select delete_rule from information_schema.referential_constraints where constraint_schema='public' and constraint_name='rfp_requests_department_approved_by_fkey'),'SET NULL','department approval history does not block user deletion');
select is((select delete_rule from information_schema.referential_constraints where constraint_schema='public' and constraint_name='rfp_requests_finance_reviewed_by_fkey'),'SET NULL','finance review history does not block user deletion');
select is((select delete_rule from information_schema.referential_constraints where constraint_schema='public' and constraint_name='system_settings_updated_by_fkey'),'SET NULL','settings history does not block user deletion');
select is((select delete_rule from information_schema.referential_constraints where constraint_schema='public' and constraint_name='user_roles_granted_by_fkey'),'SET NULL','role grant history does not block user deletion');
select * from finish();
rollback;
$$,array[true],'RF format is supported');
select results_eq($$select public.next_rfp_number('RF Liquidation') ~ '^RF-[0-9]{4}-[0-9]{4,}$'$$,array[true],'RF liquidation uses the RF sequence');
select is((select delete_rule from information_schema.referential_constraints where constraint_schema='public' and constraint_name='approval_logs_actor_user_id_fkey'),'SET NULL','approval log actors do not block user deletion');
select is((select delete_rule from information_schema.referential_constraints where constraint_schema='public' and constraint_name='department_approving_heads_created_by_fkey'),'SET NULL','department roster creator history does not block user deletion');
select is((select delete_rule from information_schema.referential_constraints where constraint_schema='public' and constraint_name='migration_batches_created_by_fkey'),'SET NULL','migration creator history does not block user deletion');
select is((select delete_rule from information_schema.referential_constraints where constraint_schema='public' and constraint_name='rfp_requests_department_approved_by_fkey'),'SET NULL','department approval history does not block user deletion');
select is((select delete_rule from information_schema.referential_constraints where constraint_schema='public' and constraint_name='rfp_requests_finance_reviewed_by_fkey'),'SET NULL','finance review history does not block user deletion');
select is((select delete_rule from information_schema.referential_constraints where constraint_schema='public' and constraint_name='system_settings_updated_by_fkey'),'SET NULL','settings history does not block user deletion');
select is((select delete_rule from information_schema.referential_constraints where constraint_schema='public' and constraint_name='user_roles_granted_by_fkey'),'SET NULL','role grant history does not block user deletion');
select * from finish();
rollback;
$$,array[true],'RFP format is preserved');
select results_eq($$select public.next_rfp_number('Cash Advance (CA)') ~ '^CA-[0-9]{4}-[0-9]{4,}$'$$,array[true],'CA format is supported');
select results_eq($$select public.next_rfp_number('CA Liquidation') ~ '^CA-[0-9]{4}-[0-9]{4,}$'$$,array[true],'CA liquidation uses the CA sequence');
select results_eq($$select public.next_rfp_number('Revolving Fund (RF)') ~ '^RF-[0-9]{4}-[0-9]{4,}$'$$,array[true],'RF format is supported');
select results_eq($$select public.next_rfp_number('RF Liquidation') ~ '^RF-[0-9]{4}-[0-9]{4,}$'$$,array[true],'RF liquidation uses the RF sequence');
select is((select delete_rule from information_schema.referential_constraints where constraint_schema='public' and constraint_name='approval_logs_actor_user_id_fkey'),'SET NULL','approval log actors do not block user deletion');
select is((select delete_rule from information_schema.referential_constraints where constraint_schema='public' and constraint_name='department_approving_heads_created_by_fkey'),'SET NULL','department roster creator history does not block user deletion');
select is((select delete_rule from information_schema.referential_constraints where constraint_schema='public' and constraint_name='migration_batches_created_by_fkey'),'SET NULL','migration creator history does not block user deletion');
select is((select delete_rule from information_schema.referential_constraints where constraint_schema='public' and constraint_name='rfp_requests_department_approved_by_fkey'),'SET NULL','department approval history does not block user deletion');
select is((select delete_rule from information_schema.referential_constraints where constraint_schema='public' and constraint_name='rfp_requests_finance_reviewed_by_fkey'),'SET NULL','finance review history does not block user deletion');
select is((select delete_rule from information_schema.referential_constraints where constraint_schema='public' and constraint_name='system_settings_updated_by_fkey'),'SET NULL','settings history does not block user deletion');
select is((select delete_rule from information_schema.referential_constraints where constraint_schema='public' and constraint_name='user_roles_granted_by_fkey'),'SET NULL','role grant history does not block user deletion');
select * from finish();
rollback;
$$,array[true],'CA format is supported');
select results_eq($$select public.next_rfp_number('CA Liquidation') ~ '^CA-[0-9]{4}-[0-9]{4,}$'$$,array[true],'CA liquidation uses the CA sequence');
select results_eq($$select public.next_rfp_number('Revolving Fund (RF)') ~ '^RF-[0-9]{4}-[0-9]{4,}$'$$,array[true],'RF format is supported');
select results_eq($$select public.next_rfp_number('RF Liquidation') ~ '^RF-[0-9]{4}-[0-9]{4,}$'$$,array[true],'RF liquidation uses the RF sequence');
select is((select delete_rule from information_schema.referential_constraints where constraint_schema='public' and constraint_name='approval_logs_actor_user_id_fkey'),'SET NULL','approval log actors do not block user deletion');
select is((select delete_rule from information_schema.referential_constraints where constraint_schema='public' and constraint_name='department_approving_heads_created_by_fkey'),'SET NULL','department roster creator history does not block user deletion');
select is((select delete_rule from information_schema.referential_constraints where constraint_schema='public' and constraint_name='migration_batches_created_by_fkey'),'SET NULL','migration creator history does not block user deletion');
select is((select delete_rule from information_schema.referential_constraints where constraint_schema='public' and constraint_name='rfp_requests_department_approved_by_fkey'),'SET NULL','department approval history does not block user deletion');
select is((select delete_rule from information_schema.referential_constraints where constraint_schema='public' and constraint_name='rfp_requests_finance_reviewed_by_fkey'),'SET NULL','finance review history does not block user deletion');
select is((select delete_rule from information_schema.referential_constraints where constraint_schema='public' and constraint_name='system_settings_updated_by_fkey'),'SET NULL','settings history does not block user deletion');
select is((select delete_rule from information_schema.referential_constraints where constraint_schema='public' and constraint_name='user_roles_granted_by_fkey'),'SET NULL','role grant history does not block user deletion');
select * from finish();
rollback;
$$,array[true],'RFP format is preserved');
select results_eq($$select public.next_rfp_number('Cash Advance (CA)') ~ '^CA-[0-9]{4}-[0-9]{4,}$'$$,array[true],'CA format is supported');
select results_eq($$select public.next_rfp_number('CA Liquidation') ~ '^CA-[0-9]{4}-[0-9]{4,}$'$$,array[true],'CA liquidation uses the CA sequence');
select results_eq($$select public.next_rfp_number('Revolving Fund (RF)') ~ '^RF-[0-9]{4}-[0-9]{4,}$'$$,array[true],'RF format is supported');
select results_eq($$select public.next_rfp_number('RF Liquidation') ~ '^RF-[0-9]{4}-[0-9]{4,}$'$$,array[true],'RF liquidation uses the RF sequence');
select is((select delete_rule from information_schema.referential_constraints where constraint_schema='public' and constraint_name='approval_logs_actor_user_id_fkey'),'SET NULL','approval log actors do not block user deletion');
select is((select delete_rule from information_schema.referential_constraints where constraint_schema='public' and constraint_name='department_approving_heads_created_by_fkey'),'SET NULL','department roster creator history does not block user deletion');
select is((select delete_rule from information_schema.referential_constraints where constraint_schema='public' and constraint_name='migration_batches_created_by_fkey'),'SET NULL','migration creator history does not block user deletion');
select is((select delete_rule from information_schema.referential_constraints where constraint_schema='public' and constraint_name='rfp_requests_department_approved_by_fkey'),'SET NULL','department approval history does not block user deletion');
select is((select delete_rule from information_schema.referential_constraints where constraint_schema='public' and constraint_name='rfp_requests_finance_reviewed_by_fkey'),'SET NULL','finance review history does not block user deletion');
select is((select delete_rule from information_schema.referential_constraints where constraint_schema='public' and constraint_name='system_settings_updated_by_fkey'),'SET NULL','settings history does not block user deletion');
select is((select delete_rule from information_schema.referential_constraints where constraint_schema='public' and constraint_name='user_roles_granted_by_fkey'),'SET NULL','role grant history does not block user deletion');
select * from finish();
rollback;
