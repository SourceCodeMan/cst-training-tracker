# Architecture notes

**Stack:** Node 22, Express, built-in SQLite (`node:sqlite`), a no-build vanilla-JS single-page app. One dependency at runtime (`express`). One file for the database, so backup is a file copy. Deliberately boring so one person can run it.

## Roles
One account can hold any combination.

| Role | How it's granted | Can |
|---|---|---|
| Participant | Sign-up creates a roster profile (or claims one with a personal code) | See own scores and history, set own goals, edit own profile |
| Church / business admin | Program admin grants it (Admin > Users), per church | See and edit their church's roster, see its scoreboard, set the church-wide goal, set goals for members, manage join code and co-admins |
| Program admin | Created with `npm run create-admin` or `ADMIN_EMAIL`/`ADMIN_PASSWORD` env, then toggled in Admin > Users | Everything, plus range-day score entry, imports, courses, settings, billing |

Visibility of the *whole-team* board is a setting: `private` (default), `members`, or `public`. SC CWP expiry dates are only ever shown to the person, their church admins, and program admins.

## The board
`results` holds every attempt; the board shows the **best per person per course**. Cell colours mirror the posted sheet: yellow = perfect, green = qualified. In the photo the green cells were not a pure time threshold, so qualification is: explicit `qualified` flag on a run if set, otherwise the course's thresholds (Admin > Courses), otherwise no colour. Colour is always paired with a symbol (star/check) for colour-blind readers and B/W printing.

Course kinds: `time` (lower is better), `pair` (on target / A-zone, higher is better), `check` (done).

## PractiScore
PractiScore has **no public API** and the linked repo (`jglover/practiscore-match-manager`, last touched 2016, no licence) is a standalone match manager, not an SDK, so we did not vendor it. It did document the file format, which is what we use:

- A `.psc` export is a ZIP with `match_def.json` (competitors, stages) and `match_scores.json` (per stage: `shtr`, `str[]` string times, `proc`, `dnf`).
- Admin > Import reads that file, sums string times, counts procedurals, maps each stage to a course (auto-guessed from the stage name, editable), matches shooters to the roster by email then name, previews everything, and imports idempotently (`results.source_ref` is unique per match/stage/shooter).
- A results CSV with the same columns as the clipboard sheet is also accepted.

Not done / needs a real file to confirm: PractiScore's penalty fields (`pens`, `apen`) are ignored; points down are not in the file, so imported runs have points_down = 0. Exports from newer PractiScore versions have not been tried. The first real import should be eyeballed in the preview.

Ideas for later: scheduled pulls from clubs.practiscore.com (needs a login flow and their terms), live device polling (the old repo did this on the same LAN).

## Offline
Range-day saves go to a queue in the tablet's localStorage if the network drops, carry a client-generated id (server-side idempotent), and sync automatically on reconnect. Known gap: the app shell itself isn't cached by a service worker yet, so a tablet that is *already* offline can't open the page fresh. Open it before leaving Wi-Fi coverage.

## Billing (not charging yet; see docs/BILLING.md)
`billing_accounts` already exists (owner = church *or* person, plan, status, seat limit, provider ids) and every "add a person" path (sign-up with a join code, church admin add, admin add, roster import) goes through `billing.canAddPeople()`. Turning billing on later is a change in one place plus a payment provider.
