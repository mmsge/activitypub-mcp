import { describe, expect, it } from 'vitest'
import type { TheatreVisit } from '../tools/theatre.js'
import { ask, near } from './match.js'
import { answerGig, answerGigs, answerTheatre, playTitle, type Gig } from './stage.js'
import { MAX_LIST, MAX_ONE } from './text.js'

const NOW = new Date('2026-12-23T12:00:00Z') // a Wednesday

let id = 0
const gig = (date: string, artist: string, venue: string, city: string, more: Partial<Gig> = {}): Gig => ({
  url: `https://gigowl.example/gig/${++id}`, date, title: `${artist}, ${venue}, ${city}, ${date}`, artists: [artist],
  headliners: [artist], venue, city, tour: null, festival: null, notes: null, doors: null, start: null,
  status: 'attended', concert: 'scheduled', reviews: [], sets: [], ...more,
})
const songs = (...titles: string[]): Gig['sets'] =>
  [{ artist: null, songs: titles.map((title, i) => ({ title, encore: i === titles.length - 1 && i > 0, cover: null })) }]

const K = 'Kaizers Orchestra'
const GIGS: Gig[] = [
  gig('2027-05-08', 'Maisie Peters', 'The O2 Arena', 'London', { status: 'going', title: 'Maisie Peters Live in London' }),
  gig('2027-03-20', 'Olivia Rodrigo', 'Avicii Arena', 'Stockholm', { status: 'going', artists: ['Olivia Rodrigo', 'Grace Ives'] }),
  gig('2027-01-08', K, 'Folken', 'Stavanger', { status: 'going', title: 'Bastard Natt' }),
  gig('2026-12-15', 'Maisie Peters', 'Zoom (online)', '', { city: null, title: 'Holiday Party', reviews: ['Betre enn Kaizers.\n\nRiver!'], sets: songs('River') }),
  gig('2026-10-24', K, 'Filmstudion', 'Göteborg', { artists: [K, 'Punkdisko'], reviews: ['Fantastisk.'], sets: songs('Begravelsespolka', '170') }),
  gig('2026-06-05', K, 'Koengen', 'Bergen', { sets: songs('170', 'Resistansen') }),
  gig('2026-02-01', 'Avlyst', 'USF Verftet', 'Bergen', { status: 'going', concert: 'cancelled' }),
  gig('2026-01-10', 'Berre kanskje', 'USF Verftet', 'Bergen', { status: 'interested' }),
  gig('2025-08-01', 'Paris Paloma', 'USF Verftet', 'Bergen'),
  gig('2004-11-27', K, 'Folken', 'Stavanger', { status: null }),
]
const find = (query?: string, when?: string) => answerGigs(GIGS, { query, when }, NOW)

describe('find_gigs', () => {
  it('lists what is to come, soonest first, with the days left', () => {
    for (const when of ['upcoming', 'neste']) {
      expect(find(undefined, when)).toMatch(
        /^3 gigs to come, soonest first:\n1\. 8 January 2027, in 16 days: Bastard Natt: Kaizers Orchestra, Folken, Stavanger https.*\n2\. .*Olivia Rodrigo with Grace Ives, Avicii Arena, Stockholm/)
    }
    expect(find('neste konsert')).toMatch(/^3 gigs to come/)
    expect(find('next Kaizers')).toMatch(/^1 gig to come for "kaizers"/)
  })

  it('counts what was seen, and keeps the booked one out of the count', () => {
    const text = find('Kaizers')
    expect(text).toMatch(/^You have been to 3 gigs for "kaizers"\. Newest first:\n1\. 24 October 2026: Kaizers Orchestra with Punkdisko, Filmstudion, Göteborg /)
    expect(text).toMatch(/\nstill to come: 8 January 2027, in 16 days: Bastard Natt/)
    // A write-up that names the band is not a time the band was seen.
    expect(text).not.toContain('Holiday Party')
  })

  it('leaves out cancelled nights and those only thought about', () => {
    const text = find('USF')
    expect(text).toMatch(/^You have been to 1 gig for "usf"/)
    expect(text).toContain('Paris Paloma')
  })

  it('searches places, songs and at last the text', () => {
    expect(find('goteborg')).toMatch(/^You have been to 1 gig /)
    expect(find('Kaizers Bergen')).toMatch(/^You have been to 1 gig .*\n1\. 5 June 2026/)
    expect(find('170')).toMatch(/^You have heard "170" live at 2 gigs\./)
    expect(find('betre')).toMatch(/^You have been to 1 gig mentioning "betre"/)
  })

  it('takes a year out of the query, and tries the coming month', () => {
    expect(find('Kaizers 2026')).toMatch(/^You have been to 2 gigs for "kaizers", 2026/)
    expect(find(undefined, 'januar')).toMatch(/^You have been|^1 gig to come/)
    expect(find(undefined, 'mai')).toMatch(/^1 gig to come, 2027-05-01 to 2027-05-31, soonest/)
    expect(find(undefined, 'last weekend')).toMatch(/^none/)
  })

  it('says what would have worked', () => {
    expect(find('Kaisers')).toBe('none: no gigs for "kaisers".\ntry: Kaizers Orchestra')
    expect(find('Kaizers', '2019')).toMatch(/^none: .*\ntry: leave out when\. The nearest is 8 January 2027/)
    expect(find('Metallica')).toContain('try: an artist, a venue or a city')
    expect(() => find('Kaizers', 'soonish')).toThrow('upcoming')
  })

  it('stays short, turns pages and sums up a long list', () => {
    const many = Array.from({ length: 23 }, (_, i) => gig(`20${10 + (i % 9)}-05-${10 + i}`, `Eit svært langt artistnamn ${i % 4}`,
      'Ein stad med langt namn', 'Bergen', { festival: 'Festivalen med det lange namnet', title: 'Ein kveld med eit heilt eige namn' }))
    const text = answerGigs([...many, ...GIGS], {}, NOW)
    expect(text).toMatch(/^You have been to 28 gigs\. The newest of them:/)
    expect(text).toContain('and 18 more: page 2 of 3')
    expect(text).toMatch(/seen most: Eit svært langt artistnamn 0 6 times/)
    expect(text.length).toBeLessThanOrEqual(MAX_LIST)
    expect(answerGigs(many, { page: 3 }, NOW)).toMatch(/\n23\. [^\n]*$/)
    expect(() => answerGigs(many, { page: 4 }, NOW)).toThrow('only 3 pages')
  })
})

describe('get_gig', () => {
  const get = (g: string, gigs = GIGS) => answerGig(gigs, { gig: g }, NOW)

  it('takes a date, an artist, both, a year or a link', () => {
    for (const g of ['2026-10-24', '24 October 2026', 'Kaizers 24. oktober 2026', 'Kaizers', 'Kaisers 2026-10-24', 'Kaizers Göteborg', 'siste Kaizers-konsert'.replace('-', ' '), GIGS[4].url]) {
      expect(get(g), g).toMatch(/^24 October 2026: Kaizers Orchestra with Punkdisko/)
    }
    expect(get('Kaizers 2004')).toMatch(/^27 November 2004/)
    expect(get('neste Kaizers')).toMatch(/^8 January 2027, in 16 days: Bastard Natt/)
  })

  it('gives the setlist, the write-up and the other dates', () => {
    const text = get('Kaizers')
    expect(text).toContain('You wrote: Fantastisk.\nSetlist, 2 songs:\n1. Begravelsespolka\n2. 170 (encore)\nhttps://')
    expect(text).toContain('This is the latest that fits. The others: 8 January 2027, 5 June 2026, 27 November 2004')
    expect(get('2004-11-27')).toContain('You wrote nothing about it.\nThe setlist is not on record.')
    expect(get('2027-03-20')).not.toContain('You wrote')
  })

  it('says what to try, and keeps a long night inside the limit', () => {
    expect(get('2026-10-25')).toContain('try: find_gigs with when 2026')
    expect(get('Kaisers')).toContain('try: Kaizers Orchestra')
    const long = gig('2025-01-01', 'A', 'B', 'C', { reviews: ['ord '.repeat(900)], notes: 'ord '.repeat(400), sets: songs(...Array(90).fill('Ein ganske lang songtittel')) })
    expect(get('2025-01-01', [long]).length).toBeLessThanOrEqual(MAX_ONE)
    expect(get('2025-01-01', [long])).toContain('and more songs')
  })
})

describe('find_theatre', () => {
  const visit = (title: string, seen: string | null, more: Partial<TheatreVisit> = {}) => ({
    title, orig_title: null, seen_at: seen, status: 'complete', comment: null, troupe: [], venue: [], playwright: [],
    orig_creator: [], director: [], actor: [], cast: [], composer: [], choreographer: [], performer: [],
    description: null, mark_url: 'https://neodb.example/1', ...more,
  }) as unknown as TheatreVisit
  const DNS = 'Den Nationale Scene'
  const VISITS = [
    visit('1349 – det kom et skip Den Nationale Scene 2026', '2026-11-25T22:00:43Z', { troupe: [DNS], playwright: ['Dagfinn Lyngbø'], actor: ['Kjersti Elvik', 'Tormod Løvold'], cast: [{ name: 'Tormod Løvold', role: 'Rattus' }], comment: 'Heilt fantastisk.' }),
    visit('Gitarmannen Gitarmannen', '2026-01-24T19:00:00Z', { troupe: [DNS], comment: 'Eit stykke av Jon Fosse.' }),
    visit('Re:Creation', null, { performer: ['Dara Ó Briain'] }),
  ]
  const see = (query?: string, when?: string) => answerTheatre(VISITS, { query, when }, NOW)

  it('counts the visits to a theatre', () => {
    const text = see('Den Nationale Scene')
    expect(text).toMatch(/^2 theatre visits for "den nationale scene", newest first:\n1\. 25 November 2026: 1349/)
    expect(text).toContain('by: Dagfinn Lyngbø')
    expect(text).toContain('You wrote: Heilt fantastisk. https://neodb.example/1')
    expect(text).toContain('2. 24 January 2026: Gitarmannen, Den Nationale Scene. You wrote')
  })

  it('finds a person, with the part, and what was written', () => {
    expect(see('lovold')).toContain('with: Tormod Løvold as Rattus, Kjersti Elvik')
    expect(see('Fosse')).toMatch(/^1 theatre visit /)
    expect(see('dara o briain')).toContain('date unknown: Re:Creation')
    expect(see(undefined, '2026')).toMatch(/^2 theatre visits, 2026 /)
  })

  it('does not pretend to know what is booked', () => {
    expect(see(undefined, 'upcoming')).toContain('only holds theatre already seen')
    expect(see('Den Nasjonale Scene')).toContain('try: Den Nationale Scene')
  })

  it('stays short', () => {
    const many = Array.from({ length: 14 }, () => visit('Ein tittel som er lang '.repeat(4), '2026-01-24T19:00:00Z', {
      troupe: [DNS], playwright: ['Ein Forfattar', 'Ein Annan'], comment: 'ord '.repeat(300) }))
    const text = answerTheatre(many, {}, NOW)
    expect(text).toMatch(/^14 theatre visits in total\. The newest of them:/)
    expect(text).toContain('seen most: Den Nationale Scene 14 times')
    expect(text.length).toBeLessThanOrEqual(MAX_LIST + 300)
  })

  it('writes a doubled title once', () => {
    expect(playTitle('Paddington the Musical Paddington the Musical (West End)')).toBe('Paddington the Musical (West End)')
    expect(playTitle('Love Actually live in concert')).toBe('Love Actually live in concert')
  })

  it('leaves the theatre and the season out of the title', () => {
    expect(playTitle('Julekort på Lille DNS Den Nationale Scene 2026', [DNS])).toBe('Julekort på Lille DNS')
    expect(playTitle('1349 – det kom et skip til Bjørgvin Den Nationale Scene 2026', [DNS])).toBe('1349 – det kom et skip til Bjørgvin')
    expect(playTitle('Den Nationale Scene', [DNS])).toBe('Den Nationale Scene')
    expect(playTitle('Sommaren 2026', [DNS])).toBe('Sommaren 2026')
    expect(see('1349')).toContain('1. 25 November 2026: 1349 – det kom et skip, Den Nationale Scene;')
  })
})

it('drops the words that only say what kind of thing is asked about', () => {
  expect(ask('konsertar med Kaizers i Bergen').phrase).toBe('kaizers bergen')
  expect(ask('konsert').words).toEqual([])
  expect(near(ask('Maise Peters'), ['Maisie Peters', 'Paris Paloma'])).toEqual(['Maisie Peters'])
})
