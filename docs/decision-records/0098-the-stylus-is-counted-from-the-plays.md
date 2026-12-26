# 0098 — The stylus is counted from the plays

**Status:** Accepted
**Date:** 2026-12-26
**Topics:** vinyl, Android
**Contributors:** Markus (the player and its stylus were new when the log began, so every play
counts; a line and a notification in the app at a limit; it lives in the app's settings) + Claude
(agent decisions: nothing stored but the change, how an unknown length is counted)

**Affects:** `src/lib/vinyl-stylus.ts`, `src/rest/vinyl-app.ts`, `src/db/schema.ts`,
`drizzle/0057_vinyl_styli.sql`, `docs/openapi.yaml`
**Extends:** [0094](0094-the-b-sida-app-has-routes-and-a-key-of-its-own.md)

## Context

A worn stylus damages records, and wear is judged by hours played. The log already knows every play.

## Decision

- **Only the change of a stylus is stored**, as a date in `vinyl_styli`. The hours are added up from
  `vinyl_plays` each time, so a play that is deleted or logged afterwards (0097) is right at once.
- **No row means the stylus that came with the player.** Every play counts for it.
- **How long a play lasted** is the end of its last track that was not cut, from the queue. A side that
  is on counts up to now. A play found in the scrobbles only knows when its last track started, so it
  gets 3:30 more, the length 0086 uses for an unknown track. One without an end counts 20 minutes a side.
- **`GET /vinyl/app/shelf` carries it**, so the app needs no extra call.
- **`POST /vinyl/app/stylus`** registers a new one, never before the one that is on.
  **`POST /vinyl/app/stylus/delete`** takes a wrong change back.
- **The limit is the phone's**, since only the phone warns.

## Consequences

- The number is approximate, and a play nobody logged is not in it.
