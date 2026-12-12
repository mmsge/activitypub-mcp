import { and, asc, desc, eq, gte, inArray, isNotNull, sql } from 'drizzle-orm'
import { getDb } from '../db/client.js'
import { vinylPlays, vinylSideQueue } from '../db/schema.js'
import type { ArchivedTrackArtist } from './vinyl-side.js'

/**
 * The database side of the vinyl side queue (ADR 0086), kept apart from the worker so the
 * worker's decisions can be tested with an in-memory store.
 */

export type QueueStatus = 'queued' | 'sent' | 'ignored' | 'duplicate' | 'dropped' | 'failed'

export interface QueueRow {
  id: string
  playId: string
  position: number
  artistName: string
  trackName: string
  albumName: string | null
  albumArtist?: string | null
  startedAt: Date
  durationS: number
  attempts: number
  nowPlayingAt: Date | null
}

export interface QueueUpdate {
  status?: QueueStatus
  attempts?: number
  ignoredCode?: number | null
  lastError?: string | null
  sentAt?: Date
  nowPlayingAt?: Date
}

export interface NewQueueRow {
  position: number
  trackNumber: string | null
  artistName: string
  trackName: string
  albumName: string | null
  /** Set only when it differs from the track's artist: a compilation (ADR 0089). */
  albumArtist?: string | null
  startedAt: Date
  durationS: number
  lengthSource: 'tekaren' | 'lastfm' | 'fallback'
}

export interface VinylSideStore {
  /** Queued tracks whose end has passed, oldest first. */
  due(now: Date, limit: number): Promise<QueueRow[]>
  /** The queued track playing at `now`, if any. */
  playing(now: Date): Promise<QueueRow | null>
  /** The archive already holds this track within five minutes of its stamp (Finale, by habit). */
  isDuplicate(row: QueueRow): Promise<boolean>
  update(id: string, patch: QueueUpdate): Promise<void>
  /** Fill `ended_at` on plays whose queue has run out. Returns how many. */
  finishPlays(): Promise<number>
}

/** Within this of the stamp, the same artist and track already scrobbled is a double. */
export const DUPLICATE_WINDOW_S = 5 * 60

const columns = {
  id: vinylSideQueue.id,
  playId: vinylSideQueue.playId,
  position: vinylSideQueue.position,
  artistName: vinylSideQueue.artistName,
  trackName: vinylSideQueue.trackName,
  albumName: vinylSideQueue.albumName,
  albumArtist: vinylSideQueue.albumArtist,
  startedAt: vinylSideQueue.startedAt,
  durationS: vinylSideQueue.durationS,
  attempts: vinylSideQueue.attempts,
  nowPlayingAt: vinylSideQueue.nowPlayingAt,
}

const endsAt = sql`(${vinylSideQueue.startedAt} + ${vinylSideQueue.durationS} * interval '1 second')`

export const dbVinylSideStore: VinylSideStore = {
  async due(now, limit) {
    return getDb().select(columns).from(vinylSideQueue)
      .where(and(eq(vinylSideQueue.status, 'queued'), sql`${endsAt} <= ${now.toISOString()}::timestamptz`))
      .orderBy(asc(vinylSideQueue.startedAt), asc(vinylSideQueue.position))
      .limit(limit)
  },

  async playing(now) {
    const [row] = await getDb().select(columns).from(vinylSideQueue)
      .where(and(
        eq(vinylSideQueue.status, 'queued'),
        sql`${vinylSideQueue.startedAt} <= ${now.toISOString()}::timestamptz`,
        sql`${endsAt} > ${now.toISOString()}::timestamptz`,
      ))
      .orderBy(desc(vinylSideQueue.startedAt))
      .limit(1)
    return row ?? null
  },

  async isDuplicate(row) {
    const res = await getDb().execute(sql`
      SELECT 1 FROM scrobbles
      WHERE played_at BETWEEN ${new Date(row.startedAt.getTime() - DUPLICATE_WINDOW_S * 1000).toISOString()}::timestamptz
                          AND ${new Date(row.startedAt.getTime() + DUPLICATE_WINDOW_S * 1000).toISOString()}::timestamptz
        AND lower(artist_name) = lower(${row.artistName})
        AND lower(track_name) = lower(${row.trackName})
      LIMIT 1`)
    return (res as unknown as unknown[]).length > 0
  },

  async update(id, patch) {
    await getDb().update(vinylSideQueue).set(patch).where(eq(vinylSideQueue.id, id))
  },

  async finishPlays() {
    const res = await getDb().execute(sql`
      UPDATE vinyl_plays p
      SET ended_at = GREATEST(p.started_at, COALESCE((
        SELECT max(q.started_at) FROM vinyl_side_queue q
        WHERE q.play_id = p.id AND q.status IN ('sent', 'duplicate', 'ignored', 'failed')
      ), p.started_at))
      WHERE p.ended_at IS NULL
        AND EXISTS (SELECT 1 FROM vinyl_side_queue q WHERE q.play_id = p.id)
        AND NOT EXISTS (SELECT 1 FROM vinyl_side_queue q WHERE q.play_id = p.id AND q.status = 'queued')
      RETURNING p.id`)
    return (res as unknown as unknown[]).length
  },
}

/** Queue a side's tracks for a play. A re-log of the same play adds nothing it already has. */
export async function queueSide(playId: string, rows: NewQueueRow[]): Promise<number> {
  if (rows.length === 0) return 0
  const inserted = await getDb().insert(vinylSideQueue)
    .values(rows.map((r) => ({ ...r, playId })))
    .onConflictDoNothing({ target: [vinylSideQueue.playId, vinylSideQueue.position] })
    .returning({ id: vinylSideQueue.id })
  return inserted.length
}

/**
 * The record of the latest side started from chat or the phone page since `since`, for "side
 * B" with no title (open question 2: the record named last, if within two hours).
 */
export async function lastSideRecord(since: Date): Promise<{ copyId: number; side: string | null; startedAt: Date } | null> {
  const [row] = await getDb()
    .select({ copyId: vinylPlays.tekarenRecordCopyId, side: vinylPlays.side, startedAt: vinylPlays.startedAt })
    .from(vinylPlays)
    .where(and(
      inArray(vinylPlays.source, ['chat', 'phone']),
      isNotNull(vinylPlays.tekarenRecordCopyId),
      gte(vinylPlays.startedAt, since),
    ))
    .orderBy(desc(vinylPlays.startedAt))
    .limit(1)
  return row && row.copyId !== null ? { copyId: row.copyId, side: row.side, startedAt: row.startedAt } : null
}

export interface ActiveSide {
  playId: string
  copyId: number | null
  side: string | null
  artistName: string
  albumName: string
  startedAt: Date
  /** The play's still-queued tracks, in order. */
  queued: (QueueRow & { trackNumber: string | null })[]
}

/**
 * The side still going out: the latest play with tracks still queued (ADR 0087). One
 * turntable plays one side at a time, so a new side or a stop is about this one. With
 * `playId`, that play instead.
 */
export async function activeSide(playId?: string): Promise<ActiveSide | null> {
  const db = getDb()
  const [play] = await db
    .select({
      playId: vinylPlays.id, copyId: vinylPlays.tekarenRecordCopyId, side: vinylPlays.side,
      artistName: vinylPlays.artistName, albumName: vinylPlays.albumName, startedAt: vinylPlays.startedAt,
    })
    .from(vinylPlays)
    .where(playId
      ? eq(vinylPlays.id, playId)
      : sql`EXISTS (SELECT 1 FROM vinyl_side_queue q WHERE q.play_id = ${vinylPlays.id} AND q.status = 'queued')`)
    .orderBy(desc(vinylPlays.startedAt))
    .limit(1)
  if (!play) return null
  const queued = await db.select({ ...columns, trackNumber: vinylSideQueue.trackNumber }).from(vinylSideQueue)
    .where(and(eq(vinylSideQueue.playId, play.playId), eq(vinylSideQueue.status, 'queued')))
    .orderBy(asc(vinylSideQueue.position))
  return { ...play, queued }
}

/** Apply a stop: drop or shorten queued tracks, each only while it is still queued. */
export async function applyCut(actions: { id: string; action: 'drop' | 'shorten'; durationS?: number }[]): Promise<void> {
  const db = getDb()
  for (const a of actions) {
    const set = a.action === 'drop' ? { status: 'dropped' as const } : { durationS: a.durationS! }
    await db.update(vinylSideQueue).set(set)
      .where(and(eq(vinylSideQueue.id, a.id), eq(vinylSideQueue.status, 'queued')))
  }
}

/**
 * How the archive filed these track titles: each artist, track and album spelling with its
 * play count and latest play (ADR 0089). Read once per compilation side, on a start, never
 * on the worker's tick, so the case-folded match is allowed its scan. `placeArtists` keeps
 * only rows on the record's own album.
 */
export async function archivedTrackArtists(titles: string[]): Promise<ArchivedTrackArtist[]> {
  const wanted = [...new Set(titles.map((t) => t.toLowerCase()))]
  if (wanted.length === 0) return []
  const res = await getDb().execute(sql`
    SELECT artist_name AS artist, track_name AS track, album_name AS album,
           count(*)::int AS plays, max(played_at) AS last_played_at
    FROM scrobbles
    WHERE lower(track_name) IN (${sql.join(wanted.map((t) => sql`${t}`), sql`, `)})
    GROUP BY artist_name, track_name, album_name`)
  return (res as unknown as { artist: string; track: string; album: string | null; plays: number; last_played_at: string | Date }[])
    .map((r) => ({ artist: r.artist, track: r.track, album: r.album, plays: Number(r.plays), lastPlayedAt: new Date(r.last_played_at) }))
}
