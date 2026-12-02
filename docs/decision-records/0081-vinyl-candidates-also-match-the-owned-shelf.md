# 0081 — vinyl candidates also match the records on the shelf

**Status:** Accepted
**Date:** 2026-12-02
**Topics:** scrobbles, vinyl, admin, tekaren
**Contributors:** Markus (asked for singles to be findable, and chose matching against what
he owns in Tekaren over a plain track search or a looser album rule) + Claude (the matching
rules, the read-only key, the cache and the free search)
**Amends:** [0080](0080-vinyl-candidates-are-album-runs-a-person-confirms.md) (its rejected
"check against the Tekaren tracklist" is now taken up, as an addition rather than a filter)

**Affects:** `src/lib/vinyl-candidates.ts`, `src/lib/tekaren.ts`, `src/config.ts`,
`src/mcp/tools/vinyl-plays.ts`, `src/mcp/server.ts`, `src/admin/` (Vinyl tab)

## Context

ADR 0080 finds plays as album runs of at least five tracks. A 7" single is one or two
tracks, so a played single never showed up. Lowering the minimum would list every song
streamed on its own. What sets a single play apart is that Markus owns the record, and
Tekaren knows what he owns, with tracklists.

## Decision

1. **The finder reads the owned records from Tekaren** (`GET /api/records/owned`,
   Tekaren ADR 0067) with a read-only key, `TEKAREN_READ_KEY`, at `TEKAREN_BASE_URL`.
   Kept for five minutes; a failed read keeps the last good shelf, and with none the
   finder works as before and says why.
2. **`findOwnedRuns`** cuts scrobbles into runs of one owned record, of any length. A
   scrobble belongs to a record when the artist matches (a featured credit counts) and the
   track is on its tracklist; a record with no tracklist matches on its album name. Titles
   match without case, accents, curly quotes, "(feat. …)" or remaster tags. When a song is
   on two records, the one titled like the scrobbled album wins, then the one already
   playing, then the shortest, since a lone song is most often the single. Runs end by the
   ADR 0080 rules.
3. **Album runs keep coming first.** An album run of an owned record carries its copy id;
   an owned run overlapping an album run of the same copy is dropped as the same play.
4. **A free search** (`q`, artist or track) lists matching scrobbles cut into listening
   sessions, for what no rule catches, such as a single not in Tekaren yet.
5. **Every candidate says how it was found** (`kind`: `album_run`, `owned_record`,
   `search`) and which copy (`tekaren_record_copy_id`), and «Merk som vinyl» logs that id.

## Consequences

- Deploying needs the same key in Tekaren's `RECORDS_READ_KEY` and here.
- Streaming a song from a record he owns is still a candidate. It is a suggestion.
