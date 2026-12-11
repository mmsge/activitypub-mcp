import { describe, it, expect } from 'vitest'
import { findAlbumRuns, type CandidateScrobble } from './vinyl-candidates.js'

const t0 = Date.parse('2026-12-01T15:31:58Z')
const at = (min: number) => new Date(t0 + min * 60_000)
const s = (min: number, track: string, album: string | null = 'Spindelvevriff', artist = 'Janove'): CandidateScrobble =>
  ({ playedAt: at(min), track, artist, album })

const SIDE = ['Spindelvevriff', 'En Større Dag', 'Bak En Sky Heim', 'Scenario', 'Et Hjerte Som Sloss', 'Marlene', 'En Til Som Deg']

describe('findAlbumRuns', () => {
  it('finds one whole album as one run, across a side flip', () => {
    const rows = SIDE.map((n, i) => s(i * 4 + (i >= 4 ? 3 : 0), n))
    const runs = findAlbumRuns(rows)
    expect(runs).toHaveLength(1)
    expect(runs[0]).toMatchObject({ album: 'Spindelvevriff', artist: 'Janove', tracks: SIDE })
    expect(runs[0].startedAt).toEqual(at(0))
  })

  it('splits the same album played twice in a row where track one comes back', () => {
    const first = SIDE.map((n, i) => s(i * 4, n))
    const second = SIDE.map((n, i) => s(54 + i * 4, n))
    const runs = findAlbumRuns([...first, ...second])
    expect(runs).toHaveLength(2)
    expect(runs[1].startedAt).toEqual(at(54))
  })

  it('splits when the album changes or a gap is too long', () => {
    const rows = [
      ...SIDE.slice(0, 5).map((n, i) => s(i * 4, n)),
      s(21, 'Other song', 'Other album'),
      ...SIDE.slice(0, 5).map((n, i) => s(100 + i * 4, n)),
      ...SIDE.slice(5).map((n, i) => s(200 + i * 4, n)),
    ]
    const runs = findAlbumRuns(rows)
    expect(runs.map((r) => r.tracks.length)).toEqual([5, 5])
  })

  it('drops short runs and scrobbles without an album', () => {
    expect(findAlbumRuns([s(0, 'A'), s(3, 'B'), s(6, 'C'), s(9, 'D')])).toEqual([])
    expect(findAlbumRuns(SIDE.map((n, i) => s(i * 4, n, null)))).toEqual([])
    expect(findAlbumRuns([s(0, 'A'), s(3, 'B'), s(6, 'C'), s(9, 'D')], 4)).toHaveLength(1)
  })

  it('treats a double scrobble as one play, but a later repeat as a restart', () => {
    const rows = [s(0, 'A'), s(0.1, 'A'), s(3, 'B'), s(6, 'C'), s(9, 'D'), s(12, 'E')]
    const runs = findAlbumRuns(rows)
    expect(runs).toHaveLength(1)
    expect(runs[0].tracks).toEqual(['A', 'B', 'C', 'D', 'E'])
  })

  it('keeps a reprise in the run: the two «City of Stars» on La La Land (2026-12-11)', () => {
    const album = 'La La Land (Original Motion Picture Soundtrack)'
    const play = ([hm, track, artist]: string[]): CandidateScrobble =>
      ({ playedAt: new Date(`2026-12-11T${hm}Z`), track, artist, album })
    const rows = [
      ['14:43:56', 'Another Day of Sun', 'La La Land Cast'],
      ['14:47:44', 'Someone In The Crowd', 'Emma Stone, Callie Hernandez, Sonoya Mizuno & Jessica Rothe'],
      ['14:52:03', "Mia & Sebastian's Theme", 'Justin Hurwitz'],
      ['14:53:40', 'A Lovely Night', 'Ryan Gosling & Emma Stone'],
      ['14:57:36', "Herman's Habit", 'Justin Hurwitz'],
      ['14:59:27', 'City Of Stars', 'Ryan Gosling'],
      ['15:01:18', 'Planetarium', 'Justin Hurwitz'],
      ['15:05:36', 'Summer Montage / Madeline', 'Justin Hurwitz'],
      ['15:07:40', 'City of Stars', 'Ryan Gosling & Emma Stone'],
      ['15:10:09', 'Start a Fire', 'John Legend'],
      ['15:13:21', 'Engagement Party', 'Justin Hurwitz'],
      ['15:14:48', 'Audition (The Fools Who Dream)', 'Emma Stone'],
      ['15:18:36', 'Epilogue', 'Justin Hurwitz'],
      ['15:26:15', 'The End', 'Justin Hurwitz'],
      ['15:27:01', 'City of Stars (Humming)', 'Justin Hurwitz featuring Emma Stone'],
    ].map(play)
    const runs = findAlbumRuns(rows)
    expect(runs).toHaveLength(1)
    expect(runs[0].tracks).toHaveLength(15)
    expect(runs[0].startedAt).toEqual(new Date('2026-12-11T14:43:56Z'))
    expect(runs[0].endedAt).toEqual(new Date('2026-12-11T15:27:01Z'))
  })

  it('still splits when one of the first tracks comes back, but not a later one', () => {
    const restart = [...SIDE.map((n, i) => s(i * 4, n)), s(30, SIDE[2]), s(34, SIDE[3]), s(38, SIDE[4]), s(42, SIDE[5]), s(46, SIDE[6])]
    expect(findAlbumRuns(restart).map((r) => r.tracks.length)).toEqual([7, 5])
    const reprise = [...SIDE.map((n, i) => s(i * 4, n)), s(30, SIDE[3])]
    expect(findAlbumRuns(reprise).map((r) => r.tracks.length)).toEqual([8])
  })

  it('names the run after the credit most tracks carry', () => {
    const rows = ['A', 'B', 'C', 'D', 'E'].map((n, i) =>
      s(i * 3, n, 'Florescence', i === 2 ? 'Maisie Peters & Julia Michaels' : 'Maisie Peters'))
    expect(findAlbumRuns(rows)[0].artist).toBe('Maisie Peters')
  })
})

// ---- Owned records (ADR 0081) ----------------------------------------------------------

import { findOwnedRuns, findSearchRuns, matchKey, artistMatches, isCompilationCredit, recordArtistMatches, recordFor, recordForAlbumRun, type OwnedRecord } from './vinyl-candidates.js'

const rec = (id: number, title: string, artist: string, tracks: string[], format = 'lp', album_title: string | null = title): OwnedRecord =>
  ({ record_copy_id: id, title, artist, album_title, format, tracks: tracks.map((t, i) => ({ number: String(i + 1), title: t })) })

const KAIZERS_SINGLE = rec(2, 'Dine Gamle Dager Er Nå', 'Kaizers Orchestra', ['Dine Gamle Dager Er Nå', 'Ompa Til Du Dør'], 'single')
const FLORESCENCE = rec(5, 'Florescence', 'Maisie Peters', ['Audrey Hepburn', 'You You You', 'Flat Earther'])
const FLAT_EARTHER_7 = rec(7, 'Flat Earther', 'Maisie Peters', ['Flat Earther'], 'single')
const SYNNE = rec(6, 'Jeg går ned med dette skipet', 'Synne Sørgjerd', [])

describe('matchKey and artistMatches', () => {
  it('ignores case, accents, curly quotes, featuring and remaster tags', () => {
    expect(matchKey('Girl’s Just Flying')).toBe(matchKey("girl's just flying"))
    expect(matchKey('Café (feat. Someone)')).toBe('cafe')
    expect(matchKey('Song - 2011 Remastered')).toBe('song')
    expect(matchKey('Sørgjerd')).toBe('sørgjerd')
  })
  it('counts a featured credit as the main artist', () => {
    expect(artistMatches('Maisie Peters & Julia Michaels', 'Maisie Peters')).toBe(true)
    expect(artistMatches('Maisie Peterson', 'Maisie Peters')).toBe(false)
  })
})

describe('findOwnedRuns', () => {
  it('finds a single of two tracks, side A then side B', () => {
    const runs = findOwnedRuns([
      s(0, 'Dine Gamle Dager Er Nå', 'Dine Gamle Dager Er Nå', 'Kaizers Orchestra'),
      s(6, 'Ompa Til Du Dør', 'Dine Gamle Dager Er Nå', 'Kaizers Orchestra'),
    ], [KAIZERS_SINGLE, FLORESCENCE])
    expect(runs).toHaveLength(1)
    expect(runs[0]).toMatchObject({ album: 'Dine Gamle Dager Er Nå', artist: 'Kaizers Orchestra', tracks: ['Dine Gamle Dager Er Nå', 'Ompa Til Du Dør'] })
    expect(runs[0].record.record_copy_id).toBe(2)
  })

  it('finds one track of a single on its own, and skips songs not on the shelf', () => {
    const runs = findOwnedRuns([
      s(0, 'Something Else', 'Other', 'Kaizers Orchestra'),
      s(5, 'Dine Gamle Dager Er Nå', null, 'Kaizers Orchestra'),
      s(60, 'Unrelated', 'X', 'Nobody'),
    ], [KAIZERS_SINGLE])
    expect(runs).toHaveLength(1)
    expect(runs[0].album).toBe('Dine Gamle Dager Er Nå')
  })

  it('splits two plays of the single when the A side comes back', () => {
    const runs = findOwnedRuns([
      s(0, 'Dine Gamle Dager Er Nå', null, 'Kaizers Orchestra'),
      s(5, 'Ompa Til Du Dør', null, 'Kaizers Orchestra'),
      s(10, 'Dine Gamle Dager Er Nå', null, 'Kaizers Orchestra'),
    ], [KAIZERS_SINGLE])
    expect(runs).toHaveLength(2)
  })

  it('matches a record with no tracklist on its album name', () => {
    const runs = findOwnedRuns([s(0, 'Any Song', 'Jeg går ned med dette skipet', 'Synne Sørgjerd')], [SYNNE])
    expect(runs[0].record.record_copy_id).toBe(6)
  })
})

describe('recordFor', () => {
  it('prefers the record whose title is the scrobbled album, else the shortest record', () => {
    const fromAlbum = s(0, 'Flat Earther', 'Florescence', 'Maisie Peters')
    const lone = s(0, 'Flat Earther', 'Some Playlist Comp', 'Maisie Peters')
    expect(recordFor(fromAlbum, [FLORESCENCE, FLAT_EARTHER_7])?.record_copy_id).toBe(5)
    expect(recordFor(lone, [FLORESCENCE, FLAT_EARTHER_7])?.record_copy_id).toBe(7)
  })
  it('names the copy an album run was a play of', () => {
    const run = findAlbumRuns(SIDE.map((n, i) => s(i * 4, n)))[0]
    expect(recordForAlbumRun(run, [rec(1, 'Spindelvevriff', 'Janove', SIDE)])?.record_copy_id).toBe(1)
    expect(recordForAlbumRun(run, [FLORESCENCE])).toBeNull()
  })
})

describe('a Various Artists record (ADR 0084)', () => {
  const LA_LA_LAND = rec(13, 'La La Land: Original Motion Picture Soundtrack', 'Various Artists',
    ['Another Day of Sun', 'City of Stars'])
  const ALBUM = 'La La Land (Original Motion Picture Soundtrack)'

  it('knows the compilation credits', () => {
    expect(isCompilationCredit('Various Artists')).toBe(true)
    expect(isCompilationCredit('Diverse artister')).toBe(true)
    expect(isCompilationCredit('Justin Hurwitz')).toBe(false)
    expect(recordArtistMatches('Justin Hurwitz', 'Various Artists')).toBe(true)
    expect(recordArtistMatches('Justin Hurwitz', 'Sigrid')).toBe(false)
  })

  it('names the copy of an album run scrobbled under the composer', () => {
    const run = findAlbumRuns(['Another Day of Sun', 'Someone In The Crowd', 'City of Stars', 'Planetarium', 'Epilogue']
      .map((n, i) => s(i * 4, n, ALBUM, 'Justin Hurwitz')))[0]
    expect(recordForAlbumRun(run, [LA_LA_LAND])?.record_copy_id).toBe(13)
  })

  it('takes a track only when the scrobbled album is the record, never a song of the same title', () => {
    expect(recordFor(s(0, 'City of Stars', ALBUM, 'Ryan Gosling'), [LA_LA_LAND])?.record_copy_id).toBe(13)
    expect(recordFor(s(0, 'City of Stars', 'City of Stars (Cover)', 'Someone Else'), [LA_LA_LAND])).toBeNull()
  })
})

describe('findSearchRuns', () => {
  it('cuts search hits into sessions per artist and gap', () => {
    const runs = findSearchRuns([
      s(0, 'Hit', 'Single X', 'Band'),
      s(4, 'B-side', 'Single X', 'Band'),
      s(60, 'Hit', 'Single X', 'Band'),
    ])
    expect(runs).toHaveLength(2)
    expect(runs[0]).toMatchObject({ album: 'Single X', tracks: ['Hit', 'B-side'] })
  })
})
