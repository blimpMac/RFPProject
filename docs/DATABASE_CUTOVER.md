# Greenlight RFP isolated database connection

## Target

- Supabase project ref: \`nnvrmlokrhfjnvnvhysw\`
- Supabase API URL: \`https://nnvrmlokrhfjnvnvhysw.supabase.co\`
- Region: \`ap-northeast-2\`
- Supabase CLI project ref: configured in \`supabase/config.toml\`

## Schema

- The last inspected connected database history contained 52 applied migration records.
- The repository now contains a 53rd migration, \`20261211000100_restrict_public_data_api_grants.sql\`; this migration is pending and has not been applied to the connected database.
- The private \`rfp-attachments\` Storage bucket is present.
- The \`finance_head\` app-role enum value has been restored for compatibility.
- RLS is enabled on the exposed RFP application tables.

## Data transfer

The RFP-owned database was previously transferred and checked against its source. Staff Auth user IDs, password hashes and email identities were preserved.

| Record type                           | Transferred |
| ------------------------------------- | ----------: |
| Active Auth users                     |           8 |
| Auth email identities                 |           8 |
| Staff profiles                        |           8 |
| Staff role assignments                |           7 |
| Department approvers                  |           5 |
| Department approving-head assignments |           4 |
| RFP requests                          |          52 |
| Form responses                        |          63 |
| Request attachment records            |          34 |
| Approval history records              |         118 |
| Audit-trail records                   |         722 |
| Approval tokens                       |          44 |
| Email notification records            |         182 |
| Process-flow steps                    |          10 |
| Process-flow reference rows           |         256 |
| Finance email preferences             |           3 |
| Private Storage objects               |          35 |

Transient staff-presence and rate-limit state were intentionally not carried over. The old database was kept unchanged. Financial Monitoring tables (\`income_*\`) and TakeNote tables were not copied.

## Runtime configuration

The Vercel application uses the RFP Supabase project. The server-side Supabase client routes database operations through the \`rfp-database-proxy\` Edge Function when \`SUPABASE_PROXY_TOKEN\` is configured. Browser code uses Supabase Auth and signed Storage uploads; it does not query RFP application tables directly.

The currently deployed Edge Function is still the earlier version with its proxy token embedded in deployed source. The replacement in \`supabase/functions/rfp-database-proxy/\` is prepared to use managed secrets, but it has not been deployed. Follow the overlap-token procedure in [ENVIRONMENT.md](ENVIRONMENT.md) before replacing it.

The pending migration \`20261211000100_restrict_public_data_api_grants.sql\` removes direct \`anon\` and \`authenticated\` privileges on public tables, sequences, and functions while preserving \`service_role\` access. It also revokes future default grants for objects created by the \`postgres\` migration owner. It has not been applied to the connected database. Default privileges for other object-creating roles must be reviewed separately.

Do not place \`SUPABASE_PROXY_TOKEN\` or any service/secret key in a \`VITE_*\` variable.

## Sign-in and recovery

Staff password hashes and identity records were transferred, so staff can use their existing account credentials after the cutover. Existing browser sessions are project-specific and must be re-established by signing in again.

The Supabase CLI auth settings in \`supabase/config.toml\` specify the production site URL and redirect paths. Verify the hosted Auth URL configuration and branded recovery email behavior during post-cutover testing.

## Post-cutover verification

Run these checks against a local or non-production environment first:

1. Public request form loads its request types and department options.
2. Staff sign-in works and \`/api/me\` returns the expected role.
3. New RFP submission and private attachment upload/download work.
4. Tracking, department approval, Finance review and dashboard data work.
5. Password recovery and profile email-change OTP send through the configured SMTP workflow.
6. Vercel runtime logs contain no proxy, Auth, PostgREST or Storage failures.

Keep the existing production database records untouched until the new deployment passes these checks and the rollback window is closed.
