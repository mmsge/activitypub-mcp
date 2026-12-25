# 0095 — A record played once is remembered, off the shelf

**Status:** Accepted
**Date:** 2026-12-25
**Topics:** vinyl, Android, identity, statistics
**Contributors:** Markus (an unknown sleeve offers to add the record or play it once, adding asks
for nothing, the next scan opens the sides at once, and a one-off play counts in the statistics,
marked as not owned) + Claude (agent decisions: the table, the negative id, the split saved here)

**Affects:** `vinyl_loose_records`, `vinyl_plays.loose_record_id`, `src/lib/vinyl-loose.ts`,
`src/rest/vinyl-app.ts`, `start_vinyl_side`, `get_vinyl_plays`, `src/lib/tekaren.ts`
**Extends:** [0086](0086-a-vinyl-side-is-scrobbled-by-saying-so.md), [0094](0094-the-b-sida-app-has-routes-and-a-key-of-its-own.md)

## Context

B-sida scans a sleeve and finds the record on the Tekaren shelf. A borrowed record, or one Markus
has not added yet, stopped there: a side could only be started from the shelf.

## Decision

- **Tekaren looks the record up and adds it; the bot passes it on** (its ADR 0077), under
  `TEKAREN_PHONE_KEY`. The app holds one key, for the bot, and the lookup writes nothing.
- **A record played once gets a row in `vinyl_loose_records`**: its names, cover, tracks and
  barcode, and what Tekaren wants back to add it. The next scan needs no lookup.
- **Outside the database it is a record with a negative id.** Tekaren's ids are positive, so the
  sign says which list a record is from, and starting, flipping, stopping and undoing work as they
  are. The play stores `loose_record_id` and leaves `tekaren_record_copy_id` null.
- **`/shelf` lists them under `loose`**, never among `records`: they are not on the shelf.
- **`get_vinyl_plays` marks the play with `not_owned`**, so msge.no can count it and say so. The
  shelf's totals already count it.
- **Adding it later makes its plays plays of the copy.** The row stays, pointing at the copy, for a
  phone that still holds the old id.
- **A split the owner confirms is saved**, here or in Tekaren, so it is asked once per record.

A second kind of record all through the start was rejected: every step would ask which kind it had,
for the same tracks. Storing the negative id on the play was rejected: msge.no reads that field.

## Consequences

- A record nobody has a tracklist for cannot be played once. Its sides have nothing to scrobble.
- `vinyl-app-loose.db.test.ts` follows a record from the scan to the shelf against a real Postgres,
  and is skipped without `SKIFF_TEST_DATABASE_URL`.
