# Greenlight RFP isolated database connection

## Target

- Supabase project ref: `nnvrmlokrhfjnvnvhysw`
- Supabase API URL: `https://nnvrmlokrhfjnvnvhysw.supabase.co`
- Region: `ap-northeast-2`
- Supabase CLI project ref: configured in `supabase/config.toml`

## Schema

- 39 migration records are applied to the isolated database.
- 39 distinct migration versions match the repository migration set.
- The private `rfp-attachments` Storage bucket is present.
- The missing `finance_head` app-role enum value has been restored for compatibility.
- RLS remains enabled on the exposed RFP application tables.

## Data transfer

The RFP-owned production data was transferred from the original project and checked against the source. Staff Auth user IDs, password hashes and email identities were preserved.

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

The staff profile, RFP request, form response, approval history, Auth identity, and role data were compared row-by-row or by stable content hashes. The Storage object paths, sizes, MIME types and ETags match the source; total object size is 41,424,101 bytes.

Transient staff-presence and rate-limit state are intentionally not carried over. The old database remains untouched. Financial Monitoring tables (`income_*`) and TakeNote tables were not copied.

## Runtime configuration

The app's Vercel production and preview variables now reference the isolated Supabase project:

- `SUPABASE_URL`
- `SUPABASE_PUBLISHABLE_KEY`
- `SUPABASE_ANON_KEY` (legacy fallback)
- `VITE_SUPABASE_URL`
- `VITE_SUPABASE_PUBLISHABLE_KEY`
- `NEXT_PUBLIC_SUPABASE_URL`
- `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`

Server-side Supabase calls use the `rfp-database-proxy` Edge Function. The server-side Supabase service credential remains inside the isolated project's managed Edge Function environment. Vercel holds only the sensitive `SUPABASE_PROXY_TOKEN`; it is not exposed to the browser.

Do not place `SUPABASE_PROXY_TOKEN` or any service/secret key in a `VITE_*` variable.

## Sign-in and recovery

Staff password hashes and identity records were transferred, so staff can use their existing account credentials after the cutover. Existing browser sessions are project-specific and must be re-established by signing in again.

The Supabase CLI auth settings in `supabase/config.toml` specify the production site URL and redirect paths. Verify the hosted Auth URL configuration and branded recovery email behavior during post-cutover testing.

## Post-cutover verification

Run these checks against the production domain:

1. Public request form loads its request types and department options.
2. Each transferred staff user can sign in and receives the expected role from `/api/me`.
3. New RFP submission and private attachment upload/download work.
4. Tracking, department approval, Finance review and dashboard data work.
5. Password recovery and profile email-change OTP send through the configured SMTP workflow.
6. Vercel runtime logs contain no proxy, Auth, PostgREST or Storage failures.

Keep the original Supabase project healthy and unchanged until the new production deployment passes these checks and the rollback window is closed.
