// Which scrobbles make up a vinyl play, and which nearby ones probably belong to it (ADR 0082).
//
// A play's scrobbles used to be its album's scrobbles inside its window, matched on the album
// name only (ADR 0079). A track Last.fm files under another album ("Santa Tell Me" under its
// own single) or under none (a B side) dropped out. Now a play is the album-rule scrobbles,
// plus the ones a person attached, minus the ones they excluded. The scrobbles themselves are
// never touched: this module only decides membership, from rows the caller reads.
//
// Everything here is pure, so the rules can be tested without a database.

import { matchKey, recordArtistMatches, DOUBLE_SCROBBLE_MS } from './vinyl-candidates.js'

/** A play with no `ended_at` takes its album's scrobbles for two hours, longer than any LP. */
export const OPEN_PLAY_MS = 2 * 60 * 60_000
/** How far either side of a play the suggestions and the attach list look by default. */
export const NEARBY_MS = 30 * 60_000
/**
 * A matching scrobble this close to the previous track of the play continues it: the next
 * song on the record, filed under another album. Further away it is "nearby, outside the
 * play" and left for a person to decide, since a stream of the same song looks the same.
 */
export const CONTINUES_MS = 10 * 60_000

export interface PlayShape {
  id: string
  album: string
  startedAt: Date
  endedAt: Date | null
  side: string | null
}

export interface PlayScrobble {
  id: string
  playedAt: Date
  track: string
  artist: string
  album: string | null
}

export type LinkKind = 'attached' | 'excluded'

/**
 * A row of `vinyl_play_scrobbles`, with the scrobble as it stands now (null when it is no
 * longer in the archive) and as it was when linked.
 */
export interface PlayLink {
  scrobbleId: string
  kind: LinkKind
  snapshot: Omit<PlayScrobble, 'id'>
  current: PlayScrobble | null
}

export interface Member {
  scrobble_id: string
  played_at: string
  track: string
  artist: string
  /** The album tag Last.fm gave it, or null for none. */
  album: string | null
  /** 'album_rule': the play's album inside its window. 'attached': added by a person. */
  how: 'album_rule' | 'attached'
  /** Attached, but the scrobble is no longer in the archive (removed or renamed upstream). */
  missing: boolean
}

/**
 * The start of a play's window, cut to the whole second. Last.fm stamps a scrobble in whole
 * seconds, and a side started on the phone is stamped with the tap's milliseconds, so its
 * first track (scrobbled at that very second) would otherwise fall just before the play.
 */
export const windowStart = (startedAt: Date) => new Date(Math.floor(startedAt.getTime() / 1000) * 1000)

export function albumRuleWindow(play: Pick<PlayShape, 'startedAt' | 'endedAt'>) {
  return { from: windowStart(play.startedAt), to: play.endedAt ?? new Date(play.startedAt.getTime() + OPEN_PLAY_MS) }
}

/**
 * Whether two album names are the same but for case. A play from a side takes Tekaren's
 * spelling ("in the Key of"), and Last.fm files its scrobbles under its own ("In The Key Of").
 * Case only: a "(Deluxe)" or another edition stays another album. The query in
 * `albumRuleFor` says the same in SQL, so the two must change together.
 */
export const sameAlbum = (a: string | null, b: string | null) =>
  a !== null && b !== null && a.toLowerCase() === b.toLowerCase()

/** Whether ADR 0079's rule alone puts a scrobble in the play: its album, inside the window. */
export function inAlbumRule(play: Pick<PlayShape, 'album' | 'startedAt' | 'endedAt'>, s: Pick<PlayScrobble, 'album' | 'playedAt'>): boolean {
  if (!sameAlbum(s.album, play.album)) return false
  const { from, to } = albumRuleWindow(play)
  const t = s.playedAt.getTime()
  return t >= from.getTime() && t <= to.getTime()
}

function member(s: Omit<PlayScrobble, 'id'> & { id: string }, how: Member['how'], missing = false): Member {
  return {
    scrobble_id: s.id, played_at: s.playedAt.toISOString(), track: s.track, artist: s.artist,
    album: s.album, how, missing,
  }
}

const byTime = (a: { played_at: string }, b: { played_at: string }) => a.played_at.localeCompare(b.played_at)

/**
 * The scrobbles of a play, in play order: the album-rule ones among `scrobbles` that are not
 * excluded, and every attached one. `excluded` lists the album-rule ones a person took out,
 * so they can be put back.
 */
export function playMembers(play: PlayShape, scrobbles: PlayScrobble[], links: PlayLink[]) {
  const excludedIds = new Set(links.filter((l) => l.kind === 'excluded').map((l) => l.scrobbleId))
  const attached = links.filter((l) => l.kind === 'attached')
  const attachedIds = new Set(attached.map((l) => l.scrobbleId))
  const seen = new Set<string>()
  const members: Member[] = []
  const excluded: Member[] = []
  for (const s of scrobbles) {
    if (seen.has(s.id) || !inAlbumRule(play, s)) continue
    seen.add(s.id)
    if (attachedIds.has(s.id)) continue
    if (excludedIds.has(s.id)) excluded.push(member(s, 'album_rule'))
    else members.push(member(s, 'album_rule'))
  }
  for (const l of attached) {
    members.push(l.current
      ? member(l.current, 'attached')
      : member({ id: l.scrobbleId, ...l.snapshot }, 'attached', true))
  }
  return { members: members.sort(byTime), excluded: excluded.sort(byTime) }
}

/**
 * How many plays of tracks the members are: a scrobble that is still in the archive counts,
 * and the same track scrobbled twice within a minute (a player's double scrobble) counts once.
 */
export function countPlays(members: Member[]): number {
  const last = new Map<string, number>()
  let n = 0
  for (const m of [...members].sort(byTime)) {
    if (m.missing) continue
    const key = matchKey(m.track)
    const at = Date.parse(m.played_at)
    const prev = last.get(key)
    last.set(key, at)
    if (prev !== undefined && at - prev <= DOUBLE_SCROBBLE_MS) continue
    n++
  }
  return n
}

// ---- The record's tracklist -------------------------------------------------------------

export interface RecordTrack {
  position?: number | null
  number: string | null
  title: string
}

const SIDE_NUMBER = /^([A-Z])\d*$/i

/**
 * The tracks of one side, when the play is one side and the tracklist numbers by side
 * (A, B, A1, B2). Otherwise the whole record, and `bySide` false says so.
 */
export function sideTracks(tracks: RecordTrack[], side: string | null): { tracks: RecordTrack[]; bySide: boolean } {
  if (!side || !tracks.length || !tracks.every((t) => t.number && SIDE_NUMBER.test(t.number.trim()))) {
    return { tracks, bySide: false }
  }
  const one = tracks.filter((t) => t.number!.trim()[0].toUpperCase() === side.toUpperCase())
  return one.length ? { tracks: one, bySide: true } : { tracks, bySide: false }
}

/** A tag that makes it another recording of the song: live, acoustic, a remix, a version. */
const VERSION_TAG = /\s*(?:[([][^)\]]*\b(?:live|acoustic|akustisk|unplugged|remix|mix|version|versjon|demo|instrumental|session|reprise|rework|edit)\b[^)\]]*[)\]]|\s[-–]\s.*\b(?:live|acoustic|akustisk|unplugged|remix|mix|version|versjon|demo|instrumental|session|reprise|rework|edit)\b.*)\s*$/i

/** The song without any version tag, for telling "the same song, another recording". */
export function songKey(title: string): string {
  return matchKey(title.replace(VERSION_TAG, ''))
}

/**
 * How a scrobbled title relates to a track on the record: 'same' by the ADR 0081 rules
 * (case, accents, curly quotes, feat. and remaster tags ignored), 'version' when only a
 * version tag sets them apart ("Santa Tell Me - Live"), or null.
 */
export function trackMatch(scrobbled: string, onRecord: string): 'same' | 'version' | null {
  if (matchKey(scrobbled) === matchKey(onRecord)) return 'same'
  const a = songKey(scrobbled)
  return a && a === songKey(onRecord) ? 'version' : null
}

/** The record's track a scrobble is, preferring an exact match over another version. */
export function trackFor(title: string, tracks: RecordTrack[]): { track: RecordTrack; version: boolean } | null {
  let version: RecordTrack | null = null
  for (const t of tracks) {
    const m = trackMatch(title, t.title)
    if (m === 'same') return { track: t, version: false }
    if (m === 'version' && !version) version = t
  }
  return version ? { track: version, version: true } : null
}

export const trackLabel = (t: RecordTrack, i?: number) => t.number?.trim() || String(t.position ?? (i ?? 0) + 1)

export interface TrackHeard {
  position: number
  number: string | null
  title: string
  /** Plays of the track in this play; a double scrobble within a minute counts once. */
  times: number
}

/** Each track of the record, marked with how often this play heard it. */
export function completeness(tracks: RecordTrack[], members: Member[]) {
  const counted = members.filter((m) => !m.missing).sort(byTime)
  const heard: TrackHeard[] = tracks.map((t, i) => {
    let times = 0
    let last: number | null = null
    for (const m of counted) {
      if (!trackMatch(m.track, t.title)) continue
      const at = Date.parse(m.played_at)
      if (last === null || at - last > DOUBLE_SCROBBLE_MS) times++
      last = at
    }
    return { position: t.position ?? i + 1, number: t.number, title: t.title, times }
  })
  const missing = heard.filter((h) => h.times === 0)
  return { tracks: heard, heard: heard.length - missing.length, total: heard.length, missing }
}

/** «7 av 7 spor», or «1 av 2 spor, manglar B: miss this christmas». */
export function completenessLabel(c: ReturnType<typeof completeness>): string {
  const head = `${c.heard} av ${c.total} spor`
  if (!c.missing.length) return head
  const list = c.missing.map((t) => `${trackLabel(t)}: ${t.title}`).join(', ')
  return `${head}, manglar ${list}`
}

// ---- Suggestions -------------------------------------------------------------------------

export interface TakenBy { id: string; album: string; started_at: string }

export interface Suggestion {
  scrobble_id: string
  played_at: string
  track: string
  artist: string
  album: string | null
  record_track: { number: string | null; title: string; position: number }
  /** 'inside': part of the play's run of tracks. 'nearby': near it, but maybe a stream. */
  where: 'inside' | 'nearby'
  /** Another recording of the song (live, acoustic, a remix): a person decides. */
  version: boolean
  /** The other play that already has this scrobble, if any. It cannot be attached here. */
  taken_by: TakenBy | null
  /** Whether «Legg til alle» takes it: inside the play, the same recording, not taken. */
  in_accept_all: boolean
  /** Why it matched, for the person deciding. */
  reason: string
}

export interface SuggestInput {
  play: PlayShape
  members: Member[]
  /** Every scrobble from the play's start minus NEARBY_MS to its end plus NEARBY_MS. */
  nearby: PlayScrobble[]
  tracks: RecordTrack[]
  recordArtist: string | null
  /** Scrobbles other plays already have, by scrobble id. */
  takenBy: Map<string, TakenBy>
}

/** The play's span: its start, to its end or its last track, whichever is later. */
export function playSpan(play: PlayShape, members: Member[]) {
  const times = members.filter((m) => !m.missing).map((m) => Date.parse(m.played_at))
  const from = Math.min(play.startedAt.getTime(), ...times)
  const to = Math.max(play.endedAt?.getTime() ?? play.startedAt.getTime(), ...times)
  return { from: new Date(from), to: new Date(to) }
}

/**
 * The scrobbles near a play that are tracks on its record and not yet in it, whatever their
 * album tag. One inside the play's span, or chained to it by tracks no more than
 * CONTINUES_MS apart, is the play going on. One further out is "nearby", and one of a
 * track the play already heard is the record starting over, a new play (ADR 0080), so it
 * is not suggested at all. The same track twice inside the span is a needle lifted back,
 * and both are suggested.
 */
export function suggestScrobbles(input: SuggestInput): Suggestion[] {
  const { play, members, tracks, recordArtist, takenBy } = input
  const { tracks: sideList } = sideTracks(tracks, play.side)
  if (!sideList.length) return []
  const memberIds = new Set(members.map((m) => m.scrobble_id))
  const span = playSpan(play, members)
  const heardSongs = new Set(members.filter((m) => !m.missing).map((m) => songKey(m.track)))

  const hits = [...input.nearby]
    .filter((s) => !memberIds.has(s.id))
    .filter((s) => !recordArtist || recordArtistMatches(s.artist, recordArtist))
    .map((s) => ({ s, hit: trackFor(s.track, sideList) }))
    .filter((x): x is { s: PlayScrobble; hit: NonNullable<ReturnType<typeof trackFor>> } => x.hit !== null)
    .sort((a, b) => a.s.playedAt.getTime() - b.s.playedAt.getTime())

  // Chain outwards from the span: forwards from its end, backwards from its start.
  const inside = new Set<string>()
  let edge = span.to.getTime()
  for (const { s } of hits) {
    const t = s.playedAt.getTime()
    if (t >= span.from.getTime() && t <= span.to.getTime()) { inside.add(s.id); continue }
    if (t > span.to.getTime() && t - edge <= CONTINUES_MS) { inside.add(s.id); edge = t }
  }
  edge = span.from.getTime()
  for (const { s } of [...hits].reverse()) {
    const t = s.playedAt.getTime()
    if (t < span.from.getTime() && edge - t <= CONTINUES_MS) { inside.add(s.id); edge = t }
  }

  const out: Suggestion[] = []
  for (const { s, hit } of hits) {
    const t = s.playedAt.getTime()
    const within = t >= span.from.getTime() && t <= span.to.getTime()
    const where = inside.has(s.id) ? 'inside' : 'nearby'
    // Outside the span, a track the play already heard is the record again: a new play.
    if (!within && heardSongs.has(songKey(s.track))) continue
    const taken = takenBy.get(s.id) ?? null
    const idx = tracks.indexOf(hit.track)
    const position = hit.track.position ?? idx + 1
    const tag = s.album ? `scrobbla under albumet ${s.album}` : 'scrobbla utan album'
    const reason = [
      `spor ${trackLabel(hit.track, idx)} på plata`,
      tag,
      hit.version ? 'ein annan versjon' : null,
      where === 'nearby' ? 'like ved, utanfor avspelinga' : null,
    ].filter(Boolean).join(', ')
    out.push({
      scrobble_id: s.id,
      played_at: s.playedAt.toISOString(),
      track: s.track,
      artist: s.artist,
      album: s.album,
      record_track: { number: hit.track.number, title: hit.track.title, position },
      where,
      version: hit.version,
      taken_by: taken,
      in_accept_all: where === 'inside' && !hit.version && !taken,
      reason,
    })
  }
  return out
}
