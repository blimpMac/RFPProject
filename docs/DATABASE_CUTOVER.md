# Greenlight RFP isolated database connection

## Isolated target

- Project ref: `nnvrmlokrhfjnvnvhysw`
- API URL: `https://nnvrmlokrhfjnvnvhysw.supabase.co`
- Region: `ap-northeast-2`
- Repository CLI target: `supabase/config.toml`

## Migration and transfer status

The isolated database has the 38 repository and follow-up migrations recorded with 38 unique versions. The source project was left intact for rollback.

The following RFP-owned data was transferred and checked:

| Data | Source/target count |
|---|---:|
| Active Auth users | 8 / 8 |
| Auth identities | 8 / 8 |
| Staff profiles | 8 / 8 |
| Role assignments | 7 / 7 |
| RFP requests | 52 / 52 |
| Form responses | 63 / 63 |
| Attachment metadata | 34 / 34 |
| Approval logs | 118 / 118 |
| Approval tokens | 44 / 44 |
| Email notification history | 182 / 182 |
| Department approvers | 5 / 5 |
| Department approving heads | 4 / 4 |
| Process-flow steps | 10 / 10 |
| Process-flow reference rows | 256 / 256 |
| Private attachment objects | 35 / 35 |

All 35 Storage object paths and their byte sizes match the source exactly (41,424,101 bytes). The bucket remains private. Financial Monitoring (`income_*`) and TakeNote tables were not copied.

Staff user UUIDs, Auth password hashes, email identities, profiles and role assignments were retained. Staff browser sessions are project-specific; staff should sign in again after the cutover.

## Runtime connection

The frontend uses the isolated project directly:
- `VITE_SUPABASE_URL`
- `VITE_SUPABASE_PUBLISHABLE_KEY`

The Vercel server uses the same target URL and public key together with a sensitive `SUPABASE_PROXY_TOKEN`. Server-side Supabase calls are routed through the isolated project's `rfp-database-proxy` Edge Function. That function obtains the target project's server secret from Supabase's managed Edge Function environment; the server secret is not placed in Vercel, GitHub, or the browser bundle.

The proxy is limited to PostgREST, Auth, and Storage endpoints. It uses the server credential for administrative/data operations and preserves the caller's staff JWT only for the Auth user-verification endpoint.

Do not place the proxy token in any `VITE_*` variable.

## Production handover checks

After a Vercel deployment built with the isolated-project variables is READY, verify:
1. `/api/public-config` returns the configured request types and department approvers.
2. Staff can sign in with the transferred account and current password.
3. `/api/me` returns the user's transferred role and profile.
4. New RFP submissions, private attachment uploads/downloads and tracking links work.
5. Department approval, Finance review, email notifications, password recovery and email-change OTP work.
6. Vercel runtime logs show no Supabase project mismatch or proxy errors.

Keep the old Supabase project intact until these checks are passed. It remains the rollback source; do not delete or pause it as part of this migration.
