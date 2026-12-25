# 0096 — A stop can be taken back

**Status:** Accepted
**Date:** 2026-12-25
**Topics:** vinyl, Android, undo
**Contributors:** Markus (Angre stays on the stopped side's card until the side would have ended)
+ Claude (agent decisions: the route, the statuses, the `finished` flag)

**Affects:** `src/lib/vinyl-side-store.ts`, `src/lib/vinyl-app.ts`, `src/rest/vinyl-app.ts`
**Extends:** [0087](0087-stopping-flipping-and-finished-sides.md), [0094](0094-the-b-sida-app-has-routes-and-a-key-of-its-own.md)

## Context

In B-sida, Stopp sits beside the button for the next side. A wrong start could be undone; a wrong
stop dropped the rest of the side for good. The app also offered side A of a record that had just
been played to the end as the likeliest next tap, because `next_side` starts over after the last.

## Decision

- **`POST /vinyl/app/sides/resume` takes a `play_id` and puts back what the stop cut**, using the
  `cut_at` and `uncut_duration_s` that 0094 already leaves on the rows. The times are the first
  ones: the needle never left the record.
- **It works until the side would have ended by itself**, and never when another side has been
  started since. Both answer `resume_too_late`. A play with nothing cut answers `not_stopped`.
- **The shelf says `finished`** when the last side played is the record's last. `next_side` still
  starts over, so an older app shows what it did before.

Starting the side again with its old start time was rejected: tracks already sent would go twice.

## Consequences

- A track shortened by the stop may be sent before the stop is taken back. It stays sent, short.
- There is no MCP tool for this. In chat, a mistaken stop is rare and the app is at hand.
