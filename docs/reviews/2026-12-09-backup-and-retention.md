# Review findings: backup integrity and archive retention

Snapshot: `b05ebdbc4ed788e33ee03ef0e0df8aa663204a11` (published main). Static review only. No fixes, executable tests, migrations, or operational changes.

## High: a backup can succeed when its source database is missing

[Backup script, lines 8–16](https://github.com/SourceCodeMan/cst-training-tracker/blob/b05ebdbc4ed788e33ee03ef0e0df8aa663204a11/scripts/backup.js#L8-L16) opens the source using a writable SQLite connection that creates a file if it is missing. If the selected data directory exists but does not contain the app database, a typo or missed volume mount can therefore produce both a new empty source and a valid-looking empty backup. The command then prints that the backup was written. [The current backup test](https://github.com/SourceCodeMan/cst-training-tracker/blob/b05ebdbc4ed788e33ee03ef0e0df8aa663204a11/tests/unit/backup.test.js#L10-L18) only covers an already-populated source. Acceptance criterion: a missing source must fail clearly and must not create either a new source database or a claimed backup.

## High: archiving a person can provide less than five years of retention

[The documented policy](https://github.com/SourceCodeMan/cst-training-tracker/blob/b05ebdbc4ed788e33ee03ef0e0df8aa663204a11/README.md#L54-L56) keeps each archived record for five years. [The purge](https://github.com/SourceCodeMan/cst-training-tracker/blob/b05ebdbc4ed788e33ee03ef0e0df8aa663204a11/src/retention.js#L10-L18) first applies the individual timestamp, then deletes every inactive person attached to an expired organization without checking the person's archive timestamp. Organization archiving [sets only the organization date](https://github.com/SourceCodeMan/cst-training-tracker/blob/b05ebdbc4ed788e33ee03ef0e0df8aa663204a11/src/routes/admin.js#L190-L205); the two dates can differ. An older organization can therefore cause an independently archived member and their history to be removed before that member's own deadline. Acceptance criterion: verify differing archive dates and preserve each member's documented minimum retention.

## Evidence limits

Traced the commands, database operations, documented behavior, and adjacent test coverage. Did not run against the checkout or open any app database. Dependencies and performance were not independently benchmarked.
