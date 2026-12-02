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
