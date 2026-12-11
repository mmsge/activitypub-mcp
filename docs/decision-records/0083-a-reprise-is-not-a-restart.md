# 0083: a reprise is not a restart, and candidates can be merged into one play

**Status:** Accepted
**Date:** 2026-12-11
**Topics:** scrobbles, vinyl, admin
**Contributors:** Markus (asked and answered: reported the split, chose "only a repeat of one
of the first tracks is a restart", and chose tick boxes for merging) + Claude (agent
decisions: three tracks as the window, and how a merge treats plays already logged)
**Amends:** [0080](0080-vinyl-candidates-are-album-runs-a-person-confirms.md) (when a run
ends), [0081](0081-vinyl-candidates-also-match-the-owned-shelf.md)

**Affects:** `src/lib/vinyl-candidates.ts`, `src/lib/vinyl-play-store.ts`,
`src/mcp/tools/vinyl-plays.ts`, `src/admin/vinyl-admin.ts`, `src/admin/router.tsx`,
`src/admin/views/media-tabs.tsx`

## Context

On 11 December 2026 *La La Land (Original Motion Picture Soundtrack)* was played once and
listed as two candidates, 8 and 7 tracks, two minutes apart. The album holds two tracks
titled "City of Stars" (Ryan Gosling alone, then the duet). Every finder ended a run when a
track already in it came back, compared on the title alone, so the duet read as the record
starting over. Soundtracks and cast albums carry reprises like this often.

## Decision

1. **A repeat is a restart only when it is one of the run's first `RESTART_TRACKS` (3)
   tracks.** Starting a record over puts the needle back at the start. A repeat further in
   stays in the run. Applies to album runs, owned-record runs and search runs alike.
2. Three rather than one, so a restart that skips a track or two still splits.
3. **Candidates can be merged by hand.** No rule catches every split: a track Last.fm files
   under its own single ends an album run too. Each candidate on the finder has a tick box;
   «Slå saman til éi avspeling» logs one play from the first start to the last end.
4. **Only one album, and at most one Tekaren copy.** The album rule counts on the album
   name, so a play cannot be two of them. Ticking two copies is refused, not guessed.
5. **A merge is a log, so it is an upsert.** A play already logged at the earliest start is
   extended in place and keeps its id, note and source. Any other play logged for a ticked
   run is folded in, in the same transaction: its attached scrobbles move over where they
   fall outside the merged album rule, its exclusions where they fall inside it, and the
   play is deleted. Nothing is lost that still means something.
6. **A candidate inside a logged play's span shows as logged**, not only one near its start.
   Otherwise the later half still offers «Merk som vinyl» after the merge.

## Consequences

- The La La Land play is one candidate of 15 tracks.
- A merge cannot be undone in one step: delete the play and mark the halves again.
- Side B played twice in a row, mid-record, no longer splits: the run takes the repeat.
  That is rarer than a reprise, and the candidate is still only a suggestion.
