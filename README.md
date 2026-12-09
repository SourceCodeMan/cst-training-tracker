# CST Training Tracker

Tablet-friendly tracker for a Church Safety Team training program: a digital version of the posted *Defensive Pistol Qualification* sheet, a range-day score entry screen (the clipboard), and logins for participants, churches/businesses, and program admins.

## Run it
Requires Node 22.13+.
```bash
npm install
ADMIN_EMAIL=you@example.com ADMIN_PASSWORD='a-long-password' npm start     # http://localhost:3000
```
Data lives in `./data/cst.db` (set `DATA_DIR` to move it). Back that file up.

Try it with fictional demo data:
```bash
DATA_DIR=./data-demo npm run seed:demo
DATA_DIR=./data-demo PORT=3111 npm start
# admin@example.test / church@example.test / shooter@example.test, password: demo-password
```

## What's here
- **My Scores**: each participant's best per course, history, their own goal per course, and their church's goal.
- **Team Board**: the sheet. One row per person, sortable by any course, search/filter by church, CSV export, print layout.
- **My Church**: scoreboard scoped to the church, church-wide goal row, roster with personal sign-up codes, join code, co-admins.
- **Range Entry** (admins): big-button version of the clipboard (church, name, gun/sights, course, raw time, procedurals, points down, final). Works through Wi-Fi drops.
- **Admin**: people (merge duplicates), churches, users and roles, courses and thresholds, **imports (roster CSV, PractiScore `.psc`, results CSV)**, settings, billing stub, audit log and user feedback.

## Test
```bash
npm test               # unit + API + end-to-end (needs Chromium via Playwright)
```
See `docs/TEST-PLAN.md` for the regression strategy and the tablet user-testing script, `docs/ARCHITECTURE.md` for design notes and the PractiScore findings, `docs/BILLING.md` for the billing options.

## Deploy
A `Dockerfile` is included (mount a volume at `/data`, put it behind HTTPS; `COOKIE_SECURE=1` is set in the image). Domain and hosting are still to be chosen.
