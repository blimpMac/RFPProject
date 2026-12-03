begin;

-- Trigger functions are invoked by PostgreSQL triggers, never through PostgREST RPC.
revoke all on function public.prevent_mutation() from public, anon, authenticated;
revoke all on function public.touch_updated_at() from public, anon, authenticated;

commit;
