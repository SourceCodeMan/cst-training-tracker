# Review finding: webhook retries can skip a failed billing update

Snapshot: `b05ebdbc4ed788e33ee03ef0e0df8aa663204a11` (published main). Static review only. No fixes, provider calls, charges, or operational changes.

## High before enabling billing: delivery is recorded before the update succeeds

[The webhook handler](https://github.com/SourceCodeMan/cst-training-tracker/blob/b05ebdbc4ed788e33ee03ef0e0df8aa663204a11/src/routes/billing.js#L9-L20) inserts an event ID in the deduplication table before applying the billing account update, with no transaction covering both operations. If the handler stops or the account update fails after the insert, a provider retry finds the ID and returns success as a duplicate without retrying the update. A church can remain on the wrong subscription status or plan despite successful redelivery.

[Existing tests](https://github.com/SourceCodeMan/cst-training-tracker/blob/b05ebdbc4ed788e33ee03ef0e0df8aa663204a11/tests/api/stripe.test.js#L79-L99) cover repeating a successful event and ordinary state changes, not a failed first application. Acceptance criterion: in an isolated test, a first failed update leaves the event eligible for retry; a successful retry updates the account exactly once, and subsequent repeats remain harmless.

This is a code-path finding, not evidence of lost real payments. No provider or production checks were performed.
