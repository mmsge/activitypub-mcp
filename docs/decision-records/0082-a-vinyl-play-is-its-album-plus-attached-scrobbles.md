# 0082 — a vinyl play is its album's scrobbles, plus attached ones, minus excluded ones

**Status:** Accepted
**Date:** 2026-12-07
**Topics:** scrobbles, vinyl, admin, tekaren
**Contributors:** Markus (asked and answered: wrote the user story, with its acceptance
criteria and edge cases, and chose to build both the Tekaren and the archive side) + Claude
(agent decisions: the table shape and snapshot, the ten-minute continuation rule, version
detection, and the "(Remastered)" fix to `matchKey`)
**Amends:** [0079](0079-a-vinyl-play-is-a-row-beside-the-scrobbles.md) (how
`scrobble_count` is computed)

**Affects:** `src/lib/vinyl-play-tracks.ts`, `src/lib/vinyl-play-store.ts`,
`src/lib/vinyl-candidates.ts`, `src/mcp/tools/vinyl-plays.ts`, `src/admin/` (Vinyl tab),
`drizzle/0052_vinyl_play_scrobbles.sql`

## Context

ADR 0079 counted a play's scrobbles as its album's scrobbles inside its window, matched on
the album name only. Any track Last.fm tags with another album, or none, drops out even
when it sits inside the window. On 7 December 2026 two plays counted short: the B side of
Olivia Rodrigo's 7" was scrobbled with no album (1 of 2), and "Santa Tell Me" on Ariana
Grande's *Christmas & Chill* LP was scrobbled under its own single (6 of 7).

## Decision

1. **`vinyl_play_scrobbles`** holds, per play and scrobble, `attached` (part of the play
   whatever its album tag) or `excluded` (an album-rule scrobble that was not, like a
   stream inside the window). The scrobbles are never edited, as 0079 promised.
2. **A scrobble belongs to one play at most.** A partial unique index on attached rows,
   and a check against other plays' album rule before writing, so a clash names the play
   that has it and changes nothing.
3. **No foreign key to `scrobbles`, and a snapshot** (time, track, artist, album) on each
   row. A scrobble that leaves the archive shows as "ikkje i arkivet" rather than failing.
   Deleting a play cascades to its rows.
4. **`scrobble_count` = album rule + attached − excluded**, with a double scrobble of the
   same track within a minute counted once, so it counts plays, not rows.
5. **Suggestions come from the Tekaren tracklist** (the same owned read and five-minute
   cache as 0081; no new key). A scrobble near the play whose title and artist match a
   track on the record (0081 rules) and is not yet in the play is suggested, whatever its
   album tag. One side only when the play is one side and the tracklist has side letters.
6. **Inside or nearby.** A suggestion inside the play's span, or chained to it by tracks
   no more than ten minutes apart, is the play going on and goes in «Legg til alle». One
   further out (up to 30 minutes) is "like ved", for a person to decide, since a stream of
   the same song looks the same. Outside the span, a track the play already heard is the
   record starting over (0080) and is not suggested.
7. **Another version** (live, acoustic, remix, a "version" tag) is suggested but flagged
   and left out of «Legg til alle». A different recording is a person's call.
8. **Attaching after the end extends `ended_at`**, so the window spans every track.
9. **«Merk som vinyl»** on an album or shelf run with a copy id attaches the suggestions
   inside the run's span and opens the new play.
10. **`include_scrobbles`** on `get_vinyl_plays` and the REST read is opt-in, so the
    default answer keeps its shape and msge.no keeps showing dates only.

## Consequences

- A play's count can change when someone attaches or excludes, and also, slightly, for
  plays that had a double scrobble, which 0079 counted twice.
- A re-log with a new `started_at` is a new row (the 0079 upsert key), and attachments
  stay on the old one. Left open in the user story.
- The ten-minute continuation and the 30-minute window are guesses from two plays. A long
  pause between sides lands as "like ved" and needs a tap.
- Attaching and suggesting from MCP is not built; the admin comes first.

## Alternatives considered

- **Re-tag the scrobble's album.** Rejected: `scrobbles` mirrors Last.fm (ADR 0030).
- **Match on track title alone, no album rule.** Rejected: it would change every existing
  play's count and still need exclusions for streams.
- **Accept every nearby match automatically.** Rejected: a stream of the song 20 minutes
  later looks exactly like the next track.
