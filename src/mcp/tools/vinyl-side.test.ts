import { describe, it, expect, vi } from 'vitest'
import { startVinylSide, startVinylSideSchema, startVinylSideCheckedSchema, stopVinylSide, type StartVinylSideDeps } from './vinyl-side.js'
import type { ActiveSide } from '../../lib/vinyl-side-store.js'
import type { NewQueueRow } from '../../lib/vinyl-side-store.js'
import type { SideRecord } from '../../lib/vinyl-side.js'

const NOW = new Date('2026-12-12T14:05:20Z')

const florescenceSplit: SideRecord = {
  record_copy_id: 5, title: 'Florescence', artist: 'Maisie Peters', album_title: 'Florescence', format: 'lp',
  tracklist_source: 'manual', sides: ['A', 'B'],
  tracks: [
    { position: 1, number: 'A1', side: 'A', title: 'Ein', length_s: 200 },
    { position: 2, number: 'A2', side: 'A', title: 'To', length_s: null },
    { position: 3, number: 'B1', side: 'B', title: 'Tre', length_s: 240 },
  ],
}
const standIn: SideRecord = {
  record_copy_id: 6, title: 'You Signed Up for This', artist: 'Maisie Peters', album_title: 'You Signed Up for This',
  format: 'lp', tracklist_source: 'representative',
  tracks: [1, 2, 3, 4].map((n) => ({ position: n, number: String(n), title: `Spor ${n}`, length_s: null })),
}
const deluxe: SideRecord = { ...standIn, record_copy_id: 7, title: 'Florescence (Deluxe)', album_title: 'Florescence (Deluxe)' }
const compilation: SideRecord = { ...florescenceSplit, record_copy_id: 9, title: 'La La Land', artist: 'Various Artists', album_title: 'La La Land' }
const noArtist: SideRecord = { ...florescenceSplit, record_copy_id: 10, title: 'Utan namn', artist: null, album_title: 'Utan namn' }

function deps(over: Partial<StartVinylSideDeps> = {}) {
  const logged: unknown[] = []
  const queued: NewQueueRow[][] = []
  const d: StartVinylSideDeps = {
    now: NOW,
    canWrite: () => true,
    ownedRecords: async () => ({ records: [florescenceSplit, standIn, deluxe, compilation, noArtist], error: null }),
    trackLength: vi.fn(async (_a: string, t: string) => (t === 'To' ? 190 : null)),
    logPlay: async (input) => { logged.push(input); return { logged: { id: 'play-1' } } },
    queue: async (_id, rows) => { queued.push(rows); return rows.length },
    lastRecord: async () => null,
    active: async () => null,
    cut: async () => {},
    archive: async () => [],
    ...over,
  }
  return { d, logged, queued }
}

const input = (over: Record<string, unknown>) => startVinylSideSchema.parse({ side: 'a', ...over })

describe('start_vinyl_side', () => {
  it('logs the play and queues side A with stamps from the arm drop', async () => {
    const { d, logged, queued } = deps()
    const res = await startVinylSide(input({ record: 'florescence' }), d)
    expect(res.status).toBe('queued')
    expect(logged).toEqual([{
      artist: 'Maisie Peters', album: 'Florescence', started_at: '2026-12-12T14:05:00.000Z',
      source: 'chat', side: 'A', tekaren_record_copy_id: 5,
    }])
    expect(queued[0].map((r) => [r.position, r.trackName, r.startedAt.toISOString(), r.durationS, r.lengthSource])).toEqual([
      [1, 'Ein', '2026-12-12T14:05:00.000Z', 200, 'tekaren'],
      [2, 'To', '2026-12-12T14:08:20.000Z', 190, 'lastfm'],
    ])
    expect(res).toMatchObject({ started_local: '15:05', ends_local: '15:11', fallback_lengths: 0 })
  })

  it('previews without writing', async () => {
    const { d, logged, queued } = deps()
    const res = await startVinylSide(input({ record: 'Florescence', side: 'B', preview: true }), d)
    expect(res).toMatchObject({ status: 'preview', side: 'B', tracks: [{ title: 'Tre' }] })
    expect(logged).toEqual([])
    expect(queued).toEqual([])
  })

  it('refuses to write without Last.fm write access, but still previews', async () => {
    const { d, logged } = deps({ canWrite: () => false })
    expect((await startVinylSide(input({ record: 'Florescence' }), d)).status).toBe('not_configured')
    expect((await startVinylSide(input({ record: 'Florescence', preview: true }), d)).status).toBe('preview')
    expect(logged).toEqual([])
  })

  it('asks which record when two match, and writes nothing', async () => {
    const { d, logged } = deps()
    const res = await startVinylSide(input({ record: 'maisie' }), d)
    expect(res.status).toBe('ambiguous')
    expect(logged).toEqual([])
  })

  it('proposes a split to confirm when Tekaren has none, using Last.fm lengths', async () => {
    const { d, logged } = deps()
    const res = await startVinylSide(input({ tekaren_record_copy_id: 6 }), d)
    expect(res).toMatchObject({
      status: 'needs_split',
      proposal: { A: [1, 2], B: [3, 4] },
      tracklist_lines: ['A1 Spor 1', 'A2 Spor 2', 'B1 Spor 3', 'B2 Spor 4'],
    })
    expect(logged).toEqual([])
  })

  it('starts at once from positions Markus just confirmed, flagging fallback lengths', async () => {
    const { d, queued } = deps()
    const res = await startVinylSide(input({ tekaren_record_copy_id: 6, track_positions: [1, 2] }), d)
    expect(res).toMatchObject({ status: 'queued', tracks_from: 'given', fallback_lengths: 2 })
    expect('length_note' in res).toBe(true)
    expect(queued[0].map((r) => r.lengthSource)).toEqual(['fallback', 'fallback'])
  })

  it('uses the record started last when no title is given, within two hours', async () => {
    const lastRecord = vi.fn(async (since: Date) => {
      expect(since.toISOString()).toBe('2026-12-12T12:05:20.000Z')
      return { copyId: 5 }
    })
    const { d, logged } = deps({ lastRecord })
    const res = await startVinylSide(input({ side: 'B' }), d)
    expect(res.status).toBe('queued')
    expect(logged[0]).toMatchObject({ side: 'B', tekaren_record_copy_id: 5 })
    const none = deps()
    expect((await startVinylSide(input({ side: 'B' }), none.d)).status).toBe('need_record')
  })

  it('takes minutes ago', async () => {
    const { d, logged } = deps()
    await startVinylSide(input({ record: 'Florescence', minutes_ago: 10 }), d)
    expect(logged[0]).toMatchObject({ started_at: '2026-12-12T13:55:20.000Z' })
  })

  it('says why it will not: no such side, no artist, unknown record, Tekaren down', async () => {
    const { d } = deps()
    expect(await startVinylSide(input({ record: 'Florescence', side: 'C' }), d)).toMatchObject({ status: 'no_such_side' })
    expect(await startVinylSide(input({ tekaren_record_copy_id: 10 }), d)).toMatchObject({ status: 'no_artist' })
    expect(await startVinylSide(input({ record: 'Tapestry' }), d)).toMatchObject({ status: 'not_found' })
    const down = deps({ ownedRecords: async () => ({ records: [], error: 'Tekaren svara 503' }) })
    expect(await startVinylSide(input({ record: 'Florescence' }), down.d)).toMatchObject({ status: 'tekaren_unavailable', message: 'Tekaren svara 503' })
  })

  it('takes a lower-case side and refuses a non-side', () => {
    expect(startVinylSideSchema.parse({ side: 'b' }).side).toBe('B')
    expect(startVinylSideSchema.safeParse({ side: 'AB' }).success).toBe(false)
    expect(startVinylSideSchema.parse({ side: 'A' }).source).toBe('chat')
  })
})

// ---- Stop, flip and already finished (ADR 0087) ----------------------------------------

/** Side A of Florescence, started 14:00, as the store would hand it back mid-play. */
function running(over: Partial<ActiveSide> = {}): ActiveSide {
  const t0 = new Date('2026-12-12T14:00:00Z').getTime()
  const q = (n: number, startS: number, durationS: number) => ({
    id: `q${n}`, playId: 'play-a', position: n, trackNumber: `A${n}`, artistName: 'Maisie Peters',
    trackName: `Spor ${n}`, albumName: 'Florescence', startedAt: new Date(t0 + startS * 1000),
    durationS, attempts: 0, nowPlayingAt: null,
  })
  return {
    playId: 'play-a', copyId: 5, side: 'A', artistName: 'Maisie Peters', albumName: 'Florescence',
    startedAt: new Date(t0), queued: [q(1, 0, 200), q(2, 200, 300), q(3, 500, 200)], ...over,
  }
}

describe('stop_vinyl_side', () => {
  it('drops what had not started and keeps the playing track once it has played half', async () => {
    const cut = vi.fn(async () => {})
    const res = await stopVinylSide({}, { now: new Date('2026-12-12T14:06:20Z'), active: async () => running(), cut })
    expect(res).toMatchObject({ status: 'stopped', kept: ['Spor 1', 'Spor 2'], dropped: ['Spor 3'], cut_local: '15:06' })
    expect(cut).toHaveBeenCalledWith([
      { id: 'q2', action: 'shorten', durationS: 180 },
      { id: 'q3', action: 'drop' },
    ], new Date('2026-12-12T14:06:20Z'))
  })

  it('says when nothing is going out, and refuses a stop before the start', async () => {
    expect(await stopVinylSide({}, { now: NOW, active: async () => null, cut: async () => {} }))
      .toMatchObject({ status: 'nothing_playing' })
    expect(await stopVinylSide({ at: '2026-12-12T13:00:00Z' }, { now: NOW, active: async () => running(), cut: async () => {} }))
      .toMatchObject({ status: 'bad_stop' })
  })

  it('changes nothing when every track had already finished', async () => {
    const cut = vi.fn(async () => {})
    expect(await stopVinylSide({}, { now: new Date('2026-12-12T15:00:00Z'), active: async () => running(), cut }))
      .toMatchObject({ status: 'already_over' })
    expect(cut).not.toHaveBeenCalled()
  })
})

describe('start_vinyl_side, flipping and finishing', () => {
  it('cuts the running side where the next one starts', async () => {
    const cut = vi.fn(async () => {})
    // Side A started 14:00; side B said at 14:05:20, so it starts 14:05:00.
    const { d, logged } = deps({ active: async () => running(), cut })
    const res = await startVinylSide(input({ record: 'Florescence', side: 'B' }), d)
    expect(res).toMatchObject({
      status: 'queued',
      // Spor 2 had played 100 s of 300, under half, so it goes too.
      cut_previous: { play_id: 'play-a', side: 'A', kept: ['Spor 1'], dropped: ['Spor 2', 'Spor 3'] },
    })
    expect(cut).toHaveBeenCalledWith([{ id: 'q2', action: 'drop' }, { id: 'q3', action: 'drop' }], new Date('2026-12-12T14:05:00Z'))
    expect(logged).toHaveLength(1)
  })

  it('treats the same side started again within two minutes as a double tap', async () => {
    const { d, logged } = deps({ active: async () => running({ startedAt: new Date('2026-12-12T14:04:00Z') }) })
    const res = await startVinylSide(input({ record: 'Florescence', side: 'A' }), d)
    expect(res).toMatchObject({ status: 'already_started', play_id: 'play-a' })
    expect(logged).toEqual([])
  })

  it('stamps a finished side backwards from now and queues it all as due', async () => {
    const { d, logged, queued } = deps()
    const res = await startVinylSide(input({ record: 'Florescence', finished: true }), d)
    // Side A is 200 s + 190 s (Last.fm), so it started 390 s before 14:05:20.
    expect(logged[0]).toMatchObject({ started_at: '2026-12-12T13:58:50.000Z' })
    const last = queued[0].at(-1)!
    expect(last.startedAt.getTime() + last.durationS * 1000).toBe(NOW.getTime())
    expect(res).toMatchObject({ status: 'queued', started_local: '14:58', ends_local: '15:05' })
  })

  it('takes finished_minutes_ago', async () => {
    const { d, logged } = deps()
    await startVinylSide(input({ record: 'Florescence', finished: true, finished_minutes_ago: 10 }), d)
    expect(logged[0]).toMatchObject({ started_at: '2026-12-12T13:48:50.000Z' })
  })

  it('just cuts that side when it was still going out', async () => {
    const cut = vi.fn(async () => {})
    const { d, logged } = deps({ active: async () => running(), cut })
    const res = await startVinylSide(input({ record: 'Florescence', side: 'A', finished: true }), d)
    expect(res).toMatchObject({ status: 'finished', play_id: 'play-a', kept: ['Spor 1'], dropped: ['Spor 2', 'Spor 3'] })
    expect(logged).toEqual([])
  })

  it('refuses a finished side with a start time', () => {
    expect(startVinylSideCheckedSchema.safeParse({ side: 'A', finished: true, minutes_ago: 3 }).success).toBe(false)
    expect(startVinylSideCheckedSchema.safeParse({ side: 'A', finished_minutes_ago: 3 }).success).toBe(false)
    expect(startVinylSideCheckedSchema.safeParse({ side: 'A', finished: true, finished_minutes_ago: 3 }).success).toBe(true)
  })
})

describe('start_vinyl_side on a compilation (ADR 0089)', () => {
  const played = (artist: string, track: string, album: string | null, plays: number, last = '2026-01-01T00:00:00Z') =>
    ({ artist, track, album, plays, lastPlayedAt: new Date(last) })

  it('scrobbles each track under the artist the archive filed it under on that album', async () => {
    const archive = vi.fn(async () => [
      played('Ryan Gosling', 'Ein', 'La La Land', 3),
      played('Ryan Gosling & Emma Stone', 'Ein', 'La La Land', 9),
      played('Justin Hurwitz', 'TO', 'la la land', 2),
    ])
    const { d, logged, queued } = deps({ archive })
    const res = await startVinylSide(input({ tekaren_record_copy_id: 9 }), d)
    expect(res.status).toBe('queued')
    expect(archive).toHaveBeenCalledWith(['Ein', 'To', 'Tre'])
    expect(queued[0].map((r) => [r.trackName, r.artistName, r.albumName, r.albumArtist])).toEqual([
      ['Ein', 'Ryan Gosling & Emma Stone', 'La La Land', 'Various Artists'],
      ['To', 'Justin Hurwitz', 'La La Land', 'Various Artists'],
    ])
    expect(logged).toMatchObject([{ artist: 'Various Artists', album: 'La La Land' }])
    expect(d.trackLength).toHaveBeenCalledWith('Justin Hurwitz', 'To')
  })

  it('breaks a tie on plays with the latest spelling', async () => {
    const { d, queued } = deps({ archive: async () => [
      played('Emma Stone', 'Ein', 'La La Land', 2, '2025-01-01T00:00:00Z'),
      played('Emma Stone & Ryan Gosling', 'Ein', 'La La Land', 2, '2026-06-01T00:00:00Z'),
      played('Justin Hurwitz', 'To', 'La La Land', 1),
    ] })
    await startVinylSide(input({ tekaren_record_copy_id: 9 }), d)
    expect(queued[0][0].artistName).toBe('Emma Stone & Ryan Gosling')
  })

  it('never takes a track title from another album, and asks instead', async () => {
    const { d, logged, queued } = deps({ archive: async () => [
      played('Ryan Gosling & Emma Stone', 'Ein', 'La La Land', 4),
      played('Some Band', 'To', 'Another Record', 40),
    ] })
    const res = await startVinylSide(input({ tekaren_record_copy_id: 9 }), d)
    expect(res).toMatchObject({
      status: 'needs_artists', side: 'A',
      unplaced: [{ position: 2, title: 'To' }],
      placed: [{ position: 1, title: 'Ein', artist: 'Ryan Gosling & Emma Stone' }],
    })
    expect(logged).toEqual([])
    expect(queued).toEqual([])
  })

  it('starts once Markus names the artists the archive could not place', async () => {
    const { d, queued } = deps({ archive: async () => [played('Ryan Gosling & Emma Stone', 'Ein', 'La La Land', 4)] })
    const res = await startVinylSide(input({ tekaren_record_copy_id: 9, track_artists: [{ position: 2, artist: 'Justin Hurwitz' }] }), d)
    expect(res.status).toBe('queued')
    expect(queued[0].map((r) => r.artistName)).toEqual(['Ryan Gosling & Emma Stone', 'Justin Hurwitz'])
  })

  it('asks in a preview too, so the phone page can show the question', async () => {
    const { d } = deps()
    expect(await startVinylSide(input({ tekaren_record_copy_id: 9, preview: true }), d)).toMatchObject({
      status: 'needs_artists', unplaced: [{ position: 1 }, { position: 2 }],
    })
  })

  it('leaves a record with one artist alone, and does not read the archive for it', async () => {
    const archive = vi.fn(async () => [])
    const { d, queued } = deps({ archive })
    await startVinylSide(input({ record: 'florescence', track_artists: [{ position: 1, artist: 'Someone Else' }] }), d)
    expect(archive).not.toHaveBeenCalled()
    expect(queued[0].map((r) => [r.artistName, r.albumArtist])).toEqual([['Maisie Peters', null], ['Maisie Peters', null]])
  })
})
