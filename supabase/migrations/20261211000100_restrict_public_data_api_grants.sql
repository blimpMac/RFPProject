begin;

-- Browser code uses Supabase Auth and signed Storage uploads only. All RFP
-- database reads and writes go through the authenticated Vercel server proxy.
-- RLS does not protect TRUNCATE, so remove direct Data API object privileges.
revoke all on all tables in schema public from public, anon, authenticated;
revoke all on all sequences in schema public from public, anon, authenticated;
revoke all on all functions in schema public from public, anon, authenticated;

-- Preserve the server-side proxy's service-role access.
grant usage on schema public to service_role;
grant all on all tables in schema public to service_role;
grant all on all sequences in schema public to service_role;
grant execute on all functions in schema public to service_role;

-- Future migration objects created by the postgres migration owner must not
-- silently regain broad Data API access.
alter default privileges for role postgres in schema public
  revoke all on tables from public, anon, authenticated;
alter default privileges for role postgres in schema public
  revoke all on sequences from public, anon, authenticated;
alter default privileges for role postgres in schema public
  revoke execute on functions from public, anon, authenticated;

commit;
