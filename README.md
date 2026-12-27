# RangeLogix

RangeLogix ([rangelogix.com](https://rangelogix.com)) is a tablet-friendly tracker for a safety team training program (businesses, agencies, churches and other teams, and the instructors who run their courses): a digital version of the posted *Defensive Pistol Qualification* sheet, a range-day score entry screen (the clipboard), and logins for participants, organizations/businesses, and program admins.

## Run it
Requires **Node.js 22.13 or newer** (`node -v` to check; get the LTS from nodejs.org).

**Try it with fictional demo data** (same on Windows, Mac, Linux):
```
npm install
npm run demo
```
Open http://localhost:3000 and sign in as `admin@example.test`, `instructor@example.test`, `church@example.test` (an organization leader), `ro@example.test` (range officer) or `shooter@example.test`, password `demo-password`. Demo data lives in `./data-demo`; delete that folder to start over.

**Run it for real** (empty database in `./data`, your own admin):

PowerShell:
```powershell
$env:ADMIN_EMAIL="you@example.com"; $env:ADMIN_PASSWORD="a-long-password"; npm start
```
Mac/Linux:
```bash
ADMIN_EMAIL=you@example.com ADMIN_PASSWORD='a-long-password' npm start
```
Set `DEV_BANNER=1` to show a "Site under development" banner across the top of every page (the Docker image turns it on; set `DEV_BANNER=0` to remove it). Set `DATA_DIR` to keep the database elsewhere and `PORT` to change the port. `npm run backup` writes a consistent copy to `./backups/` (safe while the server runs).

## What's here
- **My Scores**: each participant's best per course, history, their own goal per course, and their organization's goal.
- **Team Board**: the sheet. One row per person, sortable by any course, search/filter by organization, CSV export, print layout.
- **My Organization**: scoreboard scoped to the organization, organization-wide goal row, roster with personal sign-up codes, join code, co-admins.
- **Range Entry** (range officers and admins): big-button version of the clipboard (organization, name, gun/sights, course, raw time, procedurals, points down, final). Works through Wi-Fi drops; the app itself also opens offline once it has been loaded.
- **TV mode** (`#/kiosk`): full-screen board for the range lobby, refreshes every minute.
- **Seasons**: the board and profiles show one calendar year at a time (or all time).
- **Accounts**: anyone can join an organization with its join code, change their password, or delete their account. "Forgot your password?" emails a reset link once email is set up (`src/mailer.js`); admins can also hand out one-time links.
- **Admin**: people (merge duplicates, filter by expiring CWP permits), organizations, users and roles, courses and thresholds, **imports (roster CSV, PractiScore `.psc`, results CSV)**, settings, billing stub, audit log and user feedback.

## Test
```bash
npm test               # everything below, in order
npm run test:unit      # scoring, PractiScore parsing, migrations, backup
npm run test:api       # every endpoint and the full permission matrix
npm run test:e2e       # real Chromium at iPad size + accessibility (axe) scans
npm run test:uat       # end-user journeys; writes test-results/uat-report.html with screenshots
```
CI runs all of it on every push and keeps the UAT report as a downloadable artifact.
See `docs/TEST-PLAN.md` for the regression strategy and the tablet user-testing script, `docs/ARCHITECTURE.md` for design notes and the PractiScore findings, `docs/BILLING.md` for the billing options.

## Deploy
A `Dockerfile` is included (mount a volume at `/data`, put it behind HTTPS; `COOKIE_SECURE=1` is set in the image). Domain and hosting are still to be chosen.

## Optional features (environment variables)
- **Stripe billing** (test mode until prices are set): `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_PRICE_STARTER`, `STRIPE_PRICE_TEAM`, `STRIPE_PRICE_PROGRAM`. See [docs/BILLING.md](docs/BILLING.md).
- **Paper score sheet photos** (Admin > Import > 3): `ANTHROPIC_API_KEY`, a Claude Console API key (console.anthropic.com > API keys). The photo, course names and roster names are sent to Anthropic's API to read the sheet; nothing is imported until an admin imports the CSV.

## Data retention
Removing a person or organization archives it: it drops off rosters, sign-up and boards, and can be restored. Archived records (and their scores) are kept for 5 years, then removed for good by an hourly sweep (`src/retention.js`). A record with no history at all (a typo or duplicate) is removed straight away.

## Tests
- `npm run test:unit`, `npm run test:api`: fast, no browser.
- `npm run test:e2e`, `npm run test:uat`: tablet-sized browser flows and end-user journeys (report in `test-results/uat-report.html`).
- `npm run test:buttons`: signs in as each kind of user (visitor, organization shooter, independent shooter, organization leader, range officer, program admin) and presses every button and link on every page they can reach. Report in `test-results/button-sweep.html`.
- Browser tests use Playwright's Chromium if installed, otherwise the machine's Chrome.
