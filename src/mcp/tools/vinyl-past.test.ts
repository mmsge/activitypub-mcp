import { describe, expect, it, vi } from 'vitest'
import { lastfmDayUrl, overlaps, type PlaySpan } from '../../lib/vinyl-history.js'
import type { SideRecord } from '../../lib/vinyl-side.js'
import { logPastSides, logPastSidesSchema, type LogPastSidesInput } from './vinyl-past.js'

const track = (position: number, number: string | null, length_s: number | null = 600) => ({ position, number, title: `Spor ${position}`, length_s })
const record = (over: Partial<SideRecord> = {}) => ({
  record_copy_id: 5, title: 'Dobbel', artist: 'Kari', album_title: null, format: 'lp',
  tracks: [track(1, 'A1'), track(2, 'A2'), track(3, 'B1'), track(4, 'C1')], ...over,
}) as SideRecord
const NOW = new Date('2026-12-26T20:00:00Z')

function setup(rec = record(), others: PlaySpan[] = []) {
  const logPlay = vi.fn(async (i: { side?: string }) => ({ logged: { id: `id-${i.side}` } }))
  const queue = vi.fn(async (_: string, rows: unknown[]) => rows.length)
  const cut = vi.fn()
  const active = vi.fn()
  const ownedRecords = vi.fn(async () => ({ records: [rec], error: null }))
  const run = (i: Partial<LogPastSidesInput>, canWrite = true) => logPastSides(
    { tekaren_record_copy_id: 5, started_at: '2026-12-25T18:00:00Z', ...i },
    { now: NOW, logPlay, queue, cut, active, ownedRecords, canWrite: () => canWrite, trackLength: async () => null, archive: async () => [], playsBetween: async () => others },
  )
  return { run, logPlay, queue, cut, active, ownedRecords }
}

describe('logPastSides', () => {
  it('logs the whole record, a side after another with time for the flip, and cuts nothing', async () => {
    const t = setup()
    expect(await t.run({})).toMatchObject({ status: 'logged', sides: ['A', 'B', 'C'], play_ids: ['id-A', 'id-B', 'id-C'], to_lastfm: true, ends_at: '2026-12-25T18:44:00.000Z' })
    expect(t.logPlay.mock.calls.map(([p]) => [p.side, (p as any).started_at])).toEqual([
      ['A', '2026-12-25T18:00:00.000Z'], ['B', '2026-12-25T18:22:00.000Z'], ['C', '2026-12-25T18:34:00.000Z'],
    ])
    expect(t.queue.mock.calls.map(([id, rows]) => [id, rows.length])).toEqual([['id-A', 2], ['id-B', 1], ['id-C', 1]])
    expect(t.active).not.toHaveBeenCalled()
    expect(t.cut).not.toHaveBeenCalled()
    expect(t.ownedRecords).toHaveBeenCalledTimes(1)
  })

  it('takes only the sides asked for, in order', async () => {
    const t = setup()
    expect(await t.run({ sides: ['C', 'A', 'A'] })).toMatchObject({ status: 'logged', sides: ['A', 'C'], ends_at: '2026-12-25T18:32:00.000Z' })
  })

  it('only logs what is too old for Last.fm, with its end, also without write access', async () => {
    const t = setup()
    expect(await t.run({ sides: ['A'], started_at: '2026-12-01T18:00:00Z' }, false)).toMatchObject({ status: 'logged', to_lastfm: false })
    expect(t.logPlay).toHaveBeenCalledWith(expect.objectContaining({ ended_at: '2026-12-01T18:10:00.000Z' }))
    expect(t.queue).not.toHaveBeenCalled()
    expect(await t.run({ sides: ['A'] }, false)).toMatchObject({ status: 'not_configured' })
  })

  it('writes nothing when a later side would not be over yet, or does not exist', async () => {
    const t = setup()
    expect(await t.run({ started_at: '2026-12-26T19:20:00Z' })).toMatchObject({ status: 'not_over' })
    expect(await t.run({ started_at: '2026-12-26T21:00:00Z' })).toMatchObject({ status: 'not_over' })
    expect(await t.run({ sides: ['A', 'D'] })).toMatchObject({ status: 'no_such_side', side: 'D' })
    expect(await t.run({ tekaren_record_copy_id: 6 })).toMatchObject({ status: 'not_found' })
    expect(t.logPlay).not.toHaveBeenCalled()
  })

  it('asks for the split first, and then logs every side in it', async () => {
    const t = setup(record({ tracks: [1, 2, 3, 4].map((n) => track(n, String(n))) }))
    expect(await t.run({})).toMatchObject({ status: 'needs_split', side: 'A', proposal: { A: [1, 2], B: [3, 4] } })
    expect(t.logPlay).not.toHaveBeenCalled()
    expect(await t.run({ split: { A: [1], B: [2, 3, 4] } })).toMatchObject({ status: 'logged', sides: ['A', 'B'] })
    expect(t.queue.mock.calls.map(([, rows]) => rows.length)).toEqual([1, 3])
  })

  it('refuses to lie over another play, but not over itself', async () => {
    const at = (iso: string) => new Date(`2026-12-25T${iso}:00Z`)
    const other = { copyId: 9, side: 'B', album: 'Anna', startedAt: at('18:30'), endsAt: at('18:50') }
    const t = setup(record(), [other])
    expect(await t.run({})).toMatchObject({ status: 'overlaps', other: { album: 'Anna', side: 'B', started_at: '2026-12-25T18:30:00.000Z' } })
    expect(await t.run({ sides: ['A'] })).toMatchObject({ status: 'logged' })
    const again = setup(record(), [{ copyId: 5, side: 'A', album: 'Dobbel', startedAt: at('18:00'), endsAt: at('18:20') }])
    expect(await again.run({ sides: ['A'] })).toMatchObject({ status: 'logged' })
  })

  it('takes a time and at least one side', () => {
    const ok = { tekaren_record_copy_id: 5, started_at: '2026-12-25T18:00:00Z' }
    expect(logPastSidesSchema.safeParse(ok).success).toBe(true)
    expect(logPastSidesSchema.safeParse({ ...ok, sides: [] }).success).toBe(false)
    expect(logPastSidesSchema.safeParse({ tekaren_record_copy_id: 5 }).success).toBe(false)
  })
})

describe('overlaps', () => {
  const span = (from: number, to: number) => ({ startedAt: new Date(from * 60_000), endsAt: new Date(to * 60_000) })
  it('lets a guessed flip touch the next side, and never a short single be swallowed', () => {
    expect(overlaps(span(0, 20), span(18, 38))).toBe(false)
    expect(overlaps(span(0, 20), span(16, 38))).toBe(true)
    expect(overlaps(span(0, 20), span(20, 40))).toBe(false)
    expect(overlaps(span(5, 8), span(0, 20))).toBe(true)
  })
})

it('points at the day in Oslo, and nowhere without a user', () => {
  expect(lastfmDayUrl(new Date('2026-12-25T23:30:00Z'), 'kari n')).toBe('https://www.last.fm/user/kari%20n/library?from=2026-12-26&to=2026-12-26')
  expect(lastfmDayUrl(new Date(), '')).toBeNull()
})
