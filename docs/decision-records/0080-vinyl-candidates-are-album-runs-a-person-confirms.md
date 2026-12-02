# 0080 — vinyl candidates are album runs a person confirms

**Status:** Accepted
**Date:** 2026-12-02
**Topics:** scrobbles, vinyl, admin
**Contributors:** Markus (asked to pick a timeframe and mark plays from a list) + Claude
(proposed and implemented)

**Affects:** `src/lib/vinyl-candidates.ts`, `src/mcp/tools/vinyl-plays.ts`,
`src/mcp/server.ts`, `src/admin/` (Vinyl tab)

## Context

ADR 0079 stores vinyl plays, but finding them meant reading the scrobbles by hand. Since the
turntable went up, Markus's rule is that an album scrobbled whole and in order was a record.
He wants to choose a timeframe, see the plays that fit, and mark them.

## Decision

`findAlbumRuns` cuts scrobbles, oldest first, into runs of one album name. A run ends when
the album changes, when more than 25 minutes pass between two track starts (a long track and
a side flip fit), or when a track already in the run comes back, which is the record starting
over. The same track again within a minute is one play scrobbled twice. A run needs five
distinct tracks by default. Its artist is the credit most tracks carry.

`get_vinyl_candidates` (MCP) and **Admin → Musikk → Vinyl → Finn moglege avspelingar** serve
the runs for a window of at most 92 days, newest first. A run that already has a logged play
of the same album within 10 minutes of its start is shown as logged. Every other run has
«Merk som vinyl», which logs it through the same writer as `log_vinyl_play`, with
`source: 'scrobble_match'` and the run's exact start and end.

## Alternatives considered

- **Logging runs automatically.** Last.fm cannot tell a record from a stream, so the archive
  cannot know. A person confirms every play.
- **Checking runs against the Tekaren tracklist.** That would say "whole album" precisely, but
  this service has no link to Tekaren, and some records there have no tracklist yet. The track
  count and the list of tracks shown are enough for a person to judge.

## Consequences

- A stream of a whole album shows up as a candidate too. That is expected: it is a suggestion.
- The admin form now takes an exact ISO instant as well as Oslo wall clock, so a marked run
  keeps its seconds.
