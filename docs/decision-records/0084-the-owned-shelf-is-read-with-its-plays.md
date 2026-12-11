# 0084 — the owned shelf is read with its plays, and a compilation matches any artist

**Status:** Accepted
**Date:** 2026-12-11
**Topics:** scrobbles, vinyl, tekaren, rest, msge-no
**Contributors:** Markus (asked and answered: owned records should be available in the
archive and on msge.no so vinyl plays are based on Tekaren; chose to pass the shelf to
msge.no through the archive, to backfill the logged plays with copy ids, to let a Various
Artists record match, and to have a shelf tool on MCP) + Claude (agent decisions: the
shelf shape, name matching for plays with no copy id, the compilation credits and the
album guard, a separate set-copy tool rather than a re-log)
**Amends:** [0081](0081-vinyl-candidates-also-match-the-owned-shelf.md) (artist matching
for compilations)

**Affects:** `src/mcp/tools/vinyl-shelf.ts`, `src/mcp/tools/vinyl-plays.ts`,
`src/lib/vinyl-candidates.ts`, `src/lib/vinyl-play-store.ts`, `src/lib/vinyl-play-tracks.ts`,
`src/mcp/server.ts`, `src/rest/table.ts`, `docs/openapi.yaml`

## Context

On 11 December 2026 none of the nine logged vinyl plays carried a Tekaren copy id. The live
finder answered «TEKAREN_READ_KEY er ikkje sett», so it had never read the shelf, and
logging a candidate could not set one. Once read, one record still would not match: *La La
Land* is filed in Tekaren under «Various Artists», and Last.fm credits it to Justin Hurwitz.

msge.no wants the shelf too (a shelf on /lyttar/plater, the live shelf in innpakka, and
Tekaren covers on plays). It reads the archive already, and the archive already reads
Tekaren.

## Decision

1. **`get_vinyl_shelf` and `/api/v1/vinyl-shelf`** return every owned record with its
   plays: count, first and last start, plus year and the public cover (Tekaren ADR 0072).
   Records never played are listed with zero. Logged plays that match no owned record are
   listed apart, so a record missing from Tekaren shows up.
2. **A play is a record's by its copy id, else by artist and album name**, the rule an
   album run uses. A name match is counted in `plays_matched_by_name`, which says the play
   still wants its copy id.
3. **`set_vinyl_play_copy`** sets or clears a play's copy id and nothing else. A re-log
   through `log_vinyl_play` would also rewrite side, note and end. It warns, but does not
   refuse, when the copy is not on the owned shelf.
4. **A compilation credit matches any artist** («Various Artists», «VA», «Diverse
   artister» and the like). Matching on a track alone would then take any artist's song of
   that title, so a compilation also needs the scrobbled album to be its title.

## Alternatives considered

- **msge.no reads Tekaren itself.** A second key and a second client for the same read.
- **Set the artist in Tekaren to the composer.** Fixes one record, and a soundtrack of many
  artists has no one composer.
- **Backfill through a re-log.** Works today, since no play has a side or note, but would
  wipe them the day one does.

## Consequences

- The shelf is only as good as the read key: with `TEKAREN_READ_KEY` unset it is empty and
  says why. Deploying still needs the same key in Tekaren's `RECORDS_READ_KEY` and here.
- `/api/v1/vinyl-shelf` carries play timestamps. msge.no cuts them to the date, as it does
  for plays (its P1).
