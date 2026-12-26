# 0097 — A play can be corrected afterwards

**Status:** Accepted
**Date:** 2026-12-26
**Topics:** vinyl, Android, scrobbles, lastfm
**Contributors:** Markus (a wrong play is deleted and logged anew, not edited; a forgotten one goes
to Last.fm when it is new enough and is only logged when it is older; the sides are ticked) +
Claude (agent decisions: the routes, the flip, the overlap rule, reading late scrobbles)

**Affects:** `src/rest/vinyl-app.ts`, `src/lib/vinyl-history.ts`, `src/mcp/tools/vinyl-past.ts`,
`src/mcp/tools/vinyl-side.ts`, `src/jobs/sync-scrobbles.ts`, `docs/openapi.yaml`
**Extends:** [0086](0086-a-vinyl-side-is-scrobbled-by-saying-so.md), [0094](0094-the-b-sida-app-has-routes-and-a-key-of-its-own.md)
**Amends:** [0056](0056-two-counters-meet-and-the-instant-is-the-key.md)

## Context

A side could be undone until its first track had ended, and started at most three hours late. After
that a wrong or forgotten play could only be put right in chat.

## Decision

- **`GET /vinyl/app/plays`** gives the last 100 plays with the record each is of and how many of its
  tracks Last.fm has.
- **`POST /vinyl/app/plays/delete`** deletes one. While its first track is on it is undone instead,
  so the side it cut goes on. Last.fm's API has no way to remove a scrobble, so the answer says how
  many tracks stay there and links to that day in the owner's library, where it is done by hand.
- **`POST /vinyl/app/plays`** logs a record played earlier: the sides given, or all of them, from
  when the first one started, with two minutes for each flip. Every side is planned before any is
  written. It uses `start_vinyl_side` with `past`, which lifts the three hours and leaves the side
  that is on now alone.
- **A play may not lie over another**, since there is one turntable. Three minutes is let through,
  because times are remembered and flips are guessed. The same request again changes nothing.
- **Older than two weeks is logged only.** Last.fm ignores such tracks.
- **A play is not edited.** The log would then disagree with what Last.fm was sent.

### Late scrobbles

The sync asks for scrobbles newer than the newest it has, so a track sent for yesterday never came
back into the archive. The sync now also asks for the times in the queue that were sent in the last
six hours and that the archive lacks. 0056 relies on scrobbles never arriving behind the convergence
watcher's watermark. They now can, so the insert clears the watermark, and the watcher starts from
zero as it does after a trip import.

## Consequences

- A wrong play leaves its tracks on Last.fm and in the archive until they are removed by hand, and
  the archive never prunes.
- Logging the same side again at another time sends its tracks twice, unless it is within the five
  minutes in which 0086 sees a double.
