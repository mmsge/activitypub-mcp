import { describe, it, expect } from 'vitest'
import { buildShelf, getVinylShelf, recordForPlay, type ShelfPlay } from './vinyl-shelf.js'
import type { OwnedRecord } from '../../lib/vinyl-candidates.js'

const rec = (id: number, title: string, artist: string, extra: Partial<OwnedRecord> = {}): OwnedRecord =>
  ({ record_copy_id: id, title, artist, album_title: title, format: 'lp', status: 'on_shelf', tracks: [], ...extra })

const play = (id: string, artist: string, album: string, at: string, copy: number | null = null): ShelfPlay =>
  ({ id, artist, album, startedAt: new Date(at), tekarenRecordCopyId: copy })

const JANOVE = rec(1, 'Spindelvevriff', 'Janove', { signed: true, year: 2018, cover_url: 'https://coverartarchive.org/x' })
const LA_LA_LAND = rec(13, 'La La Land: Original Motion Picture Soundtrack', 'Various Artists')
const SIGRID = rec(8, 'Sucker Punch', 'Sigrid')

describe('recordForPlay', () => {
  it('takes the copy id first, then artist and album name', () => {
    expect(recordForPlay(play('a', 'Whoever', 'Whatever', '2026-12-01T10:00:00Z', 8), [JANOVE, SIGRID])).toEqual({ record: SIGRID, by: 'copy_id' })
    expect(recordForPlay(play('a', 'Janove', 'Spindelvevriff', '2026-12-01T10:00:00Z'), [JANOVE])).toEqual({ record: JANOVE, by: 'name' })
  })
  it('finds a soundtrack filed as Various Artists under the composer', () => {
    expect(recordForPlay(play('a', 'Justin Hurwitz', 'La La Land (Original Motion Picture Soundtrack)', '2026-12-11T14:43:56Z'), [LA_LA_LAND])?.record).toBe(LA_LA_LAND)
  })
  it('falls back to the name when the copy id is no longer on the shelf', () => {
    expect(recordForPlay(play('a', 'Janove', 'Spindelvevriff', '2026-12-01T10:00:00Z', 99), [JANOVE])?.by).toBe('name')
  })
})

describe('buildShelf', () => {
  it('counts plays per record, keeps never-played records, and lists the unmatched', () => {
    const out = buildShelf([JANOVE, SIGRID], [
      play('1', 'Janove', 'Spindelvevriff', '2026-12-01T15:31:58Z', 1),
      play('2', 'Janove', 'Spindelvevriff', '2026-12-01T16:26:00Z'),
      play('3', 'Sabrina Carpenter', 'fruitcake', '2026-12-09T09:10:20Z'),
    ])
    const j = out.records.find((r) => r.record_copy_id === 1)!
    expect(j).toMatchObject({ signed: true, plays: 2, plays_matched_by_name: 1, year: 2018, cover_url: 'https://coverartarchive.org/x',
      first_played_at: '2026-12-01T15:31:58.000Z', last_played_at: '2026-12-01T16:26:00.000Z' })
    expect(out.records.find((r) => r.record_copy_id === 8)).toMatchObject({ plays: 0, last_played_at: null })
    expect(out.totals).toEqual({ records: 2, played: 1, never_played: 1, plays: 3 })
    expect(out.unmatched_plays.map((p) => p.album)).toEqual(['fruitcake'])
    expect(j).not.toHaveProperty('tracks')
  })
})

describe('getVinylShelf', () => {
  it('says why when the shelf cannot be read', async () => {
    const out = await getVinylShelf({ include_tracks: false }, {
      ownedRecords: async () => ({ records: [], error: 'TEKAREN_READ_KEY er ikkje sett' }),
      plays: async () => [play('1', 'Janove', 'Spindelvevriff', '2026-12-01T15:31:58Z')],
    })
    expect(out.tekaren_error).toBe('TEKAREN_READ_KEY er ikkje sett')
    expect(out.records).toEqual([])
    expect(out.unmatched_plays).toHaveLength(1)
  })
})
