# Greenlight RFP database cutover

## Current isolated target

- Supabase project ref: `nnvrmlokrhfjnvnvhysw`
- Project URL: `https://nnvrmlokrhfjnvnvhysw.supabase.co`
- Region: `ap-northeast-2`
- Supabase CLI project reference is set in `supabase/config.toml`.
- The repository contains 37 SQL migrations, including the private RFP attachment bucket migration.

## Runtime configuration

The application reads runtime configuration from environment variables; it does not hardcode a Supabase project URL in its client initialization.

Frontend build-time variables:
- `VITE_SUPABASE_URL`
- `VITE_SUPABASE_PUBLISHABLE_KEY` (or legacy `VITE_SUPABASE_ANON_KEY`)

Server-only variables:
- `SUPABASE_URL`
- `SUPABASE_SECRET_KEY` (preferred) or legacy `SUPABASE_SERVICE_ROLE_KEY`

Keep the frontend URL and server URL on the same Supabase project. Never expose the server secret key through a `VITE_` variable.

Other required application settings such as `SITE_URL`, `APPROVAL_TOKEN_ENCRYPTION_KEY`, and SMTP credentials remain configured independently.

## Cutover gate

Do not point production traffic at the isolated project until all of the following are completed:

1. Export/import the RFP-owned production data only. Exclude Financial Monitoring and TakeNote tables.
2. Migrate Auth users using a supported Auth migration procedure and verify each account can sign in. The isolated project currently has no Auth users or profiles; the schema-only migration does not transfer credentials or identities.
3. Reconcile profile, user-role, department approver, and super-administrator assignments against the intended active accounts. Account-specific historical role migrations only affect users that exist at migration time.
4. Copy attachment objects from the old `rfp-attachments` bucket and verify object paths and access. The new bucket is private.
5. Set both frontend variables and both server variables above to the new project for the intended Vercel environment. Obtain the new project's server secret key from Supabase Project Settings → API Keys; do not reuse the old project's key.
6. Confirm the Supabase Auth Site URL and redirect allowlist include the production RFP domain and reset-password route.
7. Run submission, attachment upload/download, department approval, Finance processing, email recovery, email change OTP, and dashboard UAT against the target.
8. Keep the old production project intact until the new deployment is verified and rollback is no longer required.

## Current deployment behavior

The production Vercel environment is intentionally not switched by the schema rebuild. It still uses the existing production Supabase connection until the data/Auth/storage transfer and server secret configuration are complete. This avoids a login or API outage caused by switching to a schema-only database.
