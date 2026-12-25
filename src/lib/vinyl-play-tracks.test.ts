import { describe, it, expect } from 'vitest'
import {
  completeness, completenessLabel, countPlays, inAlbumRule, playMembers, sideTracks, songKey,
  suggestScrobbles, trackMatch, type PlayLink, type PlayScrobble, type PlayShape, type RecordTrack,
} from './vinyl-play-tracks.js'

const at = (iso: string) => new Date(iso)
let n = 0
const scrobble = (iso: string, track: string, artist: string, album: string | null): PlayScrobble =>
  ({ id: `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`, playedAt: at(iso), track, artist, album })

// ---- The two plays of 7 December 2026 the story is about -------------------------------

const ariana = 'Ariana Grande'
const christmasAndChill: RecordTrack[] = [
  'Wit It This Christmas', 'Winter Things', 'December', 'Not Just On Christmas', 'True Love', 'Into You (Remix)', 'Santa Tell Me',
].map((title, i) => ({ position: i + 1, number: String(i + 1), title }))
const arianaScrobbles = [
  scrobble('2026-12-07T17:44:00Z', 'Wit It This Christmas', ariana, 'Christmas & Chill'),
  scrobble('2026-12-07T17:46:10Z', 'Winter Things', ariana, 'Christmas & Chill'),
  scrobble('2026-12-07T17:48:30Z', 'December', ariana, 'Christmas & Chill'),
  scrobble('2026-12-07T17:50:40Z', 'Not Just On Christmas', ariana, 'Christmas & Chill'),
  scrobble('2026-12-07T17:53:00Z', 'True Love', ariana, 'Christmas & Chill'),
  scrobble('2026-12-07T17:55:20Z', 'Into You (Remix)', ariana, 'Christmas & Chill'),
  scrobble('2026-12-07T17:58:26Z', 'Santa Tell Me', ariana, 'Santa Tell Me'),
]
const arianaPlay: PlayShape = {
  id: 'p-ariana', album: 'Christmas & Chill', startedAt: at('2026-12-07T17:44:00Z'), endedAt: at('2026-12-07T17:55:20Z'), side: null,
}

const olivia = 'Olivia Rodrigo'
const single: RecordTrack[] = [
  { position: 1, number: 'A', title: 'take me home (4 christmas)' },
  { position: 2, number: 'B', title: 'miss this christmas' },
]
const oliviaScrobbles = [
  scrobble('2026-12-07T15:40:02Z', 'take me home (4 christmas)', olivia, 'take me home (4 christmas)'),
  scrobble('2026-12-07T15:43:39Z', 'miss this christmas', olivia, null),
]
const oliviaPlay: PlayShape = {
  id: 'p-olivia', album: 'take me home (4 christmas)', startedAt: at('2026-12-07T15:40:02Z'), endedAt: at('2026-12-07T15:40:02Z'), side: null,
}

const attach = (s: PlayScrobble): PlayLink => ({
  scrobbleId: s.id, kind: 'attached', current: s,
  snapshot: { playedAt: s.playedAt, track: s.track, artist: s.artist, album: s.album },
})

describe('the 7 December plays', () => {
  it('counted short under the album rule alone', () => {
    expect(countPlays(playMembers(arianaPlay, arianaScrobbles, []).members)).toBe(6)
    expect(countPlays(playMembers(oliviaPlay, oliviaScrobbles, []).members)).toBe(1)
  })

  it('suggests Santa Tell Me for the Ariana play, inside it, and accepting gives 7 of 7', () => {
    const { members } = playMembers(arianaPlay, arianaScrobbles, [])
    const s = suggestScrobbles({ play: arianaPlay, members, nearby: arianaScrobbles, tracks: christmasAndChill, recordArtist: ariana, takenBy: new Map() })
    expect(s.map((x) => [x.track, x.played_at, x.where, x.in_accept_all])).toEqual([
      ['Santa Tell Me', '2026-12-07T17:58:26.000Z', 'inside', true],
    ])
    expect(s[0].reason).toBe('spor 7 på plata, scrobbla under albumet Santa Tell Me')
    const after = playMembers(arianaPlay, arianaScrobbles, [attach(arianaScrobbles[6])]).members
    expect(countPlays(after)).toBe(7)
    expect(completenessLabel(completeness(christmasAndChill, after))).toBe('7 av 7 spor')
  })

  it('suggests miss this christmas for the Olivia play, and accepting gives 2', () => {
    const { members } = playMembers(oliviaPlay, oliviaScrobbles, [])
    expect(completenessLabel(completeness(single, members))).toBe('1 av 2 spor, manglar B: miss this christmas')
    const s = suggestScrobbles({ play: oliviaPlay, members, nearby: oliviaScrobbles, tracks: single, recordArtist: olivia, takenBy: new Map() })
    expect(s.map((x) => [x.track, x.played_at, x.where])).toEqual([['miss this christmas', '2026-12-07T15:43:39.000Z', 'inside']])
    expect(s[0].reason).toBe('spor B på plata, scrobbla utan album')
    expect(countPlays(playMembers(oliviaPlay, oliviaScrobbles, [attach(oliviaScrobbles[1])]).members)).toBe(2)
  })
})

// ---- Membership ------------------------------------------------------------------------

describe('playMembers', () => {
  it('drops an excluded album-rule scrobble and lists it for putting back', () => {
    const excluded: PlayLink = { ...attach(arianaScrobbles[2]), kind: 'excluded' }
    const r = playMembers(arianaPlay, arianaScrobbles, [excluded])
    expect(r.members.map((m) => m.track)).not.toContain('December')
    expect(r.excluded.map((m) => m.track)).toEqual(['December'])
  })

  it('shows an attached scrobble that left the archive as missing, from its snapshot, and does not count it', () => {
    const gone = { ...attach(arianaScrobbles[6]), current: null }
    const { members } = playMembers(arianaPlay, arianaScrobbles.slice(0, 6), [gone])
    const m = members.find((x) => x.track === 'Santa Tell Me')!
    expect(m.missing).toBe(true)
    expect(m.how).toBe('attached')
    expect(countPlays(members)).toBe(6)
  })

  it('keeps an open play to two hours of its album', () => {
    const open = { ...arianaPlay, endedAt: null }
    expect(inAlbumRule(open, { album: 'Christmas & Chill', playedAt: at('2026-12-07T19:43:00Z') })).toBe(true)
    expect(inAlbumRule(open, { album: 'Christmas & Chill', playedAt: at('2026-12-07T19:45:00Z') })).toBe(false)
  })

  // Angel side A, 13 December 2026: the tap carried milliseconds, Last.fm stamps whole
  // seconds, and the side's first track fell 0.9 s before the play.
  it('takes the first track scrobbled in the same second as a phone tap', () => {
    const side = { id: 'p', album: 'Angel', startedAt: at('2026-12-13T10:46:08.922Z'), endedAt: at('2026-12-13T11:00:43.922Z'), side: 'A' }
    expect(inAlbumRule(side, { album: 'Angel', playedAt: at('2026-12-13T10:46:08Z') })).toBe(true)
    expect(inAlbumRule(side, { album: 'Angel', playedAt: at('2026-12-13T10:46:07Z') })).toBe(false)
  })

  // Songs in the Key of Springfield, 25 December 2026: the play had Tekaren's spelling and
  // the scrobbles Last.fm's, so both sides showed 0 tracks.
  it('takes scrobbles whose album differs from the play only in case', () => {
    const side = { id: 'p', album: 'Songs in the Key of Springfield', startedAt: at('2026-12-25T08:56:24.518Z'), endedAt: at('2026-12-25T09:09:48.518Z'), side: 'A' }
    const playedAt = at('2026-12-25T08:58:01Z')
    expect(inAlbumRule(side, { album: 'Songs In The Key Of Springfield', playedAt })).toBe(true)
    expect(inAlbumRule(side, { album: 'Songs In The Key Of Springfield (Deluxe)', playedAt })).toBe(false)
    expect(inAlbumRule(side, { album: null, playedAt })).toBe(false)
  })
})

describe('countPlays', () => {
  it('counts a double scrobble within a minute once, but a lifted needle twice', () => {
    const play: PlayShape = { id: 'x', album: 'Short n\' Sweet', startedAt: at('2026-12-07T06:00:00Z'), endedAt: at('2026-12-07T06:40:00Z'), side: null }
    const rows = [
      scrobble('2026-12-07T06:24:47Z', 'HOT TO GO!', 'Chappell Roan', 'Short n\' Sweet'),
      scrobble('2026-12-07T06:25:23Z', 'HOT TO GO!', 'Chappell Roan', 'Short n\' Sweet'),
      scrobble('2026-12-07T06:30:00Z', 'HOT TO GO!', 'Chappell Roan', 'Short n\' Sweet'),
    ]
    const { members } = playMembers(play, rows, [])
    expect(members).toHaveLength(3)
    expect(countPlays(members)).toBe(2)
    expect(completeness([{ number: '1', title: 'HOT TO GO!' }], members).tracks[0].times).toBe(2)
  })
})

// ---- Matching ----------------------------------------------------------------------------

describe('trackMatch', () => {
  it('ignores remaster and feature tags, case and curly quotes', () => {
    expect(trackMatch('Santa Tell Me (Remastered)', 'Santa Tell Me')).toBe('same')
    expect(trackMatch('December (feat. X)', 'December')).toBe('same')
    expect(trackMatch('Don’t Wanna Break Up Again', "don't wanna break up again")).toBe('same')
  })

  it('calls a live, acoustic, remix or Christmas version another version', () => {
    for (const t of ['Santa Tell Me - Live', 'Santa Tell Me (Acoustic)', 'Santa Tell Me (Remix)', 'Santa Tell Me (Christmas Version)']) {
      expect(trackMatch(t, 'Santa Tell Me')).toBe('version')
    }
    expect(songKey('Into You (Remix)')).toBe('into you')
    expect(trackMatch('Into You (Remix)', 'Into You (Remix)')).toBe('same')
  })

  it('does not match another song', () => {
    expect(trackMatch('Santa Baby', 'Santa Tell Me')).toBeNull()
  })
})

describe('sideTracks', () => {
  it('takes one side when the numbers carry side letters', () => {
    expect(sideTracks(single, 'B')).toEqual({ tracks: [single[1]], bySide: true })
  })

  it('falls back to the whole record when they do not', () => {
    expect(sideTracks(christmasAndChill, 'B')).toEqual({ tracks: christmasAndChill, bySide: false })
  })
})

// ---- Suggestions -------------------------------------------------------------------------

describe('suggestScrobbles', () => {
  const base = { play: arianaPlay, tracks: christmasAndChill, recordArtist: ariana, takenBy: new Map() }
  const members = playMembers(arianaPlay, arianaScrobbles.slice(0, 6), []).members

  it('flags a different version and leaves it out of accept-all', () => {
    const live = scrobble('2026-12-07T17:58:26Z', 'Santa Tell Me - Live', ariana, 'Live')
    const [s] = suggestScrobbles({ ...base, members, nearby: [live] })
    expect(s.version).toBe(true)
    expect(s.in_accept_all).toBe(false)
  })

  it('calls a stream twenty minutes after the play nearby, not part of it', () => {
    const stream = scrobble('2026-12-07T17:75:20Z'.replace('17:75', '18:15'), 'Santa Tell Me', ariana, 'Santa Tell Me')
    const [s] = suggestScrobbles({ ...base, members, nearby: [stream] })
    expect(s.where).toBe('nearby')
    expect(s.in_accept_all).toBe(false)
  })

  it('does not suggest the record starting over after the play', () => {
    const again = scrobble('2026-12-07T17:58:00Z', 'Wit It This Christmas', ariana, 'Christmas & Chill (Deluxe)')
    expect(suggestScrobbles({ ...base, members, nearby: [again] })).toEqual([])
  })

  it('suggests the same track twice inside the play', () => {
    const lifted = scrobble('2026-12-07T17:49:00Z', 'December', ariana, null)
    const [s] = suggestScrobbles({ ...base, members, nearby: [lifted] })
    expect(s.where).toBe('inside')
  })

  it('shows a scrobble another play has as taken, never in accept-all', () => {
    const santa = arianaScrobbles[6]
    const takenBy = new Map([[santa.id, { id: 'other', album: 'Santa Tell Me', started_at: '2026-12-07T17:58:00Z' }]])
    const [s] = suggestScrobbles({ ...base, members, nearby: [santa], takenBy })
    expect(s.taken_by?.album).toBe('Santa Tell Me')
    expect(s.in_accept_all).toBe(false)
  })

  it('needs the artist to match, a featured credit included', () => {
    const feat = scrobble('2026-12-07T17:58:26Z', 'Santa Tell Me', 'Ariana Grande & Someone', null)
    const other = scrobble('2026-12-07T17:59:26Z', 'Santa Tell Me', 'Someone Else', null)
    expect(suggestScrobbles({ ...base, members, nearby: [feat, other] }).map((s) => s.artist)).toEqual(['Ariana Grande & Someone'])
  })

  it('uses only the side played when the tracklist has sides', () => {
    const sideB = { ...oliviaPlay, side: 'B' }
    const a = scrobble('2026-12-07T15:45:00Z', 'take me home (4 christmas)', olivia, null)
    const b = scrobble('2026-12-07T15:43:39Z', 'miss this christmas', olivia, null)
    const out = suggestScrobbles({ play: sideB, members: [], nearby: [a, b], tracks: single, recordArtist: olivia, takenBy: new Map() })
    expect(out.map((s) => s.track)).toEqual(['miss this christmas'])
  })
})
