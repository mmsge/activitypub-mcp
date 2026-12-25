import { and, asc, desc, eq, gt, gte, inArray, isNotNull, ne, sql } from 'drizzle-orm'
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

/** The record a play is of: its copy id, or for one not on the shelf its negative id (ADR 0095). */
const playedRecordId = sql<number | null>`COALESCE(${vinylPlays.tekarenRecordCopyId}, -${vinylPlays.looseRecordId})`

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
    .select({ copyId: playedRecordId, side: vinylPlays.side, startedAt: vinylPlays.startedAt })
    .from(vinylPlays)
    .where(and(
      inArray(vinylPlays.source, ['chat', 'phone']),
      sql`${playedRecordId} IS NOT NULL`,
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
      playId: vinylPlays.id, copyId: playedRecordId, side: vinylPlays.side,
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

/**
 * Apply a stop at `at`: drop or shorten queued tracks, each only while it is still queued.
 * The time and the old length stay on the row, so `undoSide` can put it back.
 */
export async function applyCut(actions: { id: string; action: 'drop' | 'shorten'; durationS?: number }[], at: Date): Promise<void> {
  const db = getDb()
  for (const a of actions) {
    const mark = { cutAt: at, uncutDurationS: sql`COALESCE(${vinylSideQueue.uncutDurationS}, ${vinylSideQueue.durationS})` }
    const set = a.action === 'drop' ? { ...mark, status: 'dropped' as const } : { ...mark, durationS: a.durationS! }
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

export type UndoResult =
  | { status: 'undone'; album: string; side: string | null; restored: { play_id: string; album: string; side: string | null; tracks: number } | null }
  | { status: 'not_found' }
  | { status: 'too_late' }

/**
 * Take back a side started by a wrong tap (ADR 0094): delete its play and queue, and put back
 * the tracks of the side it cut. Only before its first track has ended, because the worker
 * may send that track from then on and Last.fm has no undo.
 *
 * The cut side is found by time: a start cuts the running side exactly where the new one
 * starts, so its cut rows carry the undone play's `started_at`. A shortened track already
 * sent stays sent.
 */
export async function undoSide(playId: string, now: Date = new Date()): Promise<UndoResult> {
  return getDb().transaction(async (tx) => {
    const [play] = await tx.select().from(vinylPlays).where(eq(vinylPlays.id, playId)).for('update')
    if (!play) return { status: 'not_found' as const }
    const tracks = await tx.select().from(vinylSideQueue)
      .where(eq(vinylSideQueue.playId, playId)).orderBy(asc(vinylSideQueue.position)).for('update')
    // A play logged without a queue is a hand-made log, not a side this can take back.
    if (tracks.length === 0) return { status: 'not_found' as const }
    const ended = (t: typeof tracks[number]) => t.startedAt.getTime() + t.durationS * 1000 <= now.getTime()
    if (tracks.some((t) => (t.status !== 'queued' && t.status !== 'dropped') || (t.status === 'queued' && ended(t)))) {
      return { status: 'too_late' as const }
    }
    await tx.delete(vinylPlays).where(eq(vinylPlays.id, playId))

    const back = await tx.update(vinylSideQueue)
      .set({ status: 'queued', durationS: sql`${vinylSideQueue.uncutDurationS}`, cutAt: null, uncutDurationS: null })
      .where(and(eq(vinylSideQueue.cutAt, play.startedAt), inArray(vinylSideQueue.status, ['queued', 'dropped'])))
      .returning({ playId: vinylSideQueue.playId })
    let restored: Extract<UndoResult, { status: 'undone' }>['restored'] = null
    if (back.length > 0) {
      // The worker may have closed the cut side already; it is open again.
      const [prev] = await tx.update(vinylPlays).set({ endedAt: null })
        .where(eq(vinylPlays.id, back[0].playId)).returning()
      restored = { play_id: prev.id, album: prev.albumName, side: prev.side, tracks: back.length }
    }
    return { status: 'undone' as const, album: play.albumName, side: play.side, restored }
  })
}

export type ResumeResult =
  | { status: 'resumed'; album: string; side: string | null; tracks: number }
  | { status: 'not_found' }
  | { status: 'not_stopped' }
  | { status: 'resume_too_late' }

/**
 * Take back a stop tapped by mistake (ADR 0096): the needle never left the record, so the
 * tracks the stop cut go out as first timed. Only until the side would have ended by itself,
 * and never when another side has been started since. A shortened track already sent stays sent.
 */
export async function resumeSide(playId: string, now: Date = new Date()): Promise<ResumeResult> {
  return getDb().transaction(async (tx) => {
    const [play] = await tx.select().from(vinylPlays).where(eq(vinylPlays.id, playId)).for('update')
    if (!play) return { status: 'not_found' as const }
    const cut = (await tx.select().from(vinylSideQueue).where(eq(vinylSideQueue.playId, playId)).for('update'))
      .filter((t) => t.cutAt !== null)
    if (cut.length === 0) return { status: 'not_stopped' as const }

    const [newer] = await tx.select({ id: vinylPlays.id }).from(vinylPlays)
      .where(and(gt(vinylPlays.startedAt, play.startedAt), sql`EXISTS (SELECT 1 FROM vinyl_side_queue q WHERE q.play_id = ${vinylPlays.id})`))
      .limit(1)
    const endsAt = Math.max(...cut.map((t) => t.startedAt.getTime() + (t.uncutDurationS ?? t.durationS) * 1000))
    if (newer || endsAt <= now.getTime()) return { status: 'resume_too_late' as const }

    const back = await tx.update(vinylSideQueue)
      .set({ status: 'queued', durationS: sql`${vinylSideQueue.uncutDurationS}`, cutAt: null, uncutDurationS: null })
      .where(and(eq(vinylSideQueue.playId, playId), isNotNull(vinylSideQueue.cutAt), inArray(vinylSideQueue.status, ['queued', 'dropped'])))
      .returning({ id: vinylSideQueue.id })
    // Only the last track was cut, and it has gone out: nothing is left to put back.
    if (back.length === 0) return { status: 'resume_too_late' as const }
    // The worker may have closed the play already; it is open again.
    await tx.update(vinylPlays).set({ endedAt: null }).where(eq(vinylPlays.id, playId))
    return { status: 'resumed' as const, album: play.albumName, side: play.side, tracks: back.length }
  })
}

export interface LatestSide {
  playId: string
  copyId: number | null
  side: string | null
  albumName: string
  startedAt: Date
  tracks: { position: number; trackName: string; artistName: string; startedAt: Date; durationS: number; status: string }[]
}

/** The side started last, with every track it still has, sent or not. Null when none since `since`. */
export async function latestSide(since: Date): Promise<LatestSide | null> {
  const db = getDb()
  const [play] = await db
    .select({
      playId: vinylPlays.id, copyId: playedRecordId, side: vinylPlays.side,
      albumName: vinylPlays.albumName, startedAt: vinylPlays.startedAt,
    })
    .from(vinylPlays)
    .where(and(gte(vinylPlays.startedAt, since), sql`EXISTS (SELECT 1 FROM vinyl_side_queue q WHERE q.play_id = ${vinylPlays.id})`))
    .orderBy(desc(vinylPlays.startedAt))
    .limit(1)
  if (!play) return null
  const tracks = await db.select({
    position: vinylSideQueue.position, trackName: vinylSideQueue.trackName, artistName: vinylSideQueue.artistName,
    startedAt: vinylSideQueue.startedAt, durationS: vinylSideQueue.durationS, status: vinylSideQueue.status,
  }).from(vinylSideQueue)
    .where(and(eq(vinylSideQueue.playId, play.playId), ne(vinylSideQueue.status, 'dropped')))
    .orderBy(asc(vinylSideQueue.startedAt))
  return { ...play, tracks }
}
