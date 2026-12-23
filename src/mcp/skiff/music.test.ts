import { describe, expect, it } from 'vitest'
import type { OwnedRecord } from '../../lib/vinyl-candidates.js'
import type { ShelfPlay } from '../tools/vinyl-shelf.js'
import { answerListening, answerNow, answerPlays, answerRaces, answerRecords, findPlayed, type Now, type Plays, type Race } from './music.js'
import type { Gig } from './stage.js'
import { MAX_LIST } from './text.js'
import { parseWhen } from './when.js'

const NOW = new Date('2026-12-23T16:00:00Z') // a Wednesday, 17:00 in Oslo
const d = (s: string): Date => new Date(s)

const p = (artist: string, album: string | null, track: string, plays: number, ever = plays, more: Partial<Plays> = {}): Plays =>
  ({ artist, album, track, plays, ever, first: d('2020-01-01T12:00:00Z'), last: d('2026-12-20T12:00:00Z'), ...more })

const ROWS: Plays[] = [
  p('Kaizers Orchestra', 'Maestro', 'Maestro', 4, 20, { first: d('2016-09-20T14:04:32Z') }),
  p('Kaizers Orchestra', 'Maestro', 'KGB', 1, 10),
  p('Kaizers Orchestra', 'Ompa til du dør', 'Ompa til du dør', 0, 30, { last: d('2026-12-21T23:30:00Z') }),
  p('Synne Sørgjerd', 'Album éin', 'Så fint', 3, 40),
  p('Synne Sorgjerd', 'Album éin', 'Så fint', 1, 2),
  p('Maisie Peters', 'The Good Witch', 'The Good Witch', 2, 50),
  p('Maisie Peters', 'The Good Witch', 'Lost the Breakup', 5, 90),
  p('Taylor Swift', 'Lover', 'Lover', 0, 70),
  p('James Taylor', null, 'Fire and Rain', 0, 3),
  p('The The', null, 'This Is the Day', 1, 1),
  p('Anastasia', null, 'Paid', 0, 9),
]
const ALL = parseWhen(undefined, NOW)

describe('get_listening', () => {
  const now = (more: Partial<Now>) => answerNow({
    playing: null, side: null, recent: [{ track: 'Joy to the World', artist: 'Mariah Carey', at: d('2026-12-23T15:57:15Z') }], ...more,
  }, NOW)

  it('says what is on, and the last songs in Oslo time', () => {
    expect(now({ playing: { track: 'River', artist: 'Maisie Peters' } })).toMatch(/^Playing now: River by Maisie Peters\.\n/)
    expect(now({})).toBe('Nothing is playing now, as far as Last.fm knows.\nThe last songs played, newest first:\n1. 23 December 2026 16:57: Joy to the World by Mariah Carey')
    expect(now({ playing: undefined })).toContain('is unknown')
    expect(now({ recent: [] })).toContain('No songs are on record.')
  })

  it('puts the turntable first, with the song the needle is on', () => {
    const queued = [['Silent Night', '15:50'], ['Joy', '15:58'], ['Later', '16:03']].map(([trackName, at]) =>
      ({ trackName, artistName: 'Mariah Carey', startedAt: d(`2026-12-23T${at}:00Z`) }))
    const side = { albumName: 'Merry Christmas', artistName: 'Mariah Carey', side: 'B', queued } as unknown as Now['side']
    expect(now({ side })).toMatch(/^Playing now, on the turntable: Joy by Mariah Carey, from the record Merry Christmas by Mariah Carey, side B\./)
  })

  it('counts a period, and folds two spellings into the most played one', () => {
    const rows = ROWS.filter((r) => r.plays)
    const text = answerListening(rows, parseWhen('yesterday', NOW), null)
    expect(text).toMatch(/^You have played 17 songs, yesterday \(2026-12-22\), mostly Maisie Peters\.\nArtists: Maisie Peters \(7\); Kaizers Orchestra \(5\); Synne Sørgjerd \(4\); The The \(1\)\nSongs: Lost the Breakup by Maisie Peters \(5\); /)
    expect(text).toContain('\nAlbums: The Good Witch by Maisie Peters (7); Maestro by Kaizers Orchestra (5)')
    expect(text).not.toContain('more than usual')
    expect(answerListening([], parseWhen('i går', NOW), null)).toMatch(/^none: no songs played, yesterday/)
  })

  it('names what is far more than usual, with the same limits as besett', () => {
    const w = parseWhen('this week', NOW)
    const ever = new Map([['sigrid', 100], ['maisie peters', 900], ['zara larsson', 40]])
    const week = [p('Sigrid', null, 'A', 15), p('Sigrid', null, 'B', 15), p('Maisie Peters', null, 'C', 60), p('Zara Larsson', null, 'D', 10)]
    expect(answerListening(week, w, ever)).toContain('Far more than usual: Sigrid; C by Maisie Peters')
    expect(answerListening([p('Sigrid', null, 'A', 9)], w, ever)).toContain('Far more than usual: nothing stands out')
  })

  it('stays inside the limit', () => {
    const many = Array.from({ length: 40 }, (_, i) => p(`Ein artist med langt namn ${i}`, `Eit album med langt namn ${i}`, `Ein song med eit svært langt namn som held fram ${i}`, 50 - i))
    const text = answerListening(many, parseWhen('2026', NOW), null)
    expect(text.length).toBeLessThanOrEqual(MAX_LIST)
    expect(text).toContain('Albums: ')
  })
})

describe('get_artist_plays', () => {
  const gig = (date: string, status: string): Gig => ({ date, status, artists: ['Kaizers Orchestra'], venue: 'Folken', city: 'Stavanger', concert: 'scheduled' }) as unknown as Gig
  const ask = (name: string, when?: string) => answerPlays(ROWS, name, parseWhen(when, NOW), [gig('2027-01-08', 'going'), gig('2026-10-24', 'attended'), gig('2025-08-16', 'attended')], NOW)

  it('gives one count, since when, and the gigs last', () => {
    // plays is what falls in the period; the test rows say 5.
    const text = ask('Kaizers')
    expect(text).toMatch(/^You have played Kaizers Orchestra 5 times\.\nFirst played ever: 20 September 2016\. Last played: 22 December 2026\.\nSongs: Maestro \(4\); KGB \(1\)\nAlbums: Maestro \(5\)\nSeen live at 2 gigs, the latest 24 October 2026, Folken, Stavanger\nNext gig: 8 January 2027/)
    expect(ask('kaizers orchestra', 'i år')).toMatch(/^You have played Kaizers Orchestra 5 times, this year \(/)
  })

  it('finds a name however it is written', () => {
    for (const q of ['Sorgjerd', 'synne sørgjerd', 'Synne Sørgjerds']) expect(ask(q), q).toMatch(/^You have played Synne Sørgjerd 4 times/)
    expect(ask('The The')).toMatch(/^You have played The The 1 time\./)
    expect(ask('sia')).toMatch(/^none: nothing played by "sia"/)
    expect(ask('Kaisers')).toContain('try: Kaizers Orchestra')
  })

  it('takes the most played of what a name fits, or the kind that was said', () => {
    expect(findPlayed(ROWS, 'Taylor')[0]).toMatchObject({ kind: 'artist', name: 'Taylor Swift' })
    expect(findPlayed(ROWS, 'good witch')[0]).toMatchObject({ kind: 'album', name: 'The Good Witch', ever: 140 })
    expect(findPlayed(ROWS, 'songen The Good Witch')[0]).toMatchObject({ kind: 'song', ever: 50 })
    expect(findPlayed(ROWS, 'Lost the Breakup Maisie Peters')[0]).toMatchObject({ kind: 'song' })
    expect(ask('good witch')).toContain('The name also fits: the song The Good Witch by Maisie Peters')
    expect(ask('KGB')).toMatch(/^You have played the song KGB by Kaizers Orchestra 1 time\.[^]*\nOn: Maestro \(1\)$/)
  })

  it('says when it was last, if not in the period', () => {
    expect(ask('Taylor Swift', 'today')).toBe('none: you have not played Taylor Swift, today (2026-12-23).\ntry: leave out when. Last played 20 December 2026')
  })
})

describe('get_records', () => {
  const rec = (id: number, title: string, artist: string, more: Partial<OwnedRecord> = {}): OwnedRecord =>
    ({ record_copy_id: id, title, artist, album_title: title, format: 'lp', status: 'on_shelf', year: 2020, signed: null, tracks: [], ...more })
  const RECORDS = [
    rec(1, 'Edyf', 'Cerys Hafana'),
    rec(2, 'Merry Christmas', 'Mariah Carey', { year: 1994, tracks: [{ number: 'A1', title: 'Silent Night' }] }),
    rec(3, 'take me home', 'Olivia Rodrigo', { format: 'single', signed: true, status: 'lent_out' }),
  ]
  const play = (copy: number | null, at: string, side: string | null, artist = 'x', album = 'y'): ShelfPlay =>
    ({ id: at, artist, album, startedAt: d(at), endedAt: null, tekarenRecordCopyId: copy, side })
  const PLAYS = [
    play(2, '2026-12-23T14:29:00Z', 'A'), play(2, '2026-12-23T15:00:00Z', 'B'), play(2, '2026-12-12T14:00:00Z', 'A'),
    play(1, '2026-12-07T18:00:00Z', null), play(null, '2026-12-23T09:00:00Z', null, 'Sigrid', 'Sucker Punch'),
  ]
  const get = (query?: string, when?: string) => answerRecords(RECORDS, PLAYS, { query, when }, NOW)

  it('lists what is owned, the most played first', () => {
    for (const q of [undefined, 'plater', 'my vinyl records']) {
      expect(get(q), q).toBe([
        'You own 3 records, the most played on the turntable first:',
        '1. Merry Christmas, Mariah Carey (1994); played 2 times, last 23 December 2026',
        '2. Edyf, Cerys Hafana (2020); played 1 time, last 7 December 2026',
        '3. take me home, Olivia Rodrigo (2020); single; signed; lent out; never played',
      ].join('\n'))
    }
    expect(get('mariah')).toMatch(/^You own 1 record for "mariah":/)
    expect(get('silent night')).toContain('Merry Christmas')
    expect(get('Maria Carey')).toContain('Merry Christmas')
    expect(get('Ceris Hafana')).toBe('none: you own no record for "Ceris Hafana".\ntry: Cerys Hafana')
  })

  it('counts two sides in one sitting as one play', () => {
    expect(get(undefined, 'today')).toBe([
      'You have played records 2 times, today (2026-12-23), newest first:',
      '1. 23 December 2026 15:29: Merry Christmas, Mariah Carey, side A and B',
      '2. 23 December 2026 10:00: Sucker Punch, Sigrid',
    ].join('\n'))
    expect(get(undefined, 'this month')).toContain('Played most: Merry Christmas, Mariah Carey (2)')
    expect(get('edyf', 'today')).toContain('The latest was 7 December 2026 19:00: Edyf')
  })

  it('pages a long shelf inside the limit', () => {
    const many = Array.from({ length: 40 }, (_, i) => rec(i, `${'Eit langt platenamn '.repeat(5)}${i}`, 'Ein artist med eit langt namn som held fram'))
    const text = answerRecords(many, [], {}, NOW)
    expect(text).toContain('and 25 more: page 2 of 3')
    expect(text.length).toBeLessThanOrEqual(MAX_LIST + 300)
    expect(() => answerRecords(many, [], { page: 4 }, NOW)).toThrow('only 3 pages')
  })
})

describe('get_music_races', () => {
  const RACES: Race[] = [
    { a: { label: 'Taylor Swift', plays: 10465 }, b: { label: 'Maisie Peters', plays: 11638 }, names: [], over: true, passed: d('2026-08-13T10:55:40Z'), closing: null },
    { a: { label: 'The Good Witch', plays: 3234 }, b: { label: 'Florescence', plays: 3024 }, names: ['Maisie Peters'], over: false, passed: null, closing: -0.8 },
  ]
  it('puts the race under way first, and says who leads', () => {
    expect(answerRaces(RACES, undefined, NOW)).toBe([
      'Going on: The Good Witch leads Florescence by 210 plays. Plays: The Good Witch 3234, Florescence 3024. Florescence has not been closing in the last 90 days.',
      'Finished: Maisie Peters won over Taylor Swift, and took the lead 13 August 2026. Plays now: Maisie Peters 11638, Taylor Swift 10465.',
    ].join('\n'))
    expect(answerRaces([{ ...RACES[1], closing: 2 }], 'florescence', NOW)).toContain('Florescence catches up around 7 April 2027')
    expect(answerRaces(RACES, 'Taylor vs Maisie', NOW)).toMatch(/^Finished: [^\n]*$/)
    expect(answerRaces(RACES, 'Sigrid', NOW)).toContain('try: Taylor Swift vs Maisie Peters or The Good Witch vs Florescence')
    expect(answerRaces([], undefined, NOW)).toBe('none: no races are set up.')
  })
})

it('reads all time as no period', () => expect(answerPlays(ROWS, 'Lover', ALL, [], NOW)).toMatch(/^none: you have not played/))
