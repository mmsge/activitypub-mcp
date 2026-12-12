# 0089 — a compilation side takes its artists from the archive

**Status:** Accepted
**Date:** 2026-12-12
**Topics:** scrobbles, vinyl, lastfm, write-path
**Contributors:** Markus (asked for it, and decided a track the archive cannot place is asked
about before the side starts, never skipped) + Claude (agent decisions: the album guard, most
played then most recent spelling, «Various Artists» as the album artist, the phone form)

**Affects:** `src/lib/vinyl-side.ts`, `src/lib/vinyl-side-store.ts`, `src/mcp/tools/vinyl-side.ts`,
`src/lib/lastfm-write.ts`, `src/jobs/vinyl-side-queue.ts`, `src/admin/router.tsx`,
`src/admin/plate-admin.ts`, `src/admin/views/plate.tsx`, `drizzle/0054_vinyl_side_album_artist.sql`
**Amends:** [0086](0086-a-vinyl-side-is-scrobbled-by-saying-so.md)

## Context

0086 scrobbles every track of a side under the record's artist, and refused a record credited
to «Various Artists» (`no_artist`). La La Land is one: a soundtrack Last.fm files track by
track under each performer. Tekaren's tracklists hold number, title and length, no artist.

## Decision

1. **Each track's artist comes from the archive.** On a compilation, the scrobbles of the same
   track title on the record's own album (album and title compared through `matchKey`, as the
   shelf does in 0084) name the artist. The most played spelling wins, then the most recent.
   It is Last.fm's own spelling, so the play joins the track's earlier ones and the duplicate
   check keeps working.
2. **Only the record's album counts.** On a title alone any artist's song of that name would
   match: the same guard as 0084.
3. **A track the archive cannot place is a question, never a guess and never a skip.** The
   start answers `needs_artists` with the unplaced tracks and the placed ones, and writes
   nothing. `track_artists` (position and artist) answers it, for that play only, since
   Tekaren has nowhere to keep an artist per track. The phone page asks with one field per
   unplaced track. A preview asks too.
4. **The album artist is the sleeve's credit.** `albumArtist` goes with each scrobble and Now
   Playing, kept in `vinyl_side_queue.album_artist`, so the plays land on the soundtrack and
   not on each performer's single. The vinyl play itself is logged under the sleeve's credit.
5. **A record with one artist is untouched**, and the archive is not read for it.

## Consequences

- The archive read is a case-folded scan of `scrobbles`, made once per compilation start and
  never on the worker's tick.
- A compilation never streamed has every track asked about once per play. Saving artists
  per track in Tekaren would end that, and is not done here.
