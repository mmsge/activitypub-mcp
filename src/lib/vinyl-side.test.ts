import { describe, it, expect } from 'vitest'
import {
  sideOf, sidesOf, findRecord, sideTracks, proposeSplit, splitAsTracklist, resolveStart,
  scheduleSide, scrobbleArtist, placeArtists, ARM_LEAD_S, FALLBACK_LENGTH_S, type SideRecord,
} from './vinyl-side.js'

function record(over: Partial<SideRecord> & Pick<SideRecord, 'tracks'>): SideRecord {
  return {
    record_copy_id: 5, title: 'Florescence', artist: 'Maisie Peters', album_title: 'Florescence',
    format: 'lp', ...over,
  }
}

const split = record({
  tracks: [
    { position: 1, number: 'A1', title: 'Ein', length_s: 200 },
    { position: 2, number: 'A2', title: 'To', length_s: 180 },
    { position: 3, number: 'B1', title: 'Tre', length_s: null },
    { position: 4, number: 'B2', title: 'Fire', length_s: 240 },
  ],
})

// Florescence as Tekaren holds it: a stand-in numbered 1 to 15, lengths on 3 of them.
const florescence = record({
  tracklist_source: 'representative',
  tracks: Array.from({ length: 15 }, (_, i) => ({
    position: i + 1, number: String(i + 1), title: `Spor ${i + 1}`, length_s: i < 3 ? 180 : null,
  })),
})

describe('sideOf / sidesOf', () => {
  it('reads the side only from a printed side number', () => {
    expect(['A1', 'b3', 'A', 'D12', '3', '', null].map(sideOf)).toEqual(['A', 'B', 'A', 'D', null, null, null])
  })
  it('prefers the side Tekaren sends, and needs every track to have one', () => {
    expect(sidesOf(split)).toEqual(['A', 'B'])
    expect(sidesOf(record({ tracks: [{ number: '1', side: 'A', title: 'x' }] }))).toEqual(['A'])
    expect(sidesOf(florescence)).toBeNull()
    expect(sidesOf(record({ tracks: [] }))).toBeNull()
  })
})

describe('findRecord', () => {
  const shelf = [
    split,
    record({ record_copy_id: 6, title: 'You Signed Up for This', album_title: 'You Signed Up for This', tracks: [] }),
    record({ record_copy_id: 7, title: 'Florescence (Deluxe)', album_title: 'Florescence (Deluxe)', tracks: [] }),
    record({ record_copy_id: 8, title: 'Blue', artist: 'Joni Mitchell', album_title: 'Blue', tracks: [] }),
  ]
  it('takes an exact title over a partial one', () => {
    expect(findRecord(shelf, 'florescence')).toMatchObject({ kind: 'one', record: { record_copy_id: 5 } })
  })
  it('matches on artist plus title words', () => {
    expect(findRecord(shelf, 'joni blue')).toMatchObject({ kind: 'one', record: { record_copy_id: 8 } })
    expect(findRecord(shelf, 'Joni Mitchell Blue')).toMatchObject({ kind: 'one', record: { record_copy_id: 8 } })
  })
  it('returns every match when more than one fits, never a pick', () => {
    const res = findRecord(shelf, 'maisie')
    expect(res.kind).toBe('many')
    expect(res.kind === 'many' && res.records.map((r) => r.record_copy_id)).toEqual([5, 6, 7])
  })
  it('says none', () => {
    expect(findRecord(shelf, 'Tapestry')).toEqual({ kind: 'none' })
    expect(findRecord(shelf, '  ')).toEqual({ kind: 'none' })
  })
})

describe('sideTracks', () => {
  it('takes the side from the record split', () => {
    const res = sideTracks(split, 'B')
    expect(res).toEqual({
      kind: 'tracks', from: 'tekaren',
      tracks: [
        { position: 3, number: 'B1', title: 'Tre', lengthS: null },
        { position: 4, number: 'B2', title: 'Fire', lengthS: 240 },
      ],
    })
  })
  it('refuses a side the record does not have', () => {
    expect(sideTracks(split, 'C')).toEqual({ kind: 'no_such_side', sides: ['A', 'B'] })
  })
  it('asks with a proposal when the record has no split', () => {
    const res = sideTracks(florescence, 'A')
    expect(res.kind).toBe('needs_split')
  })
  it('uses the positions Markus just gave, in his order', () => {
    expect(sideTracks(florescence, 'A', [1, 2])).toMatchObject({
      kind: 'tracks', from: 'given', tracks: [{ position: 1 }, { position: 2 }],
    })
    expect(sideTracks(florescence, 'A', [1, 16])).toEqual({ kind: 'unknown_positions', positions: [16] })
  })
  it('says when there is no tracklist at all', () => {
    expect(sideTracks(record({ tracks: [] }), 'A')).toEqual({ kind: 'no_tracklist' })
  })
})

describe('proposeSplit', () => {
  it('halves by running time, keeping order', () => {
    const r = record({
      tracks: [300, 300, 300, 300, 600].map((len, i) => ({ position: i + 1, number: String(i + 1), title: `t${i}`, length_s: len })),
    })
    expect(proposeSplit(r)).toEqual({ A: [1, 2, 3], B: [4, 5] })
  })
  it('splits Florescence in two with unknown lengths at the fallback', () => {
    const p = proposeSplit(florescence)
    expect(Object.keys(p)).toEqual(['A', 'B'])
    expect([...p.A, ...p.B]).toEqual(Array.from({ length: 15 }, (_, i) => i + 1))
    expect(Math.abs(p.A.length - p.B.length)).toBeLessThanOrEqual(1)
  })
  it('proposes four sides for a long record', () => {
    const long = record({
      tracks: Array.from({ length: 20 }, (_, i) => ({ position: i + 1, number: null, title: `t${i}`, length_s: 200 })),
    })
    const p = proposeSplit(long)
    expect(Object.keys(p)).toEqual(['A', 'B', 'C', 'D'])
    expect(Object.values(p).every((side) => side.length === 5)).toBe(true)
  })
  it('gives each side a track on a two-track single', () => {
    const single = record({ tracks: [{ number: null, title: 'x', length_s: 900 }, { number: null, title: 'y', length_s: 10 }] })
    expect(proposeSplit(single)).toEqual({ A: [1], B: [2] })
  })
  it('writes the proposal as sleeve lines Tekaren reads', () => {
    expect(splitAsTracklist(florescence, { A: [1, 4], B: [2] })).toEqual(['A1 Spor 1 3:00', 'A2 Spor 4', 'B1 Spor 2 3:00'])
  })
})

describe('resolveStart', () => {
  const now = new Date('2026-12-12T14:05:20Z')
  it('defaults to now minus the arm lead', () => {
    expect(resolveStart({ now })).toEqual({ ok: true, startedAt: new Date(now.getTime() - ARM_LEAD_S * 1000) })
  })
  it('takes minutes ago or a time', () => {
    expect(resolveStart({ now, minutesAgo: 10 })).toEqual({ ok: true, startedAt: new Date('2026-12-12T13:55:20Z') })
    expect(resolveStart({ now, startedAt: '2026-12-12T15:05:00+01:00' })).toEqual({ ok: true, startedAt: new Date('2026-12-12T14:05:00Z') })
  })
  it('refuses the future and the distant past', () => {
    expect(resolveStart({ now, startedAt: '2026-12-12T15:00:00Z' }).ok).toBe(false)
    expect(resolveStart({ now, minutesAgo: 200 }).ok).toBe(false)
  })
})

describe('scheduleSide', () => {
  it('stamps each track with the side start plus the lengths before it', () => {
    const start = new Date('2026-12-12T14:00:00Z')
    const res = scheduleSide(
      [
        { position: 3, number: 'B1', title: 'Tre', lengthS: null },
        { position: 4, number: 'B2', title: 'Fire', lengthS: 240 },
        { position: 5, number: 'B3', title: 'Fem', lengthS: null },
      ],
      start,
      new Map([[3, 199]]),
    )
    expect(res.map((t) => [t.startedAt.toISOString(), t.durationS, t.lengthSource])).toEqual([
      ['2026-12-12T14:00:00.000Z', 199, 'lastfm'],
      ['2026-12-12T14:03:19.000Z', 240, 'tekaren'],
      ['2026-12-12T14:07:19.000Z', FALLBACK_LENGTH_S, 'fallback'],
    ])
  })
})

describe('scrobbleArtist', () => {
  it('refuses a compilation credit, which has no one artist to scrobble under', () => {
    expect(scrobbleArtist(split)).toBe('Maisie Peters')
    expect(scrobbleArtist(record({ artist: 'Various Artists', tracks: [] }))).toBeNull()
    expect(scrobbleArtist(record({ artist: null, tracks: [] }))).toBeNull()
  })
})

describe('cutPlan', async () => {
  const { cutPlan, startFromEnd } = await import('./vinyl-side.js')
  const t0 = new Date('2026-12-12T14:00:00Z').getTime()
  const q = (id: string, startS: number, durationS: number) => ({ id, startedAt: new Date(t0 + startS * 1000), durationS })
  const at = (s: number) => new Date(t0 + s * 1000)

  it('leaves ended tracks, drops unstarted ones, and decides the one playing', () => {
    const tracks = [q('a', 0, 200), q('b', 200, 300), q('c', 500, 200)]
    expect(cutPlan(tracks, at(380))).toEqual([
      { id: 'b', action: 'shorten', durationS: 180 },
      { id: 'c', action: 'drop' },
    ])
  })
  it('drops the playing track when it has not played half (or four minutes)', () => {
    expect(cutPlan([q('b', 0, 300)], at(100))).toEqual([{ id: 'b', action: 'drop' }])
    expect(cutPlan([q('long', 0, 900)], at(240))).toEqual([{ id: 'long', action: 'shorten', durationS: 240 }])
  })
  it('drops everything when stopped before the side began', () => {
    expect(cutPlan([q('a', 0, 60), q('b', 60, 60)], at(0)).map((c) => c.action)).toEqual(['drop', 'drop'])
  })
  it('works a side backwards from when it ended', () => {
    expect(startFromEnd([200, 180], at(380)).toISOString()).toBe('2026-12-12T14:00:00.000Z')
  })
})

describe('placeArtists (ADR 0089)', () => {
  const lalaland = {
    record_copy_id: 9, title: 'La La Land: Original Motion Picture Soundtrack', artist: 'Various Artists',
    album_title: null, format: 'lp', tracks: [],
  } as unknown as SideRecord
  const tracks = [
    { position: 1, number: 'A1', title: 'Another Day of Sun', lengthS: null },
    { position: 2, number: 'A2', title: 'City of Stars', lengthS: null },
  ]
  const row = (artist: string, track: string, album: string | null, plays = 1) =>
    ({ artist, track, album, plays, lastPlayedAt: new Date('2026-01-01T00:00:00Z') })

  it('matches the album through the same key as the shelf, punctuation and case aside', () => {
    const placed = placeArtists(lalaland, tracks, [
      row('La La Land Cast', 'Another Day Of Sun', 'La La Land (Original Motion Picture Soundtrack)'),
      row('Ryan Gosling & Emma Stone', 'City of Stars', 'La La Land - Original Motion Picture Soundtrack'),
    ])
    expect([...placed]).toEqual([[1, 'La La Land Cast'], [2, 'Ryan Gosling & Emma Stone']])
  })

  it('sums one artist\'s plays across spellings of the title before comparing', () => {
    const album = 'La La Land (Original Motion Picture Soundtrack)'
    const placed = placeArtists(lalaland, tracks, [
      { artist: 'Ryan Gosling', track: 'City of Stars', album, plays: 3, lastPlayedAt: new Date('2026-06-01T00:00:00Z') },
      { artist: 'Ryan Gosling & Emma Stone', track: 'City Of Stars', album, plays: 2, lastPlayedAt: new Date('2026-01-01T00:00:00Z') },
      { artist: 'Ryan Gosling & Emma Stone', track: 'City of Stars', album, plays: 2, lastPlayedAt: new Date('2026-02-01T00:00:00Z') },
    ])
    expect(placed.get(2)).toBe('Ryan Gosling & Emma Stone')
  })

  it('places nothing from a scrobble with no album or another album', () => {
    expect(placeArtists(lalaland, tracks, [
      row('Ryan Gosling', 'City of Stars', null, 30),
      row('Someone', 'Another Day of Sun', 'Greatest Hits', 30),
    ]).size).toBe(0)
  })
})
