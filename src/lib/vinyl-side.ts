import { isCompilationCredit, matchKey, recordNames, type OwnedRecord } from './vinyl-candidates.js'

/**
 * A vinyl side, from "started side A of Florescence" to the tracks Last.fm gets (ADR 0086).
 *
 * Pure: no clock, no network, no database. The tool and the route hand in the shelf, the
 * lengths and `now`; this decides which record, which tracks, and when each one starts.
 */

/** How long it takes to lower the arm after saying so. The side's start is "now" minus this. */
export const ARM_LEAD_S = 20
/** A track with no known length is assumed to be 3:30, and the reply says so. */
export const FALLBACK_LENGTH_S = 210
/** "This record" means the last one started, if that was this recent (open question 2). */
export const RECENT_RECORD_MS = 2 * 60 * 60_000
/** A side may be said to have started this long ago at most. Longer is a different question. */
export const MAX_START_AGO_MS = 3 * 60 * 60_000

type Track = OwnedRecord['tracks'][number] & { side?: string | null }
export type SideRecord = OwnedRecord & { sides?: string[] | null; tracks: Track[] }

const SIDE_OF_NUMBER = /^([A-Z])\d{0,2}$/

/**
 * The side a printed track number names, the same rule as Tekaren's ADR 0074. Read here too
 * so the flow works against a Tekaren that does not send `side` yet.
 */
export function sideOf(number: string | null | undefined): string | null {
  if (!number) return null
  const m = SIDE_OF_NUMBER.exec(number.trim().toUpperCase())
  return m ? m[1] : null
}

export function trackSide(t: Track): string | null {
  return t.side ?? sideOf(t.number)
}

/** The record's sides in order, or null unless every track names one. */
export function sidesOf(record: SideRecord): string[] | null {
  if (record.tracks.length === 0) return null
  const sides = record.tracks.map(trackSide)
  if (sides.some((s) => s === null)) return null
  return [...new Set(sides as string[])]
}

function positionOf(t: Track, i: number): number {
  return t.position ?? i + 1
}

// ---- Which record --------------------------------------------------------------------

export type RecordMatch =
  | { kind: 'one'; record: SideRecord }
  | { kind: 'many'; records: SideRecord[] }
  | { kind: 'none' }

/**
 * The owned record a spoken title names. An exact title (or album title, or "artist -
 * title") wins outright; otherwise every record whose title, album or artist contains the
 * words. Two or more is a question for Markus, never a pick.
 */
export function findRecord(records: SideRecord[], query: string): RecordMatch {
  const q = matchKey(query)
  if (!q) return { kind: 'none' }
  const names = (r: SideRecord) => [r.title, r.album_title ?? ''].map(matchKey).filter(Boolean)
  const exact = records.filter((r) =>
    names(r).includes(q) || names(r).some((n) => matchKey(`${r.artist ?? ''} ${n}`) === q))
  const pick = exact.length > 0 ? exact : records.filter((r) => {
    const hay = matchKey(`${r.artist ?? ''} ${r.title} ${r.album_title ?? ''}`)
    return q.split(' ').every((w) => hay.includes(w))
  })
  if (pick.length === 1) return { kind: 'one', record: pick[0] }
  if (pick.length > 1) return { kind: 'many', records: pick }
  return { kind: 'none' }
}

// ---- Which tracks ----------------------------------------------------------------------

export interface SideTrack {
  position: number
  number: string | null
  title: string
  lengthS: number | null
}

export type SideTracks =
  | { kind: 'tracks'; tracks: SideTrack[]; from: 'tekaren' | 'given' }
  | { kind: 'no_tracklist' }
  | { kind: 'no_such_side'; sides: string[] }
  | { kind: 'unknown_positions'; positions: number[] }
  | { kind: 'needs_split'; proposal: Record<string, number[]> }

function asSideTrack(t: Track, i: number): SideTrack {
  return { position: positionOf(t, i), number: t.number, title: t.title, lengthS: t.length_s ?? null }
}

/**
 * The tracks on one side. From the record's own split when every track names a side; from
 * `positions` when Markus has just said which tracks they are; otherwise a proposal to ask
 * about (open question 3: ask once, never guess and go).
 */
export function sideTracks(
  record: SideRecord,
  side: string,
  positions?: number[],
  extraLengths: Map<number, number> = new Map(),
): SideTracks {
  if (record.tracks.length === 0) return { kind: 'no_tracklist' }
  if (positions && positions.length > 0) {
    const byPos = new Map(record.tracks.map((t, i) => [positionOf(t, i), asSideTrack(t, i)]))
    const missing = positions.filter((p) => !byPos.has(p))
    if (missing.length > 0) return { kind: 'unknown_positions', positions: missing }
    return { kind: 'tracks', tracks: positions.map((p) => byPos.get(p)!), from: 'given' }
  }
  const sides = sidesOf(record)
  if (sides) {
    if (!sides.includes(side)) return { kind: 'no_such_side', sides }
    const tracks = record.tracks
      .map((t, i) => ({ t, i }))
      .filter(({ t }) => trackSide(t) === side)
      .map(({ t, i }) => asSideTrack(t, i))
    return { kind: 'tracks', tracks, from: 'tekaren' }
  }
  return { kind: 'needs_split', proposal: proposeSplit(record, extraLengths) }
}

/** Over this, with every length known, a record is proposed as a double LP. */
const DOUBLE_LP_S = 55 * 60

/**
 * A split to ask about: the record cut into sides of about equal running time, keeping track
 * order. Two sides, or four when every length is known and the record runs over 55 minutes
 * (a double LP). Unknown lengths count as the fallback, which is fine for a question and
 * never used as an answer, but never alone makes a record a double.
 */
export function proposeSplit(record: SideRecord, extraLengths: Map<number, number> = new Map()): Record<string, number[]> {
  const tracks = record.tracks.map((t, i) => {
    const pos = positionOf(t, i)
    const known = t.length_s || extraLengths.get(pos) || null
    return { pos, len: known ?? FALLBACK_LENGTH_S, known: known !== null }
  })
  const total = tracks.reduce((a, t) => a + t.len, 0)
  const allKnown = tracks.every((t) => t.known)
  const count = allKnown && total > DOUBLE_LP_S && tracks.length >= 4 ? 4 : Math.min(2, tracks.length)
  const letters = 'ABCD'.slice(0, count).split('')
  const out: Record<string, number[]> = Object.fromEntries(letters.map((l) => [l, []]))
  let elapsed = 0
  let sideIdx = 0
  tracks.forEach((t, i) => {
    const remainingTracks = tracks.length - i
    const remainingSides = count - sideIdx
    // Move on when this side has passed its share, but always leave a track for every side.
    const boundary = (total * (sideIdx + 1)) / count
    if (sideIdx < count - 1 && out[letters[sideIdx]].length > 0
      && (elapsed + t.len / 2 > boundary || remainingTracks < remainingSides)) {
      sideIdx++
    }
    out[letters[sideIdx]].push(t.pos)
    elapsed += t.len
  })
  return out
}

/** The proposal as the tracklist lines Tekaren's set_record_tracks takes ("A1 Title 3:24"). */
export function splitAsTracklist(record: SideRecord, split: Record<string, number[]>): string[] {
  const byPos = new Map(record.tracks.map((t, i) => [positionOf(t, i), t]))
  const lines: string[] = []
  for (const [side, positions] of Object.entries(split)) {
    positions.forEach((p, n) => {
      const t = byPos.get(p)
      if (!t) return
      const len = t.length_s ? ` ${Math.floor(t.length_s / 60)}:${String(t.length_s % 60).padStart(2, '0')}` : ''
      lines.push(`${side}${n + 1} ${t.title}${len}`)
    })
  }
  return lines
}

// ---- When ------------------------------------------------------------------------------

export type StartResult = { ok: true; startedAt: Date } | { ok: false; error: string }

/**
 * When the side started. Given outright, or minutes ago, or by default "now" minus the time
 * it takes to lower the arm. Never in the future and, unless `past`, never more than three
 * hours back.
 */
export function resolveStart(opts: { startedAt?: string; minutesAgo?: number; now: Date; past?: boolean }): StartResult {
  const { now } = opts
  let at: Date
  if (opts.startedAt) {
    at = new Date(opts.startedAt)
    if (Number.isNaN(at.getTime())) return { ok: false, error: 'started_at is not a time' }
  } else if (opts.minutesAgo !== undefined) {
    at = new Date(now.getTime() - opts.minutesAgo * 60_000)
  } else {
    at = new Date(now.getTime() - ARM_LEAD_S * 1000)
  }
  if (at.getTime() > now.getTime() + 60_000) return { ok: false, error: 'a side cannot start in the future' }
  if (!opts.past && now.getTime() - at.getTime() > MAX_START_AGO_MS) {
    return { ok: false, error: 'a side started more than three hours ago is not a side in progress' }
  }
  return { ok: true, startedAt: at > now ? now : at }
}

export interface ScheduledTrack extends SideTrack {
  startedAt: Date
  durationS: number
  lengthSource: 'tekaren' | 'lastfm' | 'fallback'
}

/**
 * Each track's start: the side's start plus the lengths before it. Gaps between tracks are
 * ignored; over a 20 minute side they add up to well under a minute.
 */
export function scheduleSide(
  tracks: SideTrack[],
  startedAt: Date,
  lastfmLengths: Map<number, number> = new Map(),
): ScheduledTrack[] {
  let t = startedAt.getTime()
  return tracks.map((track) => {
    const fromLastfm = lastfmLengths.get(track.position)
    const [durationS, lengthSource] = track.lengthS && track.lengthS > 0
      ? [track.lengthS, 'tekaren' as const]
      : fromLastfm && fromLastfm > 0
        ? [fromLastfm, 'lastfm' as const]
        : [FALLBACK_LENGTH_S, 'fallback' as const]
    const scheduled = { ...track, startedAt: new Date(t), durationS, lengthSource }
    t += durationS * 1000
    return scheduled
  })
}

// ---- Compilations (ADR 0089) ---------------------------------------------------------

/** A compilation record: «Various Artists» on the sleeve, each track by its own artist. */
export function isCompilation(record: SideRecord): boolean {
  return isCompilationCredit(record.artist)
}

/** One artist, track and album as the archive holds them, with how often and how lately. */
export interface ArchivedTrackArtist {
  artist: string
  track: string
  album: string | null
  plays: number
  lastPlayedAt: Date
}

/**
 * Each track's artist on a compilation, from how Last.fm filed the same track on the same
 * album in the archive. Only a scrobble on the record's own album counts: on a title alone,
 * any artist's song of that name would match (the ADR 0084 guard). The most played spelling
 * wins, then the most recent. A track the archive has never seen on this album is left out,
 * and the caller asks; nothing is guessed.
 */
export function placeArtists(record: SideRecord, tracks: SideTrack[], archive: ArchivedTrackArtist[]): Map<number, string> {
  const albums = new Set(recordNames(record))
  // Plays are summed per artist across the spellings of a title and an album ("City Of Stars",
  // "City of Stars"), so one artist's plays are not split and outvoted.
  const tally = new Map<string, Map<string, { plays: number; last: Date }>>()
  for (const row of archive) {
    if (!albums.has(matchKey(row.album))) continue
    const key = matchKey(row.track)
    const byArtist = tally.get(key) ?? new Map<string, { plays: number; last: Date }>()
    const t = byArtist.get(row.artist) ?? { plays: 0, last: new Date(0) }
    byArtist.set(row.artist, { plays: t.plays + row.plays, last: row.lastPlayedAt > t.last ? row.lastPlayedAt : t.last })
    tally.set(key, byArtist)
  }
  const best = new Map<string, { artist: string }>()
  for (const [key, byArtist] of tally) {
    let pick: { artist: string; plays: number; last: Date } | null = null
    for (const [artist, t] of byArtist) {
      if (!pick || t.plays > pick.plays || (t.plays === pick.plays && t.last > pick.last)) pick = { artist, ...t }
    }
    if (pick) best.set(key, pick)
  }
  const out = new Map<number, string>()
  for (const t of tracks) {
    const hit = best.get(matchKey(t.title))
    if (hit) out.set(t.position, hit.artist)
  }
  return out
}

/** The artist to scrobble a record's tracks under, or null when the sleeve has no single one. */
export function scrobbleArtist(record: SideRecord): string | null {
  const a = record.artist?.trim()
  if (!a || isCompilationCredit(a)) return null
  return a
}

// ---- Stopping and flipping (ADR 0087) ----------------------------------------------

/**
 * A track lifted mid-play still counts once it has played half its length or four minutes,
 * Last.fm's own rule for when a play is a scrobble.
 */
export const SCROBBLE_MIN_S = 4 * 60

export interface QueuedTrack {
  id: string
  startedAt: Date
  durationS: number
}

export type CutAction =
  | { id: string; action: 'drop' }
  | { id: string; action: 'shorten'; durationS: number }

/**
 * What a stop at `at` does to a side's queued tracks. A track not started by then is dropped.
 * The track playing at `at` is kept, shortened to what played so it goes out at once, if it
 * played enough to count; otherwise it is dropped. Tracks already over are left to send.
 */
export function cutPlan(tracks: QueuedTrack[], at: Date): CutAction[] {
  const out: CutAction[] = []
  for (const t of tracks) {
    const start = t.startedAt.getTime()
    const end = start + t.durationS * 1000
    if (start >= at.getTime()) {
      out.push({ id: t.id, action: 'drop' })
    } else if (end > at.getTime()) {
      const played = Math.floor((at.getTime() - start) / 1000)
      out.push(played >= Math.min(t.durationS / 2, SCROBBLE_MIN_S)
        ? { id: t.id, action: 'shorten', durationS: Math.max(played, 1) }
        : { id: t.id, action: 'drop' })
    }
  }
  return out
}

/** A side said to be already over: it started its total length before it ended. */
export function startFromEnd(durationsS: number[], endedAt: Date): Date {
  const total = durationsS.reduce((a, d) => a + d, 0)
  return new Date(endedAt.getTime() - total * 1000)
}
