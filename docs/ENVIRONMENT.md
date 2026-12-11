# Environment setup

Store local values only in the ignored `.env` file. Deployment values belong in **Vercel Project Settings -> Environment Variables**. No committed environment sample is maintained; this guide is the canonical variable inventory.

## Browser-safe values

| Variable                          | Value                                                                                 |
| --------------------------------- | ------------------------------------------------------------------------------------- |
| `VITE_SUPABASE_URL`             | Supabase project URL                                                                  |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | Current `sb_publishable_...` browser key; intentionally public and protected by RLS |
| `VITE_SUPABASE_ANON_KEY`        | Optional legacy fallback only                                                         |
| `VITE_APP_NAME`                 | Display name                                                                          |
| `VITE_SITE_URL`                 | Exact site origin                                                                     |

## Server-only Vercel values

| Variable                                      | Value                                                                                    |
| --------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `SUPABASE_URL`                              | Same project URL, used by server Functions and scripts                                   |
| `SUPABASE_PUBLISHABLE_KEY`                  | Publishable key used to initialize the server Supabase client when proxy mode is enabled |
| `SUPABASE_ANON_KEY`                         | Optional legacy fallback for the publishable key                                         |
| `SUPABASE_PROXY_TOKEN`                      | Sensitive service-to-service token; must match the Supabase Edge Function secret         |
| `SUPABASE_SECRET_KEY`                       | Current `sb_secret_...` server key for direct server mode; never expose with `VITE_` |
| `SUPABASE_SERVICE_ROLE_KEY`                 | Optional legacy fallback for direct server mode                                          |
| `APPROVAL_TOKEN_ENCRYPTION_KEY`             | 32+ random characters used to encrypt queued one-time review credentials                 |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE` | SMTP connection                                                                          |
| `SMTP_USER`, `SMTP_PASSWORD`              | Authorized SMTP account and app password                                                 |
| `SMTP_FROM_EMAIL`                           | Branded sender                                                                           |
| `SITE_URL`                                  | Exact deployed origin used in secure links                                               |
| `CRON_SECRET`                               | Random secret Vercel uses to authorize scheduled maintenance requests                    |

Workflow notifications are written to the durable database queue first. When all required SMTP settings are present, a submission or approval action immediately drains the notifications for that request; the Vercel cron remains a fallback. A queued record is not proof of delivery.

## Supabase Edge Function secrets

Supabase automatically provides `SUPABASE_URL`, `SUPABASE_SECRET_KEYS`, and the legacy `SUPABASE_SERVICE_ROLE_KEY` to hosted Edge Functions. The new secret-key variable is a JSON object keyed by key name; the default key is read from `SUPABASE_SECRET_KEYS.default`.

Set these additional secrets in the Supabase Dashboard under **Edge Functions -> Secrets**:

- `RFP_DATABASE_PROXY_TOKEN`: active shared token accepted by `rfp-database-proxy`.
- `RFP_DATABASE_PROXY_TOKEN_PREVIOUS`: temporary overlap token used only while rotating the currently deployed token. Remove it after Vercel has moved to the new token and the proxy has been verified.

The replacement proxy sends a new `sb_secret_...` key on the `apikey` header only. It does not send a new secret key as a Bearer token because new Supabase API keys are not JWTs. The legacy service-role fallback continues to use the legacy Bearer header.

The Vercel `SUPABASE_PROXY_TOKEN` value must match the Supabase `RFP_DATABASE_PROXY_TOKEN`. Keep it server-only; never prefix it with `VITE_`.

### Safe proxy-token rotation

The currently deployed Edge Function predates managed proxy-token secrets. To avoid downtime during the first migration:

1. Set `RFP_DATABASE_PROXY_TOKEN_PREVIOUS` to the currently active token from the deployed function. Do not paste it into GitHub, chat, or documentation.
2. Set a new random value for `RFP_DATABASE_PROXY_TOKEN`.
3. Confirm both secrets exist, then deploy the versioned function in `supabase/functions/rfp-database-proxy/`.
4. Change Vercel `SUPABASE_PROXY_TOKEN` to the new value for both Production and Preview, then create a new Vercel deployment.
5. Verify the proxy-backed API and attachment workflows.
6. Remove `RFP_DATABASE_PROXY_TOKEN_PREVIOUS` and redeploy the function.

Do not deploy the replacement function before the managed secrets exist. Do not remove the previous token until the new Vercel deployment has been verified.

## Setup/migration-only secrets

- `SUPABASE_ACCESS_TOKEN`: personal access token used by the Supabase CLI.
- `SUPABASE_DB_PASSWORD`: database password used by the Supabase CLI.
- `ADMIN_BOOTSTRAP_EMAIL`: first Super Administrator to invite/grant. An existing role-less account also requires `ADMIN_BOOTSTRAP_ALLOW_EXISTING=1` after ownership verification.
- `GOOGLE_DRIVE_ACCESS_TOKEN`: short-lived OAuth token with Drive read access, or `GOOGLE_SERVICE_ACCOUNT_JSON`: service-account JSON serialized as one environment value.
- `GOOGLE_SHEET_ID`: optional traceability metadata for the migration batch.

Do not configure setup-only secrets in the browser. Remove temporary Google access tokens after migration.

## Operational settings

- `MAX_UPLOAD_FILES` (maximum 10)
- `MAX_UPLOAD_SIZE_MB`
- `REVIEW_TOKEN_HOURS`
- `EMAIL_MAX_ATTEMPTS`
- `RATE_LIMIT_WINDOW_MINUTES`
- `RATE_LIMIT_MAX_SUBMISSIONS`

The database also stores editable departments, RFP types, and workflow targets in `system_settings`. The Super Administrator manages them on the Settings page.

## Authentication password policy

The checked-in Supabase Auth configuration requires passwords to be at least 12 characters and include lowercase and uppercase letters, digits, and symbols. The password recovery form applies the same policy before submitting changes. The connected Supabase organization is currently on the Free plan, which does not include Supabase's HaveIBeenPwned leaked-password protection. That control requires a plan upgrade; it cannot be enabled by a SQL migration or by a browser-side workaround.
