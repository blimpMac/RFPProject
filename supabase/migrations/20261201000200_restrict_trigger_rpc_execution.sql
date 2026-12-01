begin;

-- These functions are invoked by database triggers, not through PostgREST RPC.
revoke all on function public.audit_row_changes() from public, anon, authenticated;
revoke all on function public.copy_request_company_to_form_response() from public, anon, authenticated;
revoke all on function public.handle_new_user() from public, anon, authenticated;

-- Sequence reconciliation is an administrative/import operation only.
revoke all on function public.sync_rfp_number_sequence() from public, anon, authenticated;
grant execute on function public.sync_rfp_number_sequence() to service_role;

-- Pin the search path for trigger helpers to prevent object-shadowing.
alter function public.prevent_mutation() set search_path = public;
alter function public.touch_updated_at() set search_path = public;

commit;