import { recordForPlay, buildShelf, type ShelfPlay } from '../mcp/tools/vinyl-shelf.js'
import type { OwnedRecord } from './vinyl-candidates.js'
import { sidesOf, trackSide } from './vinyl-side.js'
import type { LatestSide } from './vinyl-side-store.js'

/**
 * What the B-sida app shows (ADR 0094), apart from its routes: the shelf with sides, and the
 * side on the turntable. Which side comes next is decided here, not on the phone.
 */

/** The side after `side` on the record, or null after the last one or when it is unknown. */
export function sideAfter(sides: string[] | null, side: string | null): string | null {
  if (!sides || !side) return null
  const i = sides.indexOf(side)
  return i >= 0 ? sides[i + 1] ?? null : null
}

export function appShelf(records: OwnedRecord[], plays: ShelfPlay[]) {
  const counted = new Map(buildShelf(records, plays).records.map((r) => [r.record_copy_id, r]))
  const last = new Map<number, ShelfPlay>()
  for (const p of plays) {
    const id = recordForPlay(p, records)?.record.record_copy_id
    if (id === undefined) continue
    const seen = last.get(id)
    if (!seen || p.startedAt > seen.startedAt) last.set(id, p)
  }
  return records.map((r) => {
    const names = sidesOf(r)
    const lastSide = last.get(r.record_copy_id)?.side ?? null
    return {
      record_copy_id: r.record_copy_id,
      title: r.title,
      artist: r.artist,
      album_title: r.album_title,
      year: r.year ?? null,
      cover_url: r.cover_url ?? null,
      format: r.format,
      barcode: r.barcode ?? null,
      /** Null when Tekaren does not know the split; a start then answers `needs_split`. */
      sides: names?.map((side) => ({
        side,
        tracks: r.tracks.filter((t) => trackSide(t) === side).map((t) => ({ title: t.title, length_s: t.length_s ?? null })),
      })) ?? null,
      last_side: lastSide,
      /** The likeliest next tap: the side after the last one played, else the first. */
      next_side: sideAfter(names, lastSide) ?? names?.[0] ?? null,
      /** The last side played was the record's last, so `next_side` starts it over (ADR 0096). */
      finished: lastSide !== null && names?.at(-1) === lastSide,
      plays: counted.get(r.record_copy_id)!.plays,
      last_played_at: counted.get(r.record_copy_id)!.last_played_at,
    }
  })
}

/** The remembered records that are not on the shelf, in the shelf's shape (ADR 0095). */
export function appLoose(records: OwnedRecord[], plays: ShelfPlay[]) {
  return appShelf(records, plays.flatMap((p) =>
    p.looseRecordId != null && p.tekarenRecordCopyId == null ? [{ ...p, tekarenRecordCopyId: -p.looseRecordId }] : []))
}

/** The side on the turntable, or null once its last track has ended. */
export function appNow(latest: LatestSide | null, records: OwnedRecord[], now: Date) {
  if (!latest || latest.tracks.length === 0) return null
  const endOf = (t: LatestSide['tracks'][number]) => t.startedAt.getTime() + t.durationS * 1000
  const endsAt = Math.max(...latest.tracks.map(endOf))
  if (endsAt <= now.getTime()) return null
  const record = records.find((r) => r.record_copy_id === latest.copyId)
  return {
    play_id: latest.playId,
    record_copy_id: latest.copyId,
    title: record?.title ?? latest.albumName,
    artist: record?.artist ?? null,
    cover_url: record?.cover_url ?? null,
    side: latest.side,
    next_side: record ? sideAfter(sidesOf(record), latest.side) : null,
    started_at: latest.startedAt.toISOString(),
    ends_at: new Date(endsAt).toISOString(),
    /** Undo works until here: the first track may go to Last.fm once it has ended. */
    undo_until: new Date(endOf(latest.tracks[0])).toISOString(),
    tracks: latest.tracks.map((t) => ({
      position: t.position, title: t.trackName, artist: t.artistName,
      starts_at: t.startedAt.toISOString(), length_s: t.durationS,
    })),
  }
}
