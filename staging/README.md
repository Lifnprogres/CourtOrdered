# CourtOrdered private preview

This branch is for staging only. Never merge its server, fixtures or environment into production. The candidate is commit `5c60bfd` on draft PR 59. Update the candidate identifier in the gate and visible banner whenever a new release candidate is tested.

## Deploy the isolated app

1. Check for an existing staging app or database in the correct DigitalOcean team. Avoid duplicate billing. Reserve one fixed 1 GiB app and one standalone 1 GiB PostgreSQL cluster without optional paid extras. Check the approved spending limit before provisioning.
2. Use only the new `co-stage-pg` cluster. Create a dedicated database `co_stage` and non-administrative role `co_stage_app`. Allow that role to use and create objects in this database's public schema. Restrict trusted sources to the staging app alone before allowing connections. Require TLS and use the CA supplied by the managed database. Never attach the production cluster or import customer records.
3. Review the template before applying. Match the app region to the new cluster. Use the existing repository integration and the staging branch only. Do not provide CI or cloud credentials to pull requests. The managed database class in the template refers exclusively to the new staging cluster.
4. Set the runtime secret in DigitalOcean to a JSON mapping from active reviewer names to lowercase SHA-256 digests of distinct randomly generated credentials (at least 32 random bytes, encoded as hex). Keep plaintext in an approved vault only. The placeholder prevents startup. Use only the accounts currently authorized to test. Rotate or remove a reviewer's digest to revoke access.
5. Use a TCP health probe. Every HTTP route requires authentication, including health and assets. Add only the staging DNS record using the generated app hostname. Check TLS on both hostnames. Run `node staging/check-hosted.mjs <generated-hostname>` before signing in. Do not enable anonymous access to make a check pass.
6. After login, confirm the candidate at `/__stage`. Only synthetic examples are loaded. The app rejects write methods. It marks the two synthetic course lengths as available in the public catalog specifically to exercise course layout. It cannot prove payment or certificate behavior.

## Verify a release

Run `npm ci`, `npm run check`, `npm run build` and `node --test staging/private.test.mjs`. These are local checks. Also run the unchanged candidate's complete CI in the source pull request. The test-only login, role and database checks do not verify a live connection.

Check the homepage, course index, topic details and refund paragraph at 360, 768 and 1440 px in English and Spanish. Confirm the future topics toggle, course eligibility notices, visible refund link and keyboard focus. Capture the staging SHA, timestamp, browser and screenshots. Record any failures with steps to reproduce. Test transactions belong in a separately authorized sandbox.

Keep the previous verified staging deployment available for rollback. Never promote automatically. Production release approval is separate.
