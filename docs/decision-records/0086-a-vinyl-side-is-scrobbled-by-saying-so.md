# 0086 — a vinyl side is scrobbled by saying so

**Status:** Accepted
**Date:** 2026-12-12
**Topics:** scrobbles, vinyl, lastfm, tekaren, write-path
**Contributors:** Markus (asked and answered: "started side A of Florescence" in chat
scrobbles the side with correct timestamps and logs the play as vinyl; chose the defaults
for each open question in the plan: send each track as it ends with Now Playing, "this"
means the record named last within two hours, ask once for an unknown split and save it,
skip a track Last.fm already has within five minutes, the phone page on the bot admin)
+ Claude (agent decisions: one route for every way in, the queue table and its statuses,
the 20 second arm lead, the length order, the double-LP rule for proposals)

**Affects:** `src/mcp/tools/vinyl-side.ts`, `src/lib/vinyl-side.ts`,
`src/lib/vinyl-side-store.ts`, `src/jobs/vinyl-side-queue.ts`, `src/jobs/scheduler.ts`,
`src/rest/vinyl-log.ts`, `src/lib/fetch-lastfm.ts`, `src/db/schema.ts`,
`drizzle/0053_vinyl_side_queue.sql`, `src/mcp/server.ts`
**Builds on:** [0079](0079-a-vinyl-play-is-a-row-beside-the-scrobbles.md),
[0085](0085-the-bot-scrobbles-to-lastfm.md), Tekaren ADR 0074

## Context

A vinyl play was logged afterwards from the scrobbles (0080) or by a sticker tap (0079), and
the scrobbles themselves came from Finale on the phone. Markus wants to say "started side A
of Florescence" and have the side's tracks reach Last.fm at the times they actually play,
with the play logged as vinyl, and nothing else to tap.

## Decision

1. **One call does the work:** `startVinylSide`, exposed as the MCP tool `start_vinyl_side`
   and as `POST /vinyl/sides` (same `VINYL_LOG_KEY` as `/vinyl/plays`). Chat, the phone page
   and later the stickers all go through it.
2. **The record comes from the Tekaren shelf**, read fresh (the five-minute cache is skipped,
   so a split saved a moment ago counts). An exact title wins; otherwise every record whose
   words match. Two or more is `ambiguous`, never a pick. With no title, the record of the
   last side started from chat or the phone within two hours.
3. **The side's tracks come from the printed numbers** (`A1`, `B3`; Tekaren ADR 0074). The
   plan's second rung, reading a pinned MusicBrainz pressing the bot does not have yet, folds
   into the first: Tekaren stores a pinned pressing's own numbered tracklist when it pins it.
   With no split, the answer is `needs_split` with a proposal cut by running time (two sides,
   four only when every length is known and the record runs over 55 minutes) and the sleeve
   lines Tekaren's `set_record_tracks` takes. Nothing is logged until Markus confirms; the
   saved split makes the next play instant. `track_positions` starts at once without saving.
4. **Timestamps:** the side starts at the moment it is said, minus 20 seconds for the arm, or
   at `minutes_ago` / `started_at`, never in the future and at most three hours back. Each
   track starts at the side's start plus the lengths before it; gaps are ignored. A length is
   Tekaren's, else Last.fm `track.getInfo`, else 3:30, and the answer counts the fallbacks.
5. **A queue, sent as tracks end.** `vinyl_side_queue` holds one row per track. Every 30
   seconds the worker sends tracks whose end has passed in one `track.scrobble` (≤50), sets
   the track playing now as Now Playing once, and fills the play's `ended_at` (the start of
   its last track, as 0079 defines it) when its queue is empty. Last.fm ignores a stamp it
   thinks is still playing, so a whole side cannot go at the needle drop.
6. **A track Last.fm already has is skipped.** Before sending, the archive's own `scrobbles`
   are checked for the same artist and track within five minutes of the stamp, the Finale
   habit. That row becomes `duplicate`.
7. **Failures:** "too new" and `temporary` failures retry, up to 120 attempts (an hour); an
   `auth` failure retries too and pushes one ntfy saying the session key needs minting.
   Other refusals are `ignored` with Last.fm's code. Deleting the play deletes its queue.
8. **The play is logged at once** with `source` `chat` or `phone` (both new), `side` and the
   copy id. Its times stay where vinyl play times already are: in the authenticated API and
   the admin, never on a public page.

## Consequences

- After this, the chat flow works end to end. Stopping a side, flipping early and "just
  finished side A" are the next step.
- A compilation ("Various Artists") is refused with `no_artist`: Tekaren has no per-track
  artist to scrobble under.
- The scrobbles the bot sends arrive in the archive through the ordinary sync, like Finale's.
