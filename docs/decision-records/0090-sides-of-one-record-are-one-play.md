# 0090 — sides of one record are one play

**Status:** Accepted
**Date:** 2026-12-12
**Topics:** vinyl
**Contributors:** Markus (pointed out that side A and side B of Sucker Punch showed as two
plays, and decided one complete record is one play) + Claude (agent decisions: the hour, a
repeated side as a new play, keeping the row count as `side_plays`)

**Affects:** `src/mcp/tools/vinyl-shelf.ts`, `docs/openapi.yaml`
**Amends:** [0084](0084-the-owned-shelf-is-read-with-its-plays.md)

## Context

Since 0086 a side is its own `vinyl_plays` row, so flipping a record logs two rows. The shelf
(0084) counted rows, and msge.no republishes the count: Sucker Punch, played through once,
read «2 gonger».

## Decision

The shelf's `plays` counts times a record went on the turntable. Rows of the same record, in
start order, are one play while:

- both rows are single sides (a whole-record row is always its own play),
- the side is not already in that play (side A twice is two plays), and
- it starts within an hour (`SIDE_JOIN_GAP_MS`) of the previous side's `ended_at`, or of its
  start when the end is unknown.

`totals.plays` is the same count across the whole archive, unmatched rows included.
`side_plays`, per record and in `totals`, keeps the number of rows. The rows themselves are
not merged: `get_vinyl_plays` and the day-by-day list still show each side.

## Consequences

- No migration and no write path change; the grouping is computed when the shelf is read.
- A record played A, B, then A again an evening later is two plays, which is what happened.
- The field name `plays` keeps its place in the API, so msge.no's counts change without a
  change there.
