# Architecture notes

**Stack:** Node 22, Express, built-in SQLite (`node:sqlite`), a no-build vanilla-JS single-page app. One dependency at runtime (`express`). One file for the database, so backup is a file copy. Deliberately boring so one person can run it.

## Roles
One account can hold any combination.

| Role | How it's granted | Can |
|---|---|---|
| Participant | Sign-up creates a roster profile (or claims one with a personal code) | See own scores and history, set own goals, edit own profile |
| Organization admin | Program admin grants it (Admin > Users), per organization | See and edit their organization's roster, see its scoreboard, set the organization-wide goal, set goals for members, manage join code and co-admins |
| Range officer | Program admin ticks it (Admin > Users) | Range Entry only: find/add shooters, log runs, edit or delete runs *they* entered. No settings, imports or user management |
| Program admin | Created with `npm run create-admin` or `ADMIN_EMAIL`/`ADMIN_PASSWORD` env, then toggled in Admin > Users | Everything, plus range-day score entry, imports, courses, settings, billing |

Passwords: "Forgot your password?" emails a one-time link (valid 1h, stored hashed) once email is configured; see `src/mailer.js` for the `MAIL_PROVIDER`, `MAIL_FROM`, `APP_URL` and key settings. Until then the sign-in page says to ask the program admin, who can always create a link in Admin > Users (valid 24h) and pass it on. Using a link signs out every other session. Anyone can delete their own account; their scores stay on the roster, unlinked, so organization records are not lost.

Visibility of the *whole-team* board is a setting: `private` (default), `members`, or `public`. SC CWP expiry dates are only ever shown to the person, their organization admins, and program admins.

Joining a session: an instructor *invites* an organization or an individual (`session_invites`); nothing is shared until its leader, or that person, accepts. The session code and the program admin add directly.

Joining a roster: a leader can add new people freely, but someone who already has an account gets an invitation (`roster_invites`) and joins when they accept. The join code and the program admin add directly.

Time zone: class times and check-in windows use the server's local time. The Docker image sets `TZ=America/New_York`; override `TZ` to host elsewhere.

## The board
`results` holds every attempt; the board shows the **best per person per course**. Cell colours mirror the posted sheet: yellow = perfect, green = qualified. In the photo the green cells were not a pure time threshold, so qualification is: explicit `qualified` flag on a run if set, otherwise the course's thresholds (Admin > Courses), otherwise no colour. Colour is always paired with a symbol (star/check) for colour-blind readers and B/W printing.

Course kinds: `time` (lower is better), `pair` (on target / A-zone, higher is better), `check` (done).

**Seasons** are calendar years of the run date (PractiScore match date on imports). The board defaults to the current year; "All time" is one click away. Permit (CWP) dates turn amber within `cwp_warning_days` (default 60) and red once expired, visible only to people allowed to see permits.

## PractiScore
PractiScore has **no public API** and the linked repo (`jglover/practiscore-match-manager`, last touched 2016, no licence) is a standalone match manager, not an SDK, so we did not vendor it. It did document the file format, which is what we use:

- A `.psc` export is a ZIP with `match_def.json` (competitors, stages) and `match_scores.json` (per stage: `shtr`, `str[]` string times, `proc`, `dnf`).
- Admin > Import reads that file, sums string times, counts procedurals, maps each stage to a course (auto-guessed from the stage name, editable), matches shooters to the roster by email then name, previews everything, and imports idempotently (`results.source_ref` is unique per match/stage/shooter).
- A results CSV with the same columns as the clipboard sheet is also accepted.

Not done / needs a real file to confirm: PractiScore's penalty fields (`pens`, `apen`) are ignored; points down are not in the file, so imported runs have points_down = 0. Exports from newer PractiScore versions have not been tried. The first real import should be eyeballed in the preview.

Ideas for later: scheduled pulls from clubs.practiscore.com (needs a login flow and their terms), live device polling (the old repo did this on the same LAN).

## Offline
Range-day saves go to a queue in the tablet's localStorage if the network drops, carry a client-generated id (server-side idempotent), and sync automatically on reconnect. A service worker (`public/sw.js`, network-first) caches the app and the last data seen, so a tablet that loaded the site once can reopen it with no signal; an "Offline" banner says the data may be stale. Losing or regaining signal only toggles the banner: it never redraws the page, so a half-typed score survives. Requires HTTPS (or localhost).

## Data safety
Schema changes are append-only migrations in `src/db.js`, tested against every older version. `npm run backup` uses SQLite `VACUUM INTO` for a consistent copy while running. Expired sessions and reset links are purged hourly.

## Billing (not charging yet; see docs/BILLING.md)
`billing_accounts` already exists (owner = organization *or* person, plan, status, seat limit, provider ids) and every "add a person" path (sign-up with a join code, organization admin add, admin add, roster import) goes through `billing.canAddPeople()`. Turning billing on later is a change in one place plus a payment provider.

## Running the live site

- **Nightly backup:** the server writes `<data>/backups/daily-YYYY-MM-DD.db` once a day and keeps the newest 14 (`src/autoBackup.js`). To restore: stop the app, copy one over `cst.db`, delete `cst.db-wal` and `cst.db-shm`, start it. These copies are on the same server, so they do not protect against losing the server.
- **One address:** with `COOKIE_SECURE=1`, `http://` and `www.` visitors are redirected to the `https://` address.
- **Updates show at once:** pages and scripts are sent with `Cache-Control: private, no-cache`. Without `private`, Cloudflare replaces it with its own 4-hour browser cache.
