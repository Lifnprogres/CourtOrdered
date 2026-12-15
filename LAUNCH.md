# CourtOrdered.me — launch handbook

## 1. What you have
React/Vite web client, Node/Express API, account registration and login, catalog, course editor (JSON), $1/hour checkout, Stripe signed webhook, manually verified Zelle orders, server-timed checkpoints, saved progress and printable/verifiable certificates. Demo contains three short lessons and awards zero instructional hours. No real course curriculum is included. This is a pilot, not production-certified software. Native iOS/Android builds, multi-tenant branding, automated email, identity verification, separate final exam, approval database, and automatic refunds are not implemented. Password reset is available from the sign-in page: the link is single-use, expires after one hour, and is stored only as a hash.

## 2. Run on your computer first
Install Node.js 22 or later from https://nodejs.org/. Extract the ZIP. Open PowerShell or Terminal inside the extracted folder. Run:

```
npm install
npm run build
npm start
```
Open http://localhost:3001. Create a test account, enroll in the free demo, wait through each 15-second lesson, answer questions and print the demo certificate. Sign out and back in to verify persistence. Stop with Ctrl+C. To make your test account admin, while the server is stopped, use PowerShell:
```
$env:ADMIN_EMAIL='your-real-email@example.com'
node server.mjs admin
npm start
```
On macOS/Linux use `ADMIN_EMAIL=your-real-email@example.com node server.mjs admin` instead. Admin menu appears after signing in again. Do not grant admin to unverified accounts.

## 3. Secure the domain and hosting
Confirm ownership or register CourtOrdered.me with a registrar. Create a Linux VPS (Ubuntu 24.04 LTS is a reasonable starting point), with Docker Engine and Compose plugin installed following https://docs.docker.com/engine/install/ubuntu/ . Install Caddy using https://caddyserver.com/docs/install . SSH to the server; use SSH keys, firewall and security updates. Allow inbound SSH (restricted to your IP where possible), HTTP 80 and HTTPS 443; do not expose 3001. Use a staging domain first. In your registrar DNS, create an A record for @ pointing to the VPS IPv4; add www as a CNAME to courtordered.me. For staging use an A record for staging. Remove conflicting records. Only add AAAA if IPv6 is correctly configured.

Upload the extracted folder using SFTP or `scp -r CourtOrdered USER@SERVER:~/CourtOrdered`. On the VPS:
```
cd ~/CourtOrdered
cp .env.example .env
chmod 600 .env
nano .env
```
Set BASE_URL=https://staging.courtordered.me (or your actual chosen host, no trailing slash); leave DEMO=true and ENABLE_SALES=false. Official certificates stay off until you set ENABLE_OFFICIAL_CERTIFICATES=true and APPROVED_CERTIFICATE_COURSES to a comma-separated list of reviewed course ids. A course cannot be sold unless it can issue a certificate, which requires both of those settings plus a reviewed, published course outside a regulated category. Start:
```
docker compose up -d --build
docker compose logs --tail=50 web
```
Edit `/etc/caddy/Caddyfile` (sudo required):
```
staging.courtordered.me {
    reverse_proxy 127.0.0.1:3001
}
```
Then `sudo caddy validate --config /etc/caddy/Caddyfile` and `sudo systemctl reload caddy`. DNS must resolve and ports 80/443 be reachable for automatic HTTPS. Check the site from a phone on cellular. Keep staging private using access restrictions; Stripe webhooks must remain reachable during testing.

Create your administrator account on the restricted staging site. Grant admin with server stopped to avoid conflicting file writes:
```
docker compose stop web
docker compose run --rm -e ADMIN_EMAIL=your-real-email@example.com web node server.mjs admin
docker compose up -d web
```
For production, use a separate server or separate Compose project/volume; never carry test users or demo orders into production.

## 4. Configure courses and compliance
In Admin > New course, set a unique lowercase ID, title, description and integer hours. Add one or more lessons, each with title, full text, minutes, checkpoint question, options and zero-based correct answer index. All lesson minutes must sum to hours × 60. Leave published false until reviewed. Do not convert the short demo into a paid course. Develop substantive curricula, have subject-matter professionals review them, and document actual instructional time and accessibility. Before making any court acceptance claims, obtain written guidance or approval for the specific course, provider, delivery format and jurisdiction. Some requirements mandate licensed providers, live sessions, identity checks or approved curricula. Certificates do not guarantee acceptance. Do not market domestic violence intervention or DUI treatment as interchangeable with generic online training. Confirm refunds, privacy, support, records retention and required business registrations/tax arrangements. Obtain consent for publicly verifiable names or use a restricted verifier. The pilot does not implement jurisdiction-specific restrictions or legally sufficient attendance proof; add these before selling courses that require them.

## 5. Stripe setup (test before live)
Create and verify a business account at https://dashboard.stripe.com/ . Use a sandbox/test API secret (sk_test_...), never put secret keys in frontend code or Git. Create a webhook endpoint for https://YOUR-HOST/api/webhook in Stripe Workbench/Webhooks; select checkout.session.completed and checkout.session.async_payment_succeeded. Copy its signing secret (whsec_...) into .env as STRIPE_WEBHOOK_SECRET and the API secret as STRIPE_SECRET_KEY. For restricted staging ONLY, set DEMO=false and ENABLE_SALES=true with test credentials. Publish a clearly marked QA course with test-only content; never issue its certificate to customers or courts. Restart using `docker compose up -d --force-recreate`. Purchase with a Stripe test card using https://docs.stripe.com/testing . Verify payment unlocks only after signed webhook, failures do not unlock, amounts are correct, repeated deliveries are harmless. Test delayed confirmation, canceled payment and duplicate orders. Before production, implement robust duplicate checkout prevention, refunds/disputes/revocation and test those flows. When approved, use a fresh production volume, actual reviewed content, live Stripe key and a new live webhook secret. Keep sales off until all launch checks pass. Stripe docs: https://docs.stripe.com/checkout/fulfillment .

## 6. Zelle
Ask your bank whether your business account can receive Zelle payments. Set `ENABLE_ZELLE=true` and `ZELLE_RECIPIENT` to the enrolled business email or phone so existing Zelle orders and admin confirmation stay available. Also set `ENABLE_ZELLE_CHECKOUT=true` before new buyers see Zelle or a new Zelle order can be created. Leave `ENABLE_ZELLE_CHECKOUT` unset or `false` while the business bank account is pending; `ENABLE_ZELLE=true` still lets staff confirm orders that already exist. The 10% Zelle discount math stays in place either way. Students with a new Zelle checkout see amount, recipient and order ID. Verify actual funds in your bank account, confirm the amount and match order ID, then use Admin > Confirm bank payment and enter the bank transaction reference. Never trust screenshots. Keep a reconciliation log and avoid using a bank transaction twice. Automatic bank verification is not included. If Zelle isn't supported, leave the variables unset (attempted new purchases return a configuration error).

## 7. Go live safely
Complete code review, dependency audit, actual browser/device integration testing, privacy/security review, password reset/email verification and MFA for administrators, rate limiting, backups and restore test, refund/chargeback handling, enrollment acceptance checks, approved full course content and identity/attendance controls appropriate to your market. Current storage is a single JSON file; replace with PostgreSQL transactions before scaling or handling significant customer records. Keep one server instance only in the pilot. Timer credits browser-visible heartbeats, not verified attention; background audio is not guaranteed. Do not advertise it as fraud-proof. Add robust attendance logs, final exam rules and accessibility testing where needed.

After checks, configure apex host in Caddy, redirect www, set BASE_URL=https://courtordered.me, keep DEMO=false, and only then set ENABLE_SALES=true. `docker compose up -d --force-recreate`. Test with a controlled real purchase and verify bank payout, certificate accuracy and customer support. Do not expose .env or data. For backup, stop the server and run `docker compose cp web:/app/data/db.json ./backup-db.json`, then restart. Encrypt backups and store securely outside server. Test restore to a separate staging environment. Never delete the Compose volume (`down -v` destroys records). Update dependencies regularly.

## 8. Mobile and additional brands
The web manifest and icons allow supported browsers to add the site to a home screen; on iPhone Safari use Share > Add to Home Screen; on Android Chrome use menu > Add to Home screen/Install when available. This is NOT an App Store or Play Store release. For native distribution, create React Native/Expo clients against a versioned HTTPS API; add native secure auth, supported background audio, accessible navigation, account deletion, push/email support and compliant billing. Register developer accounts at https://developer.apple.com/programs/ and https://play.google.com/console/ . Build and test using https://docs.expo.dev/build/introduction/ ; submit with screenshots, privacy disclosures, reviewer login and support URL. Review Apple https://developer.apple.com/app-store/review/guidelines/ and Google https://support.google.com/googleplay/android-developer/answer/9858738 before selecting payment flows. Store policies vary by region and can require store billing, program enrollment, fees/reporting; don't simply wrap the checkout website and assume approval. Native apps are future development, not included in this ZIP.

For more brands, add tenant IDs, per-brand domain/theme/catalog/certificate configuration, tenant-scoped access and reporting. This pilot uses one brand and one database, not a complete multi-tenant platform.

## 9. Known test limits
Server syntax checked with Node 22. npm registry resolution failed in the creation environment; dependencies could not be installed and frontend build, API integration, Stripe transactions and deployment have not been run. Run the tests above yourself or with a developer before launch. No domain, cloud hosting, bank or developer account was provisioned.

## Zelle-first checkout and refund policy update
Set ENABLE_STRIPE=false (default) to hide and disable card payments; configure ZELLE_RECIPIENT for a business-enabled bank account. Commercial orders require a court acceptance acknowledgment with authority and confirmation date, retained on the order. Court acceptance is not guaranteed. For a completed paid course a court rejects, the student requests a refund in the account portal within 30 days and uploads the rejection letter. Staff review the request. Approved requests refund the full amount paid through the original payment method, and staff record the actual transaction reference in Admin. Recording a refund does not transfer money. Do not request sensitive case information through insecure channels. Review terms and court approval before launch; test all flows. No automatic email delivery or bank integration is included.

## Audiobook storefront edition
Discover includes eight category tiles and searchable published courses. The library includes progress, pending orders and completed filters; Certificates provides reprinting. The course JSON editor supports a `category` field. Only the sample course is included; category tiles are not completed curricula. Audio uses device speech synthesis, with play/pause/resume; background and cross-device audio position are not guaranteed. Zelle remains manual; no Wells Fargo account or real payment connection is configured. Existing local launch instructions apply. This version has passed JSX parsing and server syntax checks only, not runtime or payment testing.

## 14. Narrator edition — voice selection and recorded audio

This edition adds Woman / Man narrator choices, a selectable device voice and voice preview, playback speed, transcript, and a browser-local preference. Device voice metadata does not reliably identify gender; users must select and preview an available voice for each preference. To guarantee both options, attach two recordings to every published lesson. The demo includes two pre-generated synthetic WAV voices (eSpeak, not premium AI narration). Recorded audio is delivered through the authenticated, paid-order API and supports browser audio controls. Changing recorded tracks restarts playback; device voice changes resume near the last reported word where supported. Preferences do not yet sync across devices. Background playback, offline playback, and durable playback bookmarks are not guaranteed. The instructional timer is independent of playback speed and currently credits visible-page heartbeats; this is not proof of attention or approved attendance tracking.

### Test the new version
1. Extract this ZIP into a new folder; keep your old copy and back up its database before upgrading. Run `npm install`, `npm run build`, `npm start` from the folder containing package.json.
2. Sign up, enroll in the free communication demo, open a lesson and choose Listen. Select Woman or Man and play the recording, try speed and switch to Read. Reopen the lesson and confirm your selected preference remains on the same browser. Wait for the timer and pass the checkpoint. Test on Android, iPhone and desktop browsers.
3. An existing database retains its old course and order snapshots; use a fresh test database for the new bundled demo. Do not delete production records. Old enrollments will continue to use the device voice fallback unless migrated separately.

### Add premium or human-recorded narration to commercial courses
1. Prepare the complete approved lesson text. Generate two audio versions using a text-to-speech provider of your choice or record two narrators. Confirm commercial usage rights and review pronunciation, accuracy and accessibility. No paid AI provider is configured or called automatically by this version.
2. Export MP3 (recommended), M4A or WAV with unique filenames, e.g. `anger-lesson01-female-v1.mp3` and `anger-lesson01-male-v1.mp3`. Use letters, digits, hyphens or underscores only before the extension. Keep old versions for existing enrollments.
3. Local Windows: create `data\audio` next to the application database and copy the files there. If DATA_FILE is overridden, use the `audio` subdirectory beside that database instead.
4. Hosted Docker: upload files to a private folder on the server, then run from the app directory:
   ```bash
   docker compose exec web mkdir -p /app/data/audio
   docker compose cp /path/to/anger-lesson01-female-v1.mp3 web:/app/data/audio/
   docker compose cp /path/to/anger-lesson01-male-v1.mp3 web:/app/data/audio/
   ```
   Ensure the container user can read the files. Back up the entire records volume including audio, not just db.json.
5. In Admin > Course editor, add this property to the corresponding lesson object, alongside title, text, minutes and question:
   ```json
   "narration": {
     "female": "anger-lesson01-female-v1.mp3",
     "male": "anger-lesson01-male-v1.mp3"
   }
   ```
6. Save the draft and test both tracks with a newly enrolled test account before publishing. Existing orders retain their purchased curriculum snapshot. The current JSON editor does not upload or generate audio itself; missing recordings produce an audio error, so verify all files before sales. Without a recorded track, the player offers device narration instead.
7. For production, keep sales disabled until security, payment, court acceptance, curriculum, email and attendance testing is finished. An automated premium AI narration generator and visual audio upload manager remain future work, as do native apps, flexible pricing/reporting, and automatic Wells Fargo verification.

### Stored WaveNet narration
English WaveNet files are named `wavenet-<sha256>.mp3`. With `AUDIO_STORE` unset, or set to `db`, they stay in the Postgres `course_mp3` table. That is the default. Paid and trial playback are proxied by the app. Do not put paid audio on a public URL. `AUDIO_PUBLIC_BASE_URL` is not used. Signed URL helpers exist for the spaces driver only and are not wired to the player.

Set these names in the host dashboard, never in git: `AUDIO_STORE` (`db` or `spaces`), `SPACES_ENDPOINT`, `SPACES_REGION`, `SPACES_BUCKET`, `SPACES_ACCESS_KEY_ID`, `SPACES_SECRET_ACCESS_KEY`. `AUDIO_URL_TTL_SECONDS` defaults to 300. If `AUDIO_STORE=spaces` and a required name is missing, the process exits before it listens.

The spending cap is `3,600,000` characters a UTC month. A CLI value can lower it. No flag or env var can raise it. A spending run refuses the first and last 24 hours of a UTC month. `node server.mjs wavenet 0 courses` only prints the shortest-first order, characters per course, and how that list fills months under the ceiling. It does not call Google. Sellable courses of 1 through 8 hours are eligible, including 6 and 8. Courses over 8 hours are not. Regulated domestic-violence, DUI/DWI, substance-abuse, substance-use, and alcohol-awareness courses sort last inside their hour length.

The narration bucket must be private. `node server.mjs wavenet-status` and `node server.mjs wavenet-migrate --check` are read-only. Run one of them before `wavenet-migrate`. Status prints the ledger, file count, and bytes, and warns if an anonymous request is not denied. The warning names `SPACES_BUCKET` only. It does not print object keys or credential values. `--check` confirms the signed store responds, and it exits with an error when anonymous access is not denied.

Operator order, after a backup:

1. Leave `AUDIO_STORE=db`. Confirm `node server.mjs wavenet-status` prints this month's ledger total plus file count and bytes. The db driver uses `count` and `octet_length`. It does not read every audio byte.
2. Set the `SPACES_*` names. Run `node server.mjs wavenet-migrate --check` before any copy. Then `node server.mjs wavenet-migrate --dry-run` prints how many `course_mp3` files would move and their total bytes.
3. Set `AUDIO_STORE=spaces` for the migrate process. `node server.mjs wavenet-migrate` copies one file at a time (`SELECT audio FROM course_mp3 WHERE file = $1`), uploads it, and checks the size. A second run skips files that already match. Logs are file names and byte counts. The batch does not write the database and Spaces together.
4. `node server.mjs wavenet-status` again. File count and bytes should match the dry run. A public-bucket warning here means the bucket is not private.
5. Restart the app with `AUDIO_STORE=spaces`. Playback reads Spaces first and, for this release, falls back to `course_mp3` when the object is not there yet. A stored file that is missing from both places returns the same JSON `Audio file missing` 404 as a missing file in db mode.
6. Rollback, while the `SPACES_*` names are still set: `node server.mjs wavenet-migrate --check`, then `node server.mjs wavenet-migrate --to-db --dry-run`, then `node server.mjs wavenet-migrate --to-db`. That copies one Spaces object at a time into `course_mp3`, checks the stored size, and skips a file that already matches. Logs are file names and byte counts. Then set `AUDIO_STORE=db` and restart. `course_mp3` is not deleted by the forward migrate.

`node server.mjs wavenet <cap> courses <id...>` still synthesizes. Do not run it during the month-edge blackout. The usage ledger stays in Postgres, with an additive `wavenet_usage_reason` total for `new` and `revision`. On the spaces driver the same month summary is also stored at `audio/ledger/<YYYY-MM>.json`.

### Update an existing hosted installation
Back up the records volume and existing `.env`. Replace source files with this edition (preserve `.env` and the same Compose project/volume), then run `docker compose up -d --build`. Verify demo or staging behavior before exposing sales. Never use `docker compose down -v` on a live installation because it deletes named volumes.
