# CourtOrdered.me — revised launch plan (2026-11-29)
Domain ownership at GoDaddy is assumed. This is an upgraded pilot, not production-ready. The standalone demo assumes authorizations solely for simulation. Real regulated sales are deliberately disabled in the pilot.

## Run locally on Windows
Extract into C:\CourtOrdered (back up any older data). Install Node 22+; open PowerShell in the folder containing package.json.
```
npm install
npm run check
npm run build
npm start
```
Visit http://localhost:3001. Register an account, test the free course. To promote an administrator, stop the server, set `$env:ADMIN_EMAIL="your actual registered email"`, run `node server.mjs admin`, then `npm start`. Never publish the JSON database or secrets. The included .env.example is for Docker; direct npm start requires environment variables set in the shell (or `node --env-file=.env server.mjs`). Keep DEMO=true, ENABLE_SALES=false.

## Completed in this revision
- Imported 152 planned listings across 38 categories, including seven regulated programs. Catalog entries cannot be purchased until real course content and reviews are present; regulated program sales are blocked.
- Combined name, court city/state, authority and acceptance confirmation; server records these with order, policy version, date and timestamp; certificate uses acknowledgment name.
- Price in cents configurable via JSON admin editor, basic aggregate reports and duplicate bank reference protection.
- Master curriculum assembler (scripts/curriculum.mjs) selects explicit modules, checks duration and generates unpublished variants. Not a visual editor. Run `node scripts/curriculum.mjs master.json variant.json output.json` using objects matching scripts/check.mjs; real lessons must include title, text, minutes, question, options, correct, narration as in src/course.json.
- GitHub Actions build/check/audit workflow added, not run remotely.
- Local syntax and catalog/assembler checks passed; npm dependencies unavailable in local environment; full build and runtime NOT tested.

## Remaining steps in order
1. Register parent company, EIN, fictitious name as needed, insurance and accountant. Confirm Florida initial jurisdiction. Verify provider eligibility with agencies before investing in regulated courses.
2. Set GoDaddy DNS only after hosting provides records; keep domain at GoDaddy. Set business mail (Google Workspace or Microsoft 365) and authenticate transactional mail (Resend).
3. Create Wells Fargo eligible business checking and Zelle enrollment. Confirm commercial limits and notification fields. Ask bank about authorized transaction API; test Plaid business connectivity and reference coverage. No automatic approval from email or screenshots. Use manual reconciliation if feed cannot unambiguously match. Keep refunds human-approved and log actual transfers.
4. Create private GitHub repository; push this source excluding secrets/data. Run workflow, fix failed builds/audits; generate lockfile and use npm ci thereafter.
5. Finish production engineering: PostgreSQL migrations and transaction constraints, authentication/email verification/password reset/MFA, robust attendance and anti-abuse controls, audit logs, privacy-safe certificate verification, PDF delivery, visual curriculum and category/icon/cover editor, custom pricing, reports/CSV/date filters, private audio storage, multi-brand isolation. Implement durable email outbox, payment matching service and review queue. Add refund reconciliation and backups. WaveNet bytes can move to Spaces without changing the player: keep `AUDIO_STORE=db` until `wavenet-migrate --check` succeeds, then set `AUDIO_STORE=spaces`. The narration bucket must stay private. Rollback, before flipping back to db: `wavenet-migrate --check`, then `wavenet-migrate --to-db`, then `AUDIO_STORE=db`. `course_mp3` stays in place. Names only: `SPACES_ENDPOINT`, `SPACES_REGION`, `SPACES_BUCKET`, `SPACES_ACCESS_KEY_ID`, `SPACES_SECRET_ACCESS_KEY`, `AUDIO_URL_TTL_SECONDS`. Paid audio stays on the authenticated app route. See the stored WaveNet runbook in LAUNCH.md.
6. Create professionally reviewed longest master curricula and coherent shorter variants. Generate two narration tracks per module with Amazon Polly or Azure Speech; version and store once. Regulated courses require approved formats, personnel, fees and separate workflows, not just timers. Obtain local acceptance and state approvals as applicable. No AI-only certification of curriculum.
7. Obtain written legal review of refund guarantee, acknowledgment, accessibility, privacy, retention, terms, tax obligations and regulated services. Florida DCF parenting: https://www.myflfamilies.com/services/child-family/child-and-family-well-being/pefs/course-providers ; BIP: https://www.myflfamilies.com/bipc ; FLHSMV https://www.flhsmv.gov/ ; clinical licensing https://www.myflfamilies.com/services/licensing/samh ; psychology https://floridaspsychology.gov/licensing/ ; local victim panels through relevant courts. Do not imply authorization from student acknowledgment.
8. Deploy PRIVATE staging after database migration to DigitalOcean App Platform + managed PostgreSQL + Spaces. Current JSON version requires persistent disk/single instance; do not deploy it to ephemeral App Platform filesystem. Alternative local/Docker testing only. Set secrets in hosting dashboard, not GitHub. Test restore, account isolation, XSS/CSRF, payment duplicates, certificate dates, accessibility, mobile and email. Use Playwright and independent security review. Enable sales only after all gates pass.
9. In GoDaddy DNS add the exact A/CNAME records supplied by hosting; preserve existing MX/TXT records. Verify HTTPS, www redirect and domain ownership. Start with a few authorized general education courses; monitor refunds and support.
10. Build Expo/React Native mobile apps with shared backend, background audio, secure sync. Register organization developer accounts, verify current external digital payment rules and submit. Zelle does not exempt app store policies.

## Recommended automation
GitHub Actions + Playwright: build, test, browser flows. Dependabot: dependency updates; review PRs. OpenAI/Codex: code and draft curriculum, never publish without review. Amazon Polly: generate approved male/female lesson audio. n8n: scheduled reports, email reminders and unmatched-payment alerts; do not allow unrestricted bank access, refunds or approvals. Resend: transactional email. Plaid: bank feed only if tested; not necessarily instant. Sentry: error monitoring with personal data scrubbed. UptimeRobot: uptime checks. QuickBooks: bookkeeping and bank reconciliation with accountant review. Keep student and clinical information out of general AI tools without suitable agreements and privacy safeguards.
