import { z } from 'zod'
import { getDb } from '../../db/client.js'
import { vinylPlays } from '../../db/schema.js'
import { matchKey, recordArtistMatches, type OwnedRecord } from '../../lib/vinyl-candidates.js'
import { fetchOwnedRecords, type OwnedRecordsResult } from '../../lib/tekaren.js'

/**
 * The owned shelf with its plays (ADR 0084): every record Markus owns in Tekaren, and how
 * often and when it went on the turntable. Read by `get_vinyl_shelf` and
 * `/api/v1/vinyl-shelf`, which msge.no republishes.
 *
 * A play belongs to a record by its `tekaren_record_copy_id`. A play without one is matched
 * by artist and album name, the rule `recordForAlbumRun` uses, so a play logged before the
 * copy was known still counts; `linked_by` says which. A play that matches nothing is listed
 * under `unmatched_plays`, so a record missing from Tekaren is visible.
 */

export const getVinylShelfSchema = z.object({
  include_tracks: z.boolean().default(false)
    .describe('Also return each record\'s tracklist (position, number, title, length_s).'),
})

export interface ShelfPlay {
  id: string
  artist: string
  album: string
  startedAt: Date
  tekarenRecordCopyId: number | null
}

export interface ShelfDeps {
  ownedRecords: () => Promise<OwnedRecordsResult>
  plays: () => Promise<ShelfPlay[]>
}

/** The record a play is of: its copy id when set and on the shelf, else artist and album name. */
export function recordForPlay(play: ShelfPlay, records: OwnedRecord[]): { record: OwnedRecord; by: 'copy_id' | 'name' } | null {
  if (play.tekarenRecordCopyId != null) {
    const r = records.find((x) => x.record_copy_id === play.tekarenRecordCopyId)
    if (r) return { record: r, by: 'copy_id' }
  }
  const album = matchKey(play.album)
  if (!album) return null
  const r = records.find((x) => recordArtistMatches(play.artist, x.artist)
    && [matchKey(x.title), matchKey(x.album_title)].includes(album))
  return r ? { record: r, by: 'name' } : null
}

export function buildShelf(records: OwnedRecord[], plays: ShelfPlay[], includeTracks = false) {
  const byCopy = new Map<number, { count: number; first: Date | null; last: Date | null; byName: number }>()
  const unmatched: ShelfPlay[] = []
  for (const p of plays) {
    const hit = recordForPlay(p, records)
    if (!hit) { unmatched.push(p); continue }
    const id = hit.record.record_copy_id
    const t = byCopy.get(id) ?? { count: 0, first: null, last: null, byName: 0 }
    t.count += 1
    if (hit.by === 'name') t.byName += 1
    if (!t.first || p.startedAt < t.first) t.first = p.startedAt
    if (!t.last || p.startedAt > t.last) t.last = p.startedAt
    byCopy.set(id, t)
  }
  const shelf = records.map((r) => {
    const t = byCopy.get(r.record_copy_id)
    return {
      record_copy_id: r.record_copy_id,
      title: r.title,
      artist: r.artist,
      album_title: r.album_title,
      year: r.year ?? null,
      cover_url: r.cover_url ?? null,
      format: r.format,
      status: r.status ?? null,
      signed: r.signed ?? null,
      track_count: r.tracks.length,
      tracklist_source: r.tracklist_source ?? null,
      plays: t?.count ?? 0,
      /** Plays matched on artist and album rather than a copy id; they want a copy id set. */
      plays_matched_by_name: t?.byName ?? 0,
      first_played_at: t?.first?.toISOString() ?? null,
      last_played_at: t?.last?.toISOString() ?? null,
      ...(includeTracks ? { tracks: r.tracks } : {}),
    }
  })
  return {
    records: shelf,
    totals: {
      records: shelf.length,
      played: shelf.filter((r) => r.plays > 0).length,
      never_played: shelf.filter((r) => r.plays === 0).length,
      plays: plays.length,
    },
    unmatched_plays: unmatched.map((p) => ({
      id: p.id, artist: p.artist, album: p.album, started_at: p.startedAt.toISOString(),
      tekaren_record_copy_id: p.tekarenRecordCopyId,
    })),
  }
}

async function allPlays(): Promise<ShelfPlay[]> {
  return getDb().select({
    id: vinylPlays.id, artist: vinylPlays.artistName, album: vinylPlays.albumName,
    startedAt: vinylPlays.startedAt, tekarenRecordCopyId: vinylPlays.tekarenRecordCopyId,
  }).from(vinylPlays)
}

export async function getVinylShelf(
  input: z.infer<typeof getVinylShelfSchema>,
  deps: ShelfDeps = { ownedRecords: () => fetchOwnedRecords(), plays: allPlays },
) {
  const [owned, plays] = await Promise.all([deps.ownedRecords(), deps.plays()])
  return {
    // Null when the shelf was read. A message means `records` is empty because Tekaren could
    // not be reached, not because nothing is owned.
    tekaren_error: owned.error,
    ...buildShelf(owned.records, plays, input.include_tracks),
  }
}
