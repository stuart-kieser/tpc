# The Third Place Collective

A website and installable web app for small gatherings at South African venues. React, Vite and TypeScript power the frontend; Express, Better Auth, Drizzle ORM and PostgreSQL power the backend.

The repo is at **`C:\Code\TPC`**. Its root contains three folders:

```text
backend/   API, database, migrations, API tests and production smoke test
frontend/  Website, PWA, browser tests and static assets
docs/      Project notes, design research, deployment files and original Word documents
```

Each app has its own dependencies, lockfile, configuration and build. There is no root npm workspace. Original Word documents are preserved in [reference](reference/); design research is in [design.md](design.md) and image sources in [assets.md](assets.md).

## Run locally

Use Node.js 22.12+ and npm. Open two terminals:

```powershell
cd C:\Code\TPC\backend
npm ci
npm run dev
```

```powershell
cd C:\Code\TPC\frontend
npm ci
npm run dev
```

Browse **http://localhost:3000**. The frontend proxies `/api` to port 4000. Set `DATABASE_URL=postgresql://postgres:postgres@localhost:5432/tpc` in `backend/.env`. The backend connects to your existing PostgreSQL server, migrates the schema and inserts missing demo records. No embedded database is started. Stop development with Ctrl+C in each terminal. Optional environment files belong inside their app folder; see each `.env.example`.

| Account         | Username | Password          | Portal      |
| --------------- | -------- | ----------------- | ----------- |
| Administrator   | `admin`  | `123`             | `/admin`    |
| Sample business | `host`   | `HostDemo2026!`   | `/business` |
| Sample member   | `member` | `MemberDemo2026!` | `/my`       |

Passwords are hashed by Better Auth. Repeated seeding preserves existing passwords. Change a password through My account → My profile.

## Flows

- Public: home, story, business introduction, gathering search/filtering, event details, directions and WhatsApp sharing.
- Members: signup, username/email login, profiles/interests, saved events, capacity-controlled RSVP, calendar download, plans, cancellation, opt-in notifications and password changes.
- Businesses: venue application, edits/resubmission, event drafts at registered venues or one-off locations, review submissions, guest lists, check-in and event cancellation.
- Administrators: venue/event approval and rejection with feedback, platform totals, account enable/disable, session revocation and moderation audit history.
- PWA: responsive screens, mobile navigation, install manifest/icons and an offline reconnect screen. Use Install app in My profile or the browser menu; on iPhone use Safari's Share → Add to Home Screen. HTTPS is required outside localhost.

Venue edits return the venue to review. Discovery includes approved events at approved venues and approved one-off gatherings. Published gatherings can be cancelled; editing requires a draft. Dates use South Africa time. RSVP transactions lock event rows to prevent overselling; duplicate RSVPs are idempotent.

## Verification and code

From `backend`, run `npm test` for API/migration tests, `npm run test:production` for compiled-app/PWA checks, and `npm run build` for an API build. From `frontend`, run `npm run test:e2e` for browser flows and `npm run build` for a frontend build. Both folders provide `npm run check`, `npm run format` and `npm run format:check`.

Tests require separate disposable PostgreSQL databases in `TEST_DATABASE_URL` (API/migrations), `E2E_DATABASE_URL` (browser flows), and `SMOKE_DATABASE_URL` (production smoke). API tests reset their public and drizzle schemas. Browser tests use installed Edge on Windows or Playwright Chromium elsewhere.

See [backend instructions](../backend/README.md) for Drizzle migration commands and [frontend instructions](../frontend/README.md) for UI structure. Routes and pages are grouped by audience; shared components, HTTP middleware, reservation logic and user management have separate modules. Prefer descriptive names, small functions and explicit types; format changes with Prettier.

## Deployment

TPC runs behind the shared Nginx proxy using the same Docker network and Certbot setup as SGP. The [production Compose file](../docker-compose.production.yml) is in the repository root. Only the frontend joins `proxy-network`, where it is reachable as `tpc-frontend:8080`. It serves the website and forwards `/api/` to the backend over TPC's private network. PostgreSQL stays on that private network. The backend also has a dedicated network for outbound HTTPS to browser push services. TPC publishes no host ports.

Copy the [backend example](../backend/.env.production.example) to `backend/.env.production` and the [frontend example](../frontend/.env.production.example) to `frontend/.env.production`. The backend file holds `APP_URL=https://the3rdplace.co.za`, PostgreSQL and authentication settings, and optional Web Push keys. The frontend file holds `PROXY_REPO_PATH`, the absolute path of the shared proxy checkout. Compose uses `nginx/apps/tpc/frontend.conf` from that checkout when building the frontend image. Check out both repositories before building in CI.

If you already have a root `.env.production` or `docs/deployment/.env`, put `PROXY_REPO_PATH` in the frontend file and the backend settings in the backend file. Keep the existing PostgreSQL password and auth secret.

Generate an auth secret of at least 32 characters and choose an initial admin password of at least 12 characters. Use a long random URL-safe PostgreSQL password, such as a 64-character hex value, because Compose inserts it into `DATABASE_URL`.

Start the shared Nginx proxy using its repository's instructions. If this is a new host, create the external network once with `docker network create proxy-network` before starting the proxy. Then run from the TPC repository root:

```bash
docker compose --env-file backend/.env.production --env-file frontend/.env.production -f docker-compose.production.yml config --quiet
docker compose --env-file backend/.env.production --env-file frontend/.env.production -f docker-compose.production.yml up -d --build --wait
```

The root Compose file keeps the original `deployment` project name, so an existing `deployment_postgres_data` volume is reused. If you deployed with a custom project name, use that same `-p` value.

Point the DNS for `the3rdplace.co.za` at the proxy. In the proxy checkout, copy `nginx/conf.d/tpc-http.conf.example` to `nginx/conf.d/tpc.conf`. This serves only the ACME challenge during certificate issuance. Test and reload Nginx, then issue the certificate from the proxy checkout:

```bash
docker compose -f docker-compose.nginx.yml exec -T nginx nginx -t
docker compose -f docker-compose.nginx.yml exec -T nginx nginx -s reload
docker compose -f docker-compose.certbot.yml run --rm certbot certonly \
  --webroot -w /var/www/certbot --email YOUR_EMAIL --agree-tos --non-interactive \
  -d the3rdplace.co.za
```

Replace `nginx/conf.d/tpc.conf` with `nginx/conf.d/tpc-https.conf.example` from the proxy checkout. Ensure the certificate paths match the certificate Certbot issued. Test and reload Nginx again, then check `https://the3rdplace.co.za/api/health`. The shared proxy's existing Certbot renewal flow covers TPC.

Back up PostgreSQL and monitor `/api/health`. Backend startup applies migrations and seeds only the admin on a fresh production database. Existing passwords are never overwritten. Replace development demo data and credentials before exposing an existing development database.

Without Docker, provision PostgreSQL and set `NODE_ENV=production`, `PORT=4000`, `DATABASE_URL`, `APP_URL`, `BETTER_AUTH_SECRET` and `SEED_ADMIN_PASSWORD` for the backend. Install/build each app in its own folder, serve `frontend/dist`, supervise `npm start` in `backend`, and route `/api` to it. Run `npm run db:migrate` in the backend as a release step. Use a shared rate-limit store before scaling to multiple API processes.

## Current scope

This local MVP is an installable PWA. Native store binaries, paid tickets, membership billing/discounts, chat and matching remain deferred. Reservations are free; venue purchases are separate. Email delivery, email verification and account recovery are not configured, and the sign-in/privacy screens state this. Connect those services and establish support and retention procedures before public launch. The app has not been deployed to a hosting account.

## Sharing, notifications and one-off gatherings

### Share gatherings on WhatsApp

On a published gathering, select **Share on WhatsApp** to open a draft containing the title and public link. **Copy link** copies the same URL. Anyone can open it before signing in.

### Enable PWA notifications

Set `VAPID_SUBJECT` to a monitored `mailto:` address and set `VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY` in `backend/.env.production` for Compose or `backend/.env` for a local production build. Generate one key pair from `backend` with `npx web-push generate-vapid-keys`. Keep the private key server-side. If you replace the keys, members must subscribe again.

In a supported browser on the HTTPS production build, go to **My place → My profile → Gathering notifications** and enable notifications on that device. Reminders become due 24 hours before a gathering for members with a confirmed RSVP. Members who RSVP within that window become eligible immediately. Cancellation alerts go to devices opted in at the time of a published gathering's cancellation. Turning notifications off removes that device's subscription. On iPhone or iPad, open the app from the Home Screen.

To verify delivery with a real browser, opt in on a test device, RSVP to an approved gathering starting within 24 hours, and check that the reminder opens the gathering. Cancel another confirmed gathering to verify the cancellation alert. Disable notifications on the device and confirm a subsequent test gathering sends no alert.

### Create gatherings at unlisted places

From the venue application page, select **Continue as a host** to open the business portal without registering a venue. When creating a gathering, choose **One-off location** and enter the place name, street address, city, and an optional directions link. An administrator reviews those details along with the gathering. Once approved, the gathering appears in Discovery with directions, RSVPs, and calendar downloads. Its location stays out of the venue list. Gatherings linked to registered venues still require venue approval.

## About page

at the bottom of the page. add the partners on a rotating carrousel.
