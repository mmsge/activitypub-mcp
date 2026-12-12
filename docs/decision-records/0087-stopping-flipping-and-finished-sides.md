# 0087 — stopping, flipping and a side said after the fact

**Status:** Accepted
**Date:** 2026-12-12
**Topics:** scrobbles, vinyl, lastfm, write-path
**Contributors:** Markus (asked and answered: "stop" drops the rest of the queue, flipping
early or starting side B cuts side A at that moment, and "just finished side A" sends
everything at once stamped backwards from now) + Claude (agent decisions: Last.fm's half
or four minutes rule for the track cut mid-play, the two-minute double-tap guard, a
finished side that was already going out is only cut, the `already_over` answer)

**Affects:** `src/mcp/tools/vinyl-side.ts`, `src/lib/vinyl-side.ts`,
`src/lib/vinyl-side-store.ts`, `src/rest/vinyl-log.ts`, `src/mcp/server.ts`
**Extends:** [0086](0086-a-vinyl-side-is-scrobbled-by-saying-so.md)

## Context

0086 starts a side and lets it run to the end of its tracklist. Records do not always: the
needle comes up, a side is flipped before its last track, or Markus only says so once the
side is over.

## Decision

1. **One turntable, one side.** The side still going out is the latest play with tracks
   still queued. `stop_vinyl_side` (and `POST /vinyl/sides/stop`) and a new start both act
   on that one.
2. **A cut at a moment:** tracks not started by then are dropped; tracks already over still
   go out; the track playing then is kept, shortened to what played so it goes out at once,
   if it played half its length or four minutes (Last.fm's own rule for a scrobble), and is
   dropped otherwise.
3. **Starting a side cuts the running one where the new one starts.** That is the flip. The
   answer says what was kept and dropped (`cut_previous`).
4. **The same side started again within two minutes is a double tap**, answered
   `already_started` with nothing changed. Without it a second tap on the phone page would
   drop the first play's tracks and log a second play of the same side.
5. **`finished: true` is a side said after the fact.** Its tracks are stamped backwards from
   now (or `finished_minutes_ago`), so every one is due and goes out on the next tick. If
   that very side was still going out, it is only cut there (`finished`), since queueing it
   again would scrobble it twice.
6. **A stop never deletes the play.** A side lifted after one track was still a play. A play
   logged by mistake is `delete_vinyl_play`, which takes its queue with it.

## Consequences

- A cut is a `dropped` status or a shorter `duration_s` on queue rows still `queued`; a row
  already sent is never touched.
- A stop with nothing left to cut answers `already_over` rather than claiming it stopped.
