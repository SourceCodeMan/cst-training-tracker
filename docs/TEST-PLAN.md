# Test plan: regression and user testing

## 1. Automated regression (`npm test`, runs in CI on every push)

| Layer | Where | What it protects |
|---|---|---|
| Unit | `tests/unit` | Scoring math (final = raw + 3s/procedural + 1s/point down), best-of selection, qualified/perfect colouring, goal logic, sorting (blanks last), CWP expiry status, CSV and `.psc` parsing (incl. PractiScore date formats), name matching, **database upgrades from every older schema version keep data**, backup script |
| API | `tests/api` | Sign-up/login/sessions, rate limiting, CSRF rules, **the full permission matrix** (participant vs organization admin vs admin vs anonymous), board visibility modes, permit-date privacy, imports (idempotent), merge, billing seat limits, feedback, range-officer role, reset links (single use, expiry), join by code, account deletion, seasons, purge of expired sessions |
| End-to-end | `tests/e2e` | Real Chromium at iPad size (landscape + portrait, touch): sign-up, range-day entry, **offline queue and auto-sync**, board sorting/filtering, organization goals, admin tabs, imports, XSS, touch-target size (>= 44px), no horizontal page scroll, TV mode, service-worker offline banner |
| Accessibility | `tests/e2e/a11y.test.js` | axe-core scan of every screen as each role; fails on any serious/critical issue (contrast, labels, names) |
| End-user journeys | `tests/e2e/journeys.test.js` | 8 persona stories (range officer on range day, new shooter, organization leader, program admin, forgotten password, TV in the lobby…). Each step is a captioned screenshot; `npm run test:uat` builds `test-results/uat-report.html` |

Rules of thumb:
- **Every bug gets a test first.** Several tests in the suite exist because of a bug found while building (e.g. login limiter counting successes, stale view swallowing the sync callback).
- If you change *who can see or edit what*, `tests/api/access.test.js` must change in the same commit.
- After `npm run test:uat`, open `test-results/uat-report.html`: it reads like a storyboard of each persona's visit. Skim it before a release; in CI it's under the run's **Artifacts** as `uat-report`.
- `SHOTS_DIR=./shots npm run test:e2e` saves screenshots of the key screens so layout regressions can be eyeballed.
- If you change the database schema, add a migration (never edit an old one); `tests/unit/migrations.test.js` checks upgrades automatically.
- Run against a real tablet before each range day (section 2). Emulation does not catch glare, gloves, or a flaky range Wi-Fi.

## 2. User testing script (30 minutes, one tablet, 3 volunteers)

Set up: `npm run seed:demo`, start the server with `DATA_DIR=./data-demo`, put the tablet on the same Wi-Fi as the laptop running it. Logins use password `demo-password`.
Watch, don't help. Note where they hesitate. Anything that takes more than 10 seconds without guidance is a bug.

**A. Range Officer (use `admin@example.test`)** Log 5 runs back-to-back, with a late arrival who isn't on the roster.
- [ ] Can they find a shooter in under 5 seconds?
- [ ] Can they enter raw time, procedurals and points down one-handed?
- [ ] Is the final score obviously correct against the clipboard sheet?
- [ ] Turn Wi-Fi off for 2 runs, then back on: do they notice, and do the entries arrive?
- [ ] Fix a typo (Edit) and delete a mistaken run.

**B. Participant (new account, with a join code)**
- [ ] Sign up without help. Where did they get stuck?
- [ ] After the range officer logs a run, can they find their score? Can they say what their best A2 is?
- [ ] Set a goal. Do they understand "4.50s to go"?

**C. Organization leader (`church@example.test`)**
- [ ] Find their people's scores. Is it clear who is qualified / who isn't there yet?
- [ ] Set an organization goal for A2 and say how many people are meeting it.
- [ ] Add a new person and hand them their personal code.

**D. Program admin**
- [ ] Import a roster CSV and a PractiScore `.psc` file from a real match. Do names match? Do the stage to course mappings make sense?
- [ ] Change who can see the full board. Confirm with a participant login.

Use the in-app **Feedback** button during the session; admins read it under Admin > Activity & feedback.

## 3. Before every release
1. `npm test` is green and the UAT report looks right.
2. `npm run backup` on the server (the schema migrates forward only).
3. Walk script A on a real tablet in portrait and landscape.
4. Check the Print view of the Team Board (browser print preview, landscape): it should look like the posted sheet.
