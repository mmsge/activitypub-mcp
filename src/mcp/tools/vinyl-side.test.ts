import { describe, it, expect, vi } from 'vitest'
import { startVinylSide, startVinylSideSchema, type StartVinylSideDeps } from './vinyl-side.js'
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

function deps(over: Partial<StartVinylSideDeps> = {}) {
  const logged: unknown[] = []
  const queued: NewQueueRow[][] = []
  const d: StartVinylSideDeps = {
    now: NOW,
    canWrite: () => true,
    ownedRecords: async () => ({ records: [florescenceSplit, standIn, deluxe, compilation], error: null }),
    trackLength: vi.fn(async (_a: string, t: string) => (t === 'To' ? 190 : null)),
    logPlay: async (input) => { logged.push(input); return { logged: { id: 'play-1' } } },
    queue: async (_id, rows) => { queued.push(rows); return rows.length },
    lastRecord: async () => null,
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

  it('says why it will not: no such side, compilation, unknown record, Tekaren down', async () => {
    const { d } = deps()
    expect(await startVinylSide(input({ record: 'Florescence', side: 'C' }), d)).toMatchObject({ status: 'no_such_side' })
    expect(await startVinylSide(input({ tekaren_record_copy_id: 9 }), d)).toMatchObject({ status: 'no_artist' })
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
