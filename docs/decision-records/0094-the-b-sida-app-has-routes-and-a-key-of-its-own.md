# 0094 — The B-sida app has routes and a key of its own

**Status:** Accepted
**Date:** 2026-12-25
**Topics:** vinyl, Android, auth, undo
**Contributors:** Markus (asked for a native Android app for one user, a tap on the side to start it,
and nynorsk) + Claude (agent decisions: the routes, the key, undo by the cut's time, the name)

**Affects:** `src/rest/vinyl-app.ts`, `src/lib/vinyl-app.ts`, `src/lib/vinyl-side-store.ts`,
`vinyl_side_queue`, `src/config.ts`
**Extends:** [0087](0087-stopping-flipping-and-finished-sides.md), [0088](0088-the-phone-page-is-a-private-admin-page.md), [0093](0093-skiff-has-an-endpoint-of-its-own.md)

## Context

The phone page (0088) sits behind the admin login, which lasts 24 hours, and gives a flip as much
work as a new record. 24 of the 40 sides started from the phone from 12 to 25 December were flips.
B-sida is an Android app for the same job. It needs the shelf, what is on now, start, stop and undo.

## Decision

- **`/vinyl/app` holds everything the app calls**: `GET /shelf`, `GET /now`, `POST /sides`,
  `POST /sides/stop` and `POST /sides/undo`. Start and stop are the MCP tools' own functions.
- **`VINYL_APP_KEY` opens these routes and nothing else**, and no other key opens them. A lost phone
  costs one key. A value shared with another key counts as none, as for Skiff.
- **The bot decides which side comes next.** The app shows `next_side` and never works it out.
- **Undo works until the first track has ended.** From then on the worker may send it, and Last.fm
  has no undo. It deletes the play and puts back the tracks of the side the wrong tap cut.
- **A cut leaves its time and the old length on the row** (`cut_at`, `uncut_duration_s`). A start
  cuts the running side exactly where the new one starts, so the undone play's `started_at` finds
  the rows. A side stopped by hand at another time stays stopped.

Reusing `VINYL_LOG_KEY` was rejected: the NFC link holds it, so revoking the phone would break the
stickers. Keeping undo state on the phone was rejected: it is lost with the app's data, and the
worker can close the cut side in the meantime.

## Consequences

- A cut track that was long enough to count may be sent before the undo. It stays sent, shortened.
- `barcode` is in the shelf answer and null until Tekaren sends it. The scan step needs that.
- `vinyl-side-undo.db.test.ts` checks the SQL against a real Postgres, and is skipped without
  `SKIFF_TEST_DATABASE_URL`. Run it when changing the cut or the undo.
