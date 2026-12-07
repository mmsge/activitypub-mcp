// Finding plays that could have been a record on the turntable (ADR 0080).
//
// A whole album played in order leaves one run of scrobbles with the same album name.
// This walks scrobbles oldest first and cuts them into such runs; a person then decides
// which runs were vinyl. It never decides for him: Last.fm cannot tell a record from a
// stream, so a run is a candidate, not a play.

export interface CandidateScrobble {
  playedAt: Date
  track: string
  artist: string
  album: string | null
}

export interface AlbumRun {
  album: string
  /** The credit most tracks carry; a featured track files under its own. */
  artist: string
  startedAt: Date
  /** When the last track of the run started. */
  endedAt: Date
  tracks: string[]
}

/** Longest gap between two track starts inside one run: a long track plus a side flip. */
export const MAX_GAP_MS = 25 * 60_000
/** The same track again within this is one play scrobbled twice, not a second play. */
export const DOUBLE_SCROBBLE_MS = 60_000

const norm = (s: string) => s.trim().toLowerCase()

function mostCommon(values: string[]): string {
  const counts = new Map<string, number>()
  for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1)
  let best = values[0]
  for (const v of values) if ((counts.get(v) ?? 0) > (counts.get(best) ?? 0)) best = v
  return best
}

/**
 * Cut scrobbles (oldest first) into runs of one album. A run ends when the album changes,
 * when more than MAX_GAP_MS passes between two tracks, or when a track already in the run
 * comes back, which is the record starting over. Runs shorter than `minTracks` distinct
 * tracks are dropped.
 */
export function findAlbumRuns(scrobbles: CandidateScrobble[], minTracks = 5): AlbumRun[] {
  const runs: AlbumRun[] = []
  type Open = { album: string; artists: string[]; tracks: string[]; seen: Set<string>; start: Date; last: Date; lastTrack: string }
  let cur: Open | null = null

  const close = () => {
    if (cur && cur.tracks.length >= minTracks) {
      runs.push({ album: cur.album, artist: mostCommon(cur.artists), startedAt: cur.start, endedAt: cur.last, tracks: cur.tracks })
    }
    cur = null
  }

  for (const s of scrobbles) {
    if (!s.album) { close(); continue }
    const key = norm(s.track)
    if (cur) {
      const c: Open = cur
      const gap = s.playedAt.getTime() - c.last.getTime()
      if (c.album === s.album && key === c.lastTrack && gap <= DOUBLE_SCROBBLE_MS) continue
      if (c.album !== s.album || gap > MAX_GAP_MS || c.seen.has(key)) close()
    }
    if (!cur) {
      cur = { album: s.album, artists: [], tracks: [], seen: new Set(), start: s.playedAt, last: s.playedAt, lastTrack: '' }
    }
    const c: Open = cur
    c.artists.push(s.artist)
    c.tracks.push(s.track)
    c.seen.add(key)
    c.last = s.playedAt
    c.lastTrack = key
  }
  close()
  return runs
}

// ---- Owned records (ADR 0081) ----------------------------------------------------------
//
// A single is one or two tracks, so it never makes an album run. Matching scrobbles against
// the records Markus owns in Tekaren finds those plays too, and names the copy. Still only
// suggestions: owning a record and streaming its song leave the same scrobble.

export interface OwnedRecord {
  record_copy_id: number
  title: string
  artist: string | null
  album_title: string | null
  format: string
  /** How far to trust the tracks (Tekaren ADR 0071): 'release', 'representative' (a stand-in
   * from the release group), 'manual', or null with none. Absent on an older Tekaren. */
  tracklist_source?: string | null
  tracks: { position?: number | null; number: string | null; title: string; length_s?: number | null }[]
}

export interface OwnedRun {
  record: OwnedRecord
  /** The Last.fm album most tracks carry, or the record title when they carry none. */
  album: string
  artist: string
  startedAt: Date
  endedAt: Date
  tracks: string[]
}

/**
 * A title or name reduced for matching: case, accents, curly quotes, a trailing
 * "(feat. …)", "- Remastered 2011" or "(Remastered)" and punctuation do not count. Letters like ø and æ
 * are kept, since they are not accents.
 */
export function matchKey(s: string | null | undefined): string {
  return String(s ?? '')
    .toLowerCase()
    .normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .replace(/[’‘`´]/g, "'")
    .replace(/\s*[([](feat|ft|with|med)\.?\s[^)\]]*[)\]]/g, '')
    .replace(/\s+-\s+(\d{4}\s+)?(remaster(ed)?|single version|radio edit|mono|stereo)\b.*$/g, '')
    .replace(/\s*[([](\d{4}\s+)?(remaster(ed)?|single version|radio edit|mono|stereo)\b[^)\]]*[)\]]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
}

/** "Maisie Peters & Julia Michaels" is a Maisie Peters track. */
export function artistMatches(scrobbleArtist: string, recordArtist: string | null): boolean {
  const a = matchKey(scrobbleArtist)
  const b = matchKey(recordArtist)
  if (!a || !b) return false
  return a === b || a.startsWith(`${b} `) || b.startsWith(`${a} `)
}

function recordNames(r: OwnedRecord): string[] {
  return [matchKey(r.title), matchKey(r.album_title)].filter(Boolean)
}

/**
 * Which owned record a scrobble could be from, or null. A record with a tracklist matches
 * on the track; one without (not identified yet) matches on the album name. When a song is
 * on more than one record, the one whose title is the scrobble's album wins, then the one
 * already playing, then the shortest record, since a lone song is most often the single.
 */
export function recordFor(s: CandidateScrobble, records: OwnedRecord[], playing: OwnedRecord | null = null): OwnedRecord | null {
  const track = matchKey(s.track)
  const album = matchKey(s.album)
  const hits = records.filter((r) => {
    if (!artistMatches(s.artist, r.artist)) return false
    if (r.tracks.length) return r.tracks.some((t) => matchKey(t.title) === track)
    return Boolean(album) && recordNames(r).includes(album)
  })
  if (hits.length <= 1) return hits[0] ?? null
  const byAlbum = hits.find((r) => album && recordNames(r).includes(album))
  if (byAlbum) return byAlbum
  if (playing && hits.includes(playing)) return playing
  return [...hits].sort((a, b) => a.tracks.length - b.tracks.length)[0]
}

/**
 * Cut scrobbles (oldest first) into runs of one owned record, of any length: one track of a
 * single is a run. The same rules as findAlbumRuns end a run: another record, a gap over
 * MAX_GAP_MS, or a track coming back.
 */
export function findOwnedRuns(scrobbles: CandidateScrobble[], records: OwnedRecord[]): OwnedRun[] {
  const runs: OwnedRun[] = []
  if (!records.length) return runs
  type Open = { record: OwnedRecord; albums: string[]; artists: string[]; tracks: string[]; seen: Set<string>; start: Date; last: Date; lastTrack: string }
  let cur: Open | null = null

  const close = () => {
    if (cur) {
      const albums = cur.albums.filter((a) => recordNames(cur!.record).includes(matchKey(a)))
      runs.push({
        record: cur.record,
        album: albums.length ? mostCommon(albums) : (cur.record.album_title ?? cur.record.title),
        artist: mostCommon(cur.artists),
        startedAt: cur.start,
        endedAt: cur.last,
        tracks: cur.tracks,
      })
    }
    cur = null
  }

  for (const s of scrobbles) {
    const open = cur as Open | null
    const record = recordFor(s, records, open?.record ?? null)
    if (!record) { close(); continue }
    const key = matchKey(s.track)
    if (open) {
      const gap = s.playedAt.getTime() - open.last.getTime()
      if (open.record === record && key === open.lastTrack && gap <= DOUBLE_SCROBBLE_MS) continue
      if (open.record !== record || gap > MAX_GAP_MS || open.seen.has(key)) close()
    }
    if (!cur) cur = { record, albums: [], artists: [], tracks: [], seen: new Set(), start: s.playedAt, last: s.playedAt, lastTrack: '' }
    const c = cur as Open
    if (s.album) c.albums.push(s.album)
    c.artists.push(s.artist)
    c.tracks.push(s.track)
    c.seen.add(key)
    c.last = s.playedAt
    c.lastTrack = key
  }
  close()
  return runs
}

/** The owned record an album run is a play of, if any: same artist, and the album is its title. */
export function recordForAlbumRun(run: AlbumRun, records: OwnedRecord[]): OwnedRecord | null {
  const album = matchKey(run.album)
  return records.find((r) => artistMatches(run.artist, r.artist) && recordNames(r).includes(album)) ?? null
}

/**
 * Scrobbles found by a free search, cut into listening sessions: one artist, no gap over
 * MAX_GAP_MS, ending when a track comes back. For what no other rule catches, like a single
 * not in Tekaren yet.
 */
export function findSearchRuns(scrobbles: CandidateScrobble[]): AlbumRun[] {
  const runs: AlbumRun[] = []
  type Open = { artist: string; albums: string[]; tracks: string[]; seen: Set<string>; start: Date; last: Date; lastTrack: string }
  let cur: Open | null = null
  const close = () => {
    if (cur) runs.push({ album: cur.albums.length ? mostCommon(cur.albums) : cur.tracks[0], artist: cur.artist, startedAt: cur.start, endedAt: cur.last, tracks: cur.tracks })
    cur = null
  }
  for (const s of scrobbles) {
    const key = matchKey(s.track)
    const open = cur as Open | null
    if (open) {
      const gap = s.playedAt.getTime() - open.last.getTime()
      if (key === open.lastTrack && gap <= DOUBLE_SCROBBLE_MS) continue
      if (!artistMatches(s.artist, open.artist) || gap > MAX_GAP_MS || open.seen.has(key)) close()
    }
    if (!cur) cur = { artist: s.artist, albums: [], tracks: [], seen: new Set(), start: s.playedAt, last: s.playedAt, lastTrack: '' }
    const c = cur as Open
    if (s.album) c.albums.push(s.album)
    c.tracks.push(s.track)
    c.seen.add(key)
    c.last = s.playedAt
    c.lastTrack = key
  }
  close()
  return runs
}
