# Isolated CourtOrdered development and QA

Status: proposed operating standard, staging branch only. No production configuration or paid deployment is authorized by this change.

## Start here: $0 local E2E

- Use a clean local checkout and an environment that has never loaded production secrets or a production database. Do not source a production .env file. The existing main-branch test harness is `test/e2e-server.mjs`, using temporary synthetic JSON plus `test/e2e-env.mjs` and port 3011. Run via the existing Playwright suite (`npm run test:e2e`) from that checkout.
- The reserved local fixture identities are `learner@example.com` and `admin@example.com`. The latter is only a synthetic administrator. Use test fixtures, never an owner password. The test harness sets test-only payment placeholders and strips the production DB and common payment/mail variables; it is not a general secret scrubber. Start with a clean environment, do not import inherited production secrets, and use no live payment/email endpoints.
- No real names, records, orders, certificates, mail, transfers, or payment attempts. Synthetic admin is never a production identity. Clear temporary test state after each run.

## Existing private staging proposal

`staging/private.mjs` is a fail-closed, HTTPS-only, read-only staging gate, not an existing deployed account system. It checks a dedicated staging Postgres database identity, non-privileged DB role, verified TLS, synthetic data, and absence of payment/mail credentials before use. Reviewer identities are individually provisioned in `STAGE_LOGINS_SHA256` with strong independent random secrets; the raw values belong only in the approved Vault. Hashes and database credentials belong only in the staging environment, never in a repository, chat, logs, or shared doc. Suggested role labels: co-builder and co-qa; give each authorized bot its own identity, not a shared password. Keep the staging-specific DB and its credentials wholly separate from production.

The existing gate permits GET/HEAD only. It is for synthetic storefront/layout review; it cannot replace local end-to-end learner/admin testing. No paid hosted app, DB or domain change until the owner separately approves any cost; no public access.

## Release and rollback

Reviewers validate local fixture sign-in, role boundaries and no production side effects; the future private host must additionally prove unauthorized access is denied, all non-read requests are denied, and the database is synthetic. Do not grade an unprovisioned host as deployed. Two independent non-author reviews (mean >85), green CI, and owner acceptance are required for auth/access changes. The present change is documentation only. Rollback: revert this documentation commit; if hosted staging is separately authorized later, revoke staging credentials and remove the dedicated staging resources without changing production.
