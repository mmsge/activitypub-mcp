# 0079 — a vinyl play is a row beside the scrobbles

**Status:** Accepted
**Date:** 2026-12-02
**Topics:** scrobbles, vinyl, write-path
**Contributors:** Markus (set up the turntable, wanted vinyl plays in the archive, chose the
side table) + Claude (proposed and implemented)

**Affects:** `src/db/schema.ts`, `drizzle/0051_vinyl_plays.sql`,
`src/mcp/tools/vinyl-plays.ts`, `src/mcp/server.ts`, `src/rest/table.ts`,
`src/rest/vinyl-log.ts`, `src/index.ts`, `src/config.ts`, `src/admin/` (Vinyl tab),
`src/lib/oslo-time.ts`

## Context

Markus set up a turntable on 2026-12-01 and wants to know what he listens to on vinyl. Finale
(Android) scrobbles a record to Last.fm the same way it scrobbles a stream, and Last.fm has
no field for the source. So nothing in `scrobbles` can say "this was the record".

Two ways in are planned. For now, plays are found afterwards: since the turntable went up,
every album he scrobbled whole and in track order was a vinyl play. Later, an NFC sticker in
each sleeve will open a small msge.no link that records the play and then redirects to
`finale://album?name=…&artist=…`.

## Decision

A `vinyl_plays` table next to `scrobbles`, one row per play: `artist_name`, `album_name`,
`started_at`, `ended_at`, `source` (`scrobble_match`, `nfc` or `manual`), `side`,
`tekaren_record_copy_id` and `note`. It never edits a scrobble.

- **Artist and album are the Last.fm spellings.** They are exactly what Finale's album link
  takes, so a row maps straight onto a sticker and back. `get_vinyl_plays` returns the
  link as `finale_url`.
- **`(artist_name, album_name, started_at)` is unique, and a log is an upsert on it.**
  Logging the same play twice corrects it rather than counting it twice, which matters for
  a sticker tapped twice and for a backfill run again.
- **`scrobble_count` is computed, not stored**: that album's scrobbles inside the play's
  window, two hours when `ended_at` is null. It matches on album only, because a featured
  track is filed under its own artist credit.
- **Reads go everywhere reads go**: `get_vinyl_plays`, `/api/v1/vinyl-plays` and
  **Admin → Musikk → Vinyl**, which also logs and deletes a play through the same writers.
  Its form takes times as Oslo wall clock.
- **Writes are `log_vinyl_play` and `delete_vinyl_play` on MCP, and `POST /vinyl/plays`
  over HTTP.** The HTTP route is mounted outside `/api/v1`, because that router is
  read-only and its key is held by the sites that republish the archive. It takes
  `VINYL_LOG_KEY` only and answers 503 while that is unset.

## Alternatives considered

- **A `source` column on `scrobbles`.** Simpler to query, but the table is a faithful
  mirror of Last.fm (ADR 0030), and the sync could never know the value anyway.
- **A separate service** (the "Stifta" plan). Keeps vinyl apart, but needs its own MCP,
  deploy and database for one small table, while every other listening question is
  answered here.
- **Writing through the read key.** One key fewer, but every holder of the read key could
  then write.

## Consequences

- This is the first table here written by a person rather than an ingest, and the first
  MCP tools that write. Their descriptions say WRITES so an agent cannot mistake them.
- Matching plays to scrobbles is not automatic. A play found afterwards is logged
  deliberately with `source: 'scrobble_match'`, after Markus has confirmed it.
- The NFC flow needs only `VINYL_LOG_KEY` in `/srv/bot/.env` and the msge.no link.
