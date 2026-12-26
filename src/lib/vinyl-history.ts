import { and, desc, eq, gte, inArray, lte, ne, sql } from 'drizzle-orm'
import { config } from '../config.js'
import { getDb } from '../db/client.js'
import { vinylPlays, vinylSideQueue } from '../db/schema.js'
import { deleteVinylPlay } from '../mcp/tools/vinyl-plays.js'
import { toOsloWallTime } from './oslo-time.js'
import type { OwnedRecord } from './vinyl-candidates.js'
import { membersOf } from './vinyl-play-store.js'
import { countPlays } from './vinyl-play-tracks.js'
import { recordForPlay } from '../mcp/tools/vinyl-shelf.js'
import { undoSide } from './vinyl-side-store.js'

/** The plays the B-sida app shows and deletes, and what a forgotten one may not lie over (ADR 0097). */

export const HISTORY_LIMIT = 100

type Play = typeof vinylPlays.$inferSelect

/**
 * How many of each play's tracks Last.fm has. The queue knows at once, the archive also knows
 * about plays that were found in the scrobbles.
 */
async function lastfmTracks(plays: Play[]): Promise<Map<string, number>> {
  if (plays.length === 0) return new Map()
  const [members, sent] = await Promise.all([
    membersOf(plays),
    getDb().select({ playId: vinylSideQueue.playId, n: sql<number>`count(*)::int` }).from(vinylSideQueue)
      .where(and(inArray(vinylSideQueue.playId, plays.map((p) => p.id)), inArray(vinylSideQueue.status, ['sent', 'duplicate'])))
      .groupBy(vinylSideQueue.playId),
  ])
  const queued = new Map(sent.map((s) => [s.playId, s.n]))
  return new Map(plays.map((p) => [p.id, Math.max(queued.get(p.id) ?? 0, countPlays(members.get(p.id)?.members ?? []))]))
}

/** The last sides played, newest first, each with the record it is of. */
export async function history(owned: OwnedRecord[], loose: OwnedRecord[]) {
  const plays = await getDb().select().from(vinylPlays)
    .orderBy(desc(vinylPlays.startedAt), desc(vinylPlays.id)).limit(HISTORY_LIMIT)
  const tracks = await lastfmTracks(plays)
  return plays.map((p) => {
    const record = p.tekarenRecordCopyId == null && p.looseRecordId != null
      ? loose.find((r) => r.record_copy_id === -p.looseRecordId!)
      : recordForPlay({ ...p, artist: p.artistName, album: p.albumName }, owned)?.record
    return {
      play_id: p.id,
      /** Null when no record is known, or it has left the shelf. */
      record_copy_id: record?.record_copy_id ?? null,
      title: record?.title ?? p.albumName,
      artist: record?.artist ?? p.artistName,
      cover_url: record?.cover_url ?? null,
      /** Null for a whole record. */
      side: p.side,
      started_at: p.startedAt.toISOString(),
      lastfm_tracks: tracks.get(p.id) ?? 0,
    }
  })
}

/** The day in the owner's own Last.fm library, where a scrobble can be removed by hand. */
export function lastfmDayUrl(at: Date, username = config.LASTFM_USERNAME): string | null {
  if (!username) return null
  const day = toOsloWallTime(at).slice(0, 10)
  return `https://www.last.fm/user/${encodeURIComponent(username)}/library?from=${day}&to=${day}`
}

/**
 * Delete a play. One whose first track is not over yet was a wrong tap, so it is undone, which
 * also puts back the side it cut (ADR 0094). Last.fm keeps what it has: its API has no removal.
 */
export async function deletePlay(playId: string, now: Date = new Date()) {
  const [play] = await getDb().select().from(vinylPlays).where(eq(vinylPlays.id, playId))
  if (!play) return { status: 'play_not_found' as const }
  const undone = await undoSide(playId, now)
  if (undone.status === 'undone') {
    return { status: 'deleted' as const, side: play.side, lastfm_tracks: 0, lastfm_url: null, restored: undone.restored }
  }
  const tracks = (await lastfmTracks([play])).get(playId) ?? 0
  await deleteVinylPlay({ id: playId })
  return { status: 'deleted' as const, side: play.side, lastfm_tracks: tracks, lastfm_url: tracks > 0 ? lastfmDayUrl(play.startedAt) : null }
}

export interface Span { startedAt: Date; endsAt: Date }
export interface PlaySpan extends Span { copyId: number | null; side: string | null; album: string }

/** Times are remembered by the minute and flips are guessed, so a little over the edge is nothing. */
const OVERLAP_SLACK_MS = 3 * 60_000

/** Whether `side` would play while `other` did, by more than a guess can explain. */
export function overlaps(side: Span, other: Span): boolean {
  const both = Math.min(side.endsAt.getTime(), other.endsAt.getTime()) - Math.max(side.startedAt.getTime(), other.startedAt.getTime())
  const shortest = Math.min(...[side, other].map((s) => s.endsAt.getTime() - s.startedAt.getTime()))
  return both > 0 && both > Math.min(OVERLAP_SLACK_MS, shortest / 2)
}

/** No play lasts longer, so one that started earlier is over. */
const LONGEST_PLAY_MS = 12 * 60 * 60_000

/**
 * The plays that were on between two times. A play's `ended_at` is the start of its last track,
 * so the end comes from the queue when there is one.
 */
export async function playsBetween(from: Date, to: Date): Promise<PlaySpan[]> {
  const db = getDb()
  const plays = await db.select().from(vinylPlays)
    .where(and(gte(vinylPlays.startedAt, new Date(from.getTime() - LONGEST_PLAY_MS)), lte(vinylPlays.startedAt, to)))
  if (plays.length === 0) return []
  const queue = await db.select({ playId: vinylSideQueue.playId, startedAt: vinylSideQueue.startedAt, durationS: vinylSideQueue.durationS })
    .from(vinylSideQueue)
    .where(and(inArray(vinylSideQueue.playId, plays.map((p) => p.id)), ne(vinylSideQueue.status, 'dropped')))
  return plays.map((p) => ({
    copyId: p.tekarenRecordCopyId ?? (p.looseRecordId === null ? null : -p.looseRecordId),
    side: p.side,
    album: p.albumName,
    startedAt: p.startedAt,
    endsAt: new Date(Math.max((p.endedAt ?? p.startedAt).getTime(),
      ...queue.filter((q) => q.playId === p.id).map((q) => q.startedAt.getTime() + q.durationS * 1000))),
  })).filter((p) => p.endsAt > from)
}
