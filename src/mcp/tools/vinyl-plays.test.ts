import { describe, it, expect } from 'vitest'
import { loggedPlayFor,
  finaleAlbumUrl,
  getVinylPlaysSchema,
  logVinylPlaySchema,
  logVinylPlayBaseSchema,
  deleteVinylPlaySchema,
  vinylPlayRow,
} from './vinyl-plays.js'

describe('finaleAlbumUrl', () => {
  it('builds the link Finale opens on the album page', () => {
    expect(finaleAlbumUrl('Janove', 'Spindelvevriff'))
      .toBe('finale://album?name=Spindelvevriff&artist=Janove')
  })

  it('encodes spaces, ampersands and non-ASCII letters', () => {
    const url = finaleAlbumUrl('Synne Sørgjerd', 'Jeg går ned med dette skipet')
    const q = new URLSearchParams(url.split('?')[1])
    // The round trip is what matters: Finale must read back the Last.fm spelling.
    expect(q.get('artist')).toBe('Synne Sørgjerd')
    expect(q.get('name')).toBe('Jeg går ned med dette skipet')
    expect(new URLSearchParams(finaleAlbumUrl('A & B', 'X')).toString()).not.toContain('& B')
  })
})

describe('logVinylPlaySchema', () => {
  const base = { artist: 'Maisie Peters', album: 'Florescence', started_at: '2026-12-02T16:04:10Z' }

  it('defaults to a manual whole-record play', () => {
    const parsed = logVinylPlaySchema.parse(base)
    expect(parsed.source).toBe('manual')
    expect(parsed.side).toBeUndefined()
  })

  it('accepts every field', () => {
    const parsed = logVinylPlaySchema.parse({
      ...base, ended_at: '2026-12-02T18:00:00+01:00', source: 'scrobble_match',
      side: 'B', tekaren_record_copy_id: 5, note: 'Signed copy',
    })
    expect(parsed.tekaren_record_copy_id).toBe(5)
  })

  it('refuses an end before the start, compared as instants', () => {
    expect(() => logVinylPlaySchema.parse({ ...base, ended_at: '2026-12-02T16:00:00Z' })).toThrow()
    // 17:05 in Oslo is 16:05 UTC, after the start: a later wall clock in another zone is fine.
    expect(() => logVinylPlaySchema.parse({ ...base, ended_at: '2026-12-02T17:05:00+01:00' })).not.toThrow()
  })

  it('refuses unknown sources, bad sides and blank names', () => {
    expect(() => logVinylPlaySchema.parse({ ...base, source: 'spotify' })).toThrow()
    expect(() => logVinylPlaySchema.parse({ ...base, side: 'side A' })).toThrow()
    expect(() => logVinylPlaySchema.parse({ ...base, artist: '  ' })).toThrow()
    expect(() => logVinylPlaySchema.parse({ ...base, started_at: 'yesterday' })).toThrow()
  })

  it('exposes the same fields to MCP as it validates', () => {
    expect(Object.keys(logVinylPlayBaseSchema.shape).sort()).toEqual(
      ['album', 'artist', 'ended_at', 'note', 'side', 'source', 'started_at', 'tekaren_record_copy_id'],
    )
  })
})

describe('vinylPlayRow', () => {
  it('maps the tool input onto the table and keeps the Last.fm spelling', () => {
    const row = vinylPlayRow(logVinylPlaySchema.parse({
      artist: 'Janove', album: 'Spindelvevriff', started_at: '2026-12-01T15:31:58Z',
      ended_at: '2026-12-01T16:00:58Z', source: 'scrobble_match', tekaren_record_copy_id: 1,
    }))
    expect(row).toEqual({
      artistName: 'Janove',
      albumName: 'Spindelvevriff',
      startedAt: new Date('2026-12-01T15:31:58Z'),
      endedAt: new Date('2026-12-01T16:00:58Z'),
      source: 'scrobble_match',
      side: null,
      tekarenRecordCopyId: 1,
      looseRecordId: null,
      note: null,
    })
  })
})

describe('getVinylPlaysSchema and deleteVinylPlaySchema', () => {
  it('defaults to newest first, 50 rows', () => {
    const parsed = getVinylPlaysSchema.parse({})
    expect(parsed.sort_order).toBe('desc')
    expect(parsed.limit).toBe(50)
  })

  it('needs a uuid to delete', () => {
    expect(() => deleteVinylPlaySchema.parse({ id: '1' })).toThrow()
    expect(deleteVinylPlaySchema.parse({ id: '7f0c1a8e-2b7d-4c55-9e0a-3f1b2c4d5e6f' }).id).toBeTruthy()
  })
})

describe('loggedPlayFor', () => {
  // 25 December 2026: the side was logged with Tekaren's spelling and scrobbled with
  // Last.fm's, so the finder offered to log it a second time.
  const play = {
    id: 'a', album: 'Songs in the Key of Springfield',
    startedAt: new Date('2026-12-25T08:56:24.518Z'), endedAt: new Date('2026-12-25T09:09:48.518Z'),
  }
  const run = (album: string, iso: string) => ({ album, startedAt: new Date(iso) })

  it('finds the play when the album differs only in case', () => {
    expect(loggedPlayFor(run('Songs In The Key Of Springfield', '2026-12-25T08:56:24Z'), [play])).toBe(play)
  })

  it('leaves another edition, or a play at another time, unlogged', () => {
    expect(loggedPlayFor(run('Songs In The Key Of Springfield (Deluxe)', '2026-12-25T08:56:24Z'), [play])).toBeUndefined()
    expect(loggedPlayFor(run('Songs In The Key Of Springfield', '2026-12-25T12:00:00Z'), [play])).toBeUndefined()
  })
})
