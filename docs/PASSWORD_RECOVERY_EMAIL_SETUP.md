# RFP Monitoring System — branded password recovery

## Active application recovery workflow

The website sends password recovery requests through Supabase Auth's configured
SMTP provider. This is the delivery path that was working before the direct RFP
SMTP transport was introduced.

1. Staff opens `/admin/forgot-password`.
2. The form submits to `POST /api/auth/recover` on the RFP website.
3. The server rate-limits the request and confirms the matching account has an
   active staff profile.
4. The server calls Supabase Auth's `resetPasswordForEmail` with the canonical
   `/admin/reset-password` redirect. Supabase generates and sends the signed,
   single-use link through its configured Auth SMTP provider.
5. Set the hosted Supabase Auth SMTP sender and credentials to the approved
   `gpifinance.notifications` mailbox. The local RFP SMTP variables are not used
   to deliver recovery links.
6. The user opens the link and sets a new password through the regular Supabase
   Auth SDK.

Supabase Auth must have a custom SMTP provider configured for the approved
sender. The default Supabase mailer is best-effort, rate-limited, and may be
restricted to addresses belonging to the project organization. Workflow and
other RFP email continue to use the RFP server's SMTP configuration.

## Security controls

- Only active staff profiles may receive reset messages.
- Rate limits use the existing atomic PostgreSQL submission limiter with
  separate HMAC namespaces: **10 attempts per IP per hour** and **6 attempts
  per normalized email per hour**.
- Recovery links are generated and sent by Supabase Auth; the server does not
  expose or log the token.
- The Auth email must match the profile's linked Auth user. Unknown or inactive
  addresses do not receive a link.
- The reset-password screen uses `supabase.auth.updateUser({ password })` and
  signs the user out after success.
- The API's generic success response confirms request processing, not inbox
  placement. Check the SMTP provider's delivery, bounce, and suppression logs.

## Configuration and testing

1. Confirm the latest `main` commit is deployed to the `greenlight-rfp` Vercel
   project.
2. In hosted Supabase Auth SMTP settings, configure the approved
   `gpifinance.notifications` sender and its valid SMTP credentials.
3. Confirm `SITE_URL` and `VITE_SITE_URL` point to
   `https://greenlight-rfp.vercel.app`, and allowlist
   `https://greenlight-rfp.vercel.app/admin/reset-password` in Supabase Auth URL
   Configuration. Production server links use the canonical Vercel origin.
4. Set `PASSWORD_RECOVERY_TEST_EMAIL` to a designated internal staff account
   and run `npm run test:auth-email`. The script calls the same website endpoint
   used by the form.
5. Verify the sender, subject, and reset link in the recipient's Inbox, Spam,
   and All Mail folders. SMTP acceptance alone does not confirm inbox delivery.
6. Open the link, set a password, and verify the new login works.
7. Confirm an unknown or inactive account receives no email. Repeated requests
   should respect the per-account and per-IP rate limits.

Automated tests do not generate real recovery links or send email. An actual
end-to-end check requires access to the approved recipient's inbox.

## Troubleshooting

If the recovery form reports an error, inspect the website function logs for
Supabase Auth errors and confirm the hosted Auth SMTP credentials. If the
endpoint reports success but no email arrives, inspect the SMTP provider's
delivery, bounce, and suppression logs. Confirm the recovery redirect remains
allowlisted in Supabase Auth URL Configuration.
