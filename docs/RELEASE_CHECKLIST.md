# Greenlight RFP release checklist

**Release status: NOT APPROVED FOR PRODUCTION**

Repository: `blimpMac/RFPProject`  
Security work: PR #19  
Production site: https://greenlight-rfp.vercel.app

This checklist separates repository validation from production rollout. No paid Supabase branch is created for this work. No production migration, Edge Function deployment, Vercel production deployment, or production data modification is part of this remediation pass.

## Repository and CI

- [x] Confirm the connected GitHub repository, Vercel project, and Supabase project.
- [x] Confirm the current production smoke test and code-quality workflow pass on the prior commit.
- [x] Confirm the last inspected database history has 52 applied migrations.
- [x] Add the proxy helper tests to the standard `npm test` command.
- [x] Add Supabase Edge Function source to Prettier and ESLint coverage.
- [x] Run GitHub Code Quality on the latest security branch commit: formatting, TypeScript, ESLint, 103 automated tests, and production build passed.
- [x] Review the Vercel preview build and preview API checks: preview is READY; `/api/public-config` returns 200 and unauthenticated `/api/me` returns 401.
- [x] Review the new proxy tests and SQL grant migration before release. The proxy tests passed in CI; the SQL migration still needs local database execution.
- [ ] Review the 7 dependency audit findings reported by `npm ci` (5 moderate and 2 high); update affected packages through reviewed, non-breaking dependency changes.

## Database security

- [ ] Run `supabase start` and `supabase test db` locally with Docker.
- [ ] Verify `anon` and `authenticated` have no direct privileges on public application tables, sequences, or functions.
- [ ] Specifically verify neither client role can `TRUNCATE` RFP tables.
- [ ] Verify `service_role` retains the privileges required by the Vercel server proxy.
- [ ] Review the default-privilege behavior for objects created by roles other than `postgres`; the current migration changes the `postgres` migration owner defaults only.
- [ ] Re-run Supabase security and performance issues after the migration is approved and applied.

The pending migration is `20261211000100_restrict_public_data_api_grants.sql`. It is not applied to the connected database. Do not apply it until the local test suite passes and a maintenance window is approved.

## Database proxy secret migration

The currently deployed Edge Function is still the earlier version with a token embedded in its deployed source. The replacement source in `supabase/functions/rfp-database-proxy/` reads credentials from Supabase-managed secrets and contains no token value.

- [ ] In Supabase Edge Function Secrets, set `RFP_DATABASE_PROXY_TOKEN_PREVIOUS` to the currently active token, without committing or sharing it.
- [ ] Set a new random `RFP_DATABASE_PROXY_TOKEN`.
- [ ] Confirm both secrets exist before deploying the replacement function.
- [ ] Deploy the replacement `rfp-database-proxy` function only after repository checks pass. It temporarily accepts both tokens.
- [ ] Update Vercel `SUPABASE_PROXY_TOKEN` in Production and Preview to the new token.
- [ ] Trigger and verify a new Vercel deployment after the Edge Function is ready.
- [ ] Verify public configuration, authenticated `/api/me`, request submission, private attachment handling, and admin workflows.
- [ ] Remove `RFP_DATABASE_PROXY_TOKEN_PREVIOUS` from Supabase secrets after the new Vercel deployment is verified.
- [ ] Confirm no proxy token or service key exists in repository source or browser bundles.

## Functional UAT without a paid branch

Use a local Supabase stack or an already available non-production project. Do not use production for workflow UAT.

- [ ] Start local Supabase with `supabase start`; apply local migrations automatically.
- [ ] Run database tests with `supabase test db`.
- [ ] Configure local-only environment variables and a test SMTP sink or controlled mailbox.
- [ ] Seed dedicated test users for Super Administrator, Department Approver, and Finance Reviewer roles.
- [ ] Test public RFP submission, tracking, private attachment upload and download.
- [ ] Test Department approval, rejection, return, and requestor resubmission.
- [ ] Test Finance receipt, member approval, role boundaries, and monitoring exports.
- [ ] Test password recovery and profile email-change verification.
- [ ] Verify workflow emails are accepted by the SMTP provider and delivered to a controlled test mailbox.

## Final release gates

- [ ] Resolve or explicitly accept the Supabase leaked-password-protection warning. The connected organization is on the Free plan; the feature requires a plan upgrade.
- [ ] Confirm migration documentation and applied-version counts.
- [ ] Confirm the rollback procedure and keep existing production business records untouched.
- [ ] Obtain explicit release approval before merging to `main`, applying production migrations, deploying the Edge Function, or promoting a production Vercel deployment.

A successful build or preview deployment alone is not full workflow UAT and is not production release approval.
