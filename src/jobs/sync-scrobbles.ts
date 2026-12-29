import { config } from '../config.js'
import { getDb } from '../db/client.js'
import { convergenceState, scrobbles } from '../db/schema.js'
import { fetchRecentScrobbles, type Scrobble } from '../lib/fetch-lastfm.js'
import { logger } from '../lib/logger.js'
import { sql } from 'drizzle-orm'

const PAGE_LIMIT = 200
const PAGE_DELAY_MS = 250
const MAX_PAGES = 5000 // safety bound on full backfill

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

function toRows(items: Scrobble[]) {
  return items.map((s) => ({
    trackName: s.trackName,
    artistName: s.artistName,
    artistMbid: s.artistMbid,
    albumName: s.albumName,
    albumMbid: s.albumMbid,
    trackMbid: s.trackMbid,
    trackUrl: s.trackUrl,
    imageUrl: s.imageUrl,
    playedAt: s.playedAt,
    uts: s.uts,
    loved: s.loved,
    raw: s.raw,
  }))
}

/**
 * Ingest the configured Last.fm user's scrobbles into the local DB.
 * First run (empty table) backfills the full history; subsequent runs fetch
 * only scrobbles newer than the latest stored one, and after them the ones the bot itself sent
 * for an earlier time. Inserts are idempotent via the scrobbles_dedupe_idx unique index, so
 * re-runs never duplicate rows.
 */
export async function syncScrobbles(): Promise<void> {
  const { LASTFM_API_KEY, LASTFM_USERNAME } = config
  if (!LASTFM_API_KEY || !LASTFM_USERNAME) {
    logger.info('LASTFM_API_KEY or LASTFM_USERNAME not set, skipping scrobble sync')
    return
  }

  const db = getDb()

  const [{ max }] = await db
    .select({ max: sql<number | null>`max(${scrobbles.uts})` })
    .from(scrobbles)
  const cursor = max != null ? Number(max) : null
  // Incremental syncs fetch strictly-newer scrobbles; full backfill omits `from`.
  const from = cursor != null ? cursor + 1 : undefined

  // Debug, not info: this runs every LASTFM_SYNC_INTERVAL_SECONDS (60 s by default) and
  // a start line per tick was about 60 000 rows a month in the box's log store.
  logger.debug(
    { username: LASTFM_USERNAME, mode: cursor != null ? 'incremental' : 'backfill', from },
    'Starting scrobble sync',
  )

  let page = 1
  let totalPages = 1
  let fetched = 0
  let inserted = 0

  do {
    const result = await fetchRecentScrobbles(LASTFM_API_KEY, LASTFM_USERNAME, {
      from,
      page,
      limit: PAGE_LIMIT,
    })
    totalPages = result.totalPages || 1

    if (result.scrobbles.length > 0) {
      fetched += result.scrobbles.length
      const insertedRows = await db
        .insert(scrobbles)
        .values(toRows(result.scrobbles))
        .onConflictDoNothing()
        .returning({ id: scrobbles.id })
      inserted += insertedRows.length
    }

    if (page < totalPages && page < MAX_PAGES) await sleep(PAGE_DELAY_MS)
    page++
  } while (page <= totalPages && page <= MAX_PAGES)

  // Info only when the sync actually wrote something. An empty tick is the normal case
  // and says nothing worth keeping, so it goes to debug with the start line.
  const level = inserted > 0 ? 'info' : 'debug'
  logger[level](
    { fetched, inserted, skipped: fetched - inserted, pages: Math.min(totalPages, MAX_PAGES) },
    'Scrobble sync complete',
  )
  if (cursor != null) await syncLate(cursor)
}

/** Last.fm shows a scrobble within seconds. One not seen by now is not coming. */
const LATE_FOR = '6 hours'

/**
 * A record logged afterwards (ADR 0097) is scrobbled with the time it played, which the cursor
 * has passed. The queue knows what was sent, so what the archive lacks is read by its own time.
 *
 * Each one counts for everything after it, so the convergence watcher's watermark is cleared
 * with the insert, and its next run starts from zero as after a trip import (ADR 0056).
 */
async function syncLate(cursor: number): Promise<void> {
  const db = getDb()
  const uts = sql`floor(extract(epoch FROM q.started_at))::bigint`
  const [missing] = (await db.execute(sql`
    SELECT min(${uts})::float8 AS first, max(${uts})::float8 AS last FROM vinyl_side_queue q
    WHERE q.status = 'sent' AND q.sent_at > now() - ${LATE_FOR}::interval AND ${uts} <= ${cursor}::bigint
      AND NOT EXISTS (SELECT 1 FROM scrobbles s WHERE s.uts = ${uts})`)) as unknown as { first: number | null; last: number | null }[]
  if (missing?.first == null || missing.last == null) return

  let inserted = 0
  for (let page = 1, pages = 1; page <= pages && page <= MAX_PAGES; page++) {
    const result = await fetchRecentScrobbles(config.LASTFM_API_KEY, config.LASTFM_USERNAME, {
      from: missing.first, to: missing.last + 1, page, limit: PAGE_LIMIT,
    })
    pages = result.totalPages || 1
    if (result.scrobbles.length > 0) {
      inserted += await db.transaction(async (tx) => {
        const rows = await tx.insert(scrobbles).values(toRows(result.scrobbles)).onConflictDoNothing().returning({ id: scrobbles.id })
        if (rows.length > 0) await tx.update(convergenceState).set({ watermarkAt: null })
        return rows.length
      })
    }
    if (page < pages) await sleep(PAGE_DELAY_MS)
  }
  if (inserted > 0) logger.info({ inserted }, 'Late scrobbles synced')
}
