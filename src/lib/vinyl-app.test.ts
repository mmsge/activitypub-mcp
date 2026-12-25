import { describe, expect, it } from 'vitest'
import { appNow, appShelf, sideAfter } from './vinyl-app.js'
import type { OwnedRecord } from './vinyl-candidates.js'
import type { LatestSide } from './vinyl-side-store.js'

const record = (over: Partial<OwnedRecord> = {}): OwnedRecord => ({
  record_copy_id: 1, title: 'The Collection', artist: 'Janove', album_title: null, format: 'LP',
  tracks: ['A1', 'A2', 'B1', 'C1'].map((number, i) => ({ position: i + 1, number, title: `Spor ${number}`, length_s: 200 })),
  ...over,
})
const play = (side: string | null, iso: string, copy: number | null = 1) => ({
  id: iso, artist: 'Janove', album: 'The Collection', startedAt: new Date(iso), tekarenRecordCopyId: copy, side,
})

describe('sideAfter', () => {
  it('is the next side, and null after the last or when unknown', () => {
    expect(sideAfter(['A', 'B'], 'A')).toBe('B')
    expect(sideAfter(['A', 'B'], 'B')).toBeNull()
    expect(sideAfter(null, 'A')).toBeNull()
    expect(sideAfter(['A', 'B'], null)).toBeNull()
  })
})

describe('appShelf', () => {
  it('offers the side after the latest play, whatever order the plays come in', () => {
    const [r] = appShelf([record()], [play('B', '2026-12-24T22:00:00Z'), play('A', '2026-12-24T21:00:00Z')])
    expect(r).toMatchObject({ last_side: 'B', next_side: 'C', plays: 1, barcode: null })
    expect(r.sides?.map((s) => [s.side, s.tracks.length])).toEqual([['A', 2], ['B', 1], ['C', 1]])
  })

  it('starts over after the last side, and at the first side of a record never played', () => {
    expect(appShelf([record()], [play('C', '2026-12-24T22:00:00Z')])[0].next_side).toBe('A')
    expect(appShelf([record()], [])[0]).toMatchObject({ next_side: 'A', last_side: null, last_played_at: null })
  })

  it('says when the last side has been played, and only then', () => {
    const finished = (side: string | null) => appShelf([record()], side ? [play(side, '2026-12-24T22:00:00Z')] : [])[0].finished
    expect([finished('C'), finished('B'), finished(null)]).toEqual([true, false, false])
    const unsplit = record({ tracks: [{ position: 1, number: '1', title: 'Ein' }] })
    expect(appShelf([unsplit], [play('B', '2026-12-24T22:00:00Z')])[0].finished).toBe(false)
  })

  it('says it does not know the sides instead of guessing', () => {
    const r = record({ tracks: [{ position: 1, number: '1', title: 'Ein' }] })
    expect(appShelf([r], [])[0]).toMatchObject({ sides: null, next_side: null })
  })
})

describe('appNow', () => {
  const latest: LatestSide = {
    playId: 'p', copyId: 1, side: 'A', albumName: 'The Collection', startedAt: new Date('2026-12-24T22:00:00Z'),
    tracks: [0, 200].map((s, i) => ({
      position: i + 1, trackName: `Spor A${i + 1}`, artistName: 'Janove', durationS: 200, status: i ? 'queued' : 'sent',
      startedAt: new Date(Date.parse('2026-12-24T22:00:00Z') + s * 1000),
    })),
  }

  it('gives the side, when it ends, how long undo works and what comes next', () => {
    expect(appNow(latest, [record()], new Date('2026-12-24T22:04:00Z'))).toMatchObject({
      side: 'A', next_side: 'B', ends_at: '2026-12-24T22:06:40.000Z', undo_until: '2026-12-24T22:03:20.000Z',
    })
  })

  it('is nothing once the last track has ended, and with no side', () => {
    expect(appNow(latest, [record()], new Date('2026-12-24T22:06:40Z'))).toBeNull()
    expect(appNow(null, [], new Date())).toBeNull()
  })

  it('still answers when Tekaren is down', () => {
    expect(appNow(latest, [], new Date('2026-12-24T22:01:00Z'))).toMatchObject({ title: 'The Collection', next_side: null })
  })
})
