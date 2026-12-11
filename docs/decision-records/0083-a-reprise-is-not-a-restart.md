# 0083: a reprise is not a restart, and candidates can be merged into one play

**Status:** Accepted
**Date:** 2026-12-11
**Topics:** scrobbles, vinyl, admin
**Contributors:** Markus (asked and answered: reported the split, chose "only a repeat of one
of the first tracks is a restart", and chose tick boxes for merging) + Claude (agent
decisions: three tracks as the window, and how a merge treats plays already logged)
**Amends:** [0080](0080-vinyl-candidates-are-album-runs-a-person-confirms.md) (when a run
ends), [0081](0081-vinyl-candidates-also-match-the-owned-shelf.md)

**Affects:** `src/lib/vinyl-candidates.ts`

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

## Consequences

- The La La Land play is one candidate of 15 tracks.
- Side B played twice in a row, mid-record, no longer splits: the run takes the repeat.
  That is rarer than a reprise, and the candidate is still only a suggestion.
