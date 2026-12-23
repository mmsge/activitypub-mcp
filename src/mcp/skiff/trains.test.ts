import { describe, expect, it } from 'vitest'
import { osloWallTimeToDate } from '../../lib/oslo-time.js'
import { MAX_LIST } from './text.js'
import { answerTotals, answerTrips, matchTrips, type Trip } from './trains.js'

const NOW = new Date('2026-12-23T16:00:00Z')

function trip(leaves: string, arrives: string | null, from: string, to: string, extra: Partial<Trip> = {}): Trip {
  const at = (s: string): Date => osloWallTimeToDate(s.replace(' ', 'T'))!
  return {
    from, to, leaves, arrives, departureAt: at(leaves), arrivalAt: arrives ? at(arrives) : null,
    journey: null, code: null, name: null, operator: 'Vygruppen AS', mode: 'Train', km: 100, delay: 0, night: false, tags: [], ...extra,
  }
}

const TOUR = { journey: 'Unraveled Tour' }
const TRIPS = [
  trip('2027-03-20 07:27', '2027-03-20 13:20', 'Oslo S', 'Stockholm Central', { ...TOUR, operator: 'Statens Järnvägar', km: 568 }),
  trip('2027-03-19 23:01', '2027-03-20 06:27', 'Bergen', 'Oslo S', { ...TOUR, km: 483, night: true }),
  trip('2026-12-06 23:03', '2026-12-07 06:23', 'Oslo S', 'Bergen', { km: 483, night: true }),
  trip('2026-04-06 14:23', '2026-04-06 16:03', 'Alvesta', 'Malmö C', { journey: 'Disneyland og London 26', operator: 'Øresundståg', km: 181, delay: 12, tags: ['interrail'] }),
  trip('2026-04-05 18:14', '2026-04-05 20:37', 'Københavns Hovedbanegård', 'Alvesta', { journey: 'Disneyland og London 26', operator: 'Øresundståg', km: 223 }),
  trip('2025-06-01 08:00', '2025-06-01 14:30', 'Bergen', 'Oslo S', { km: 483 }),
  trip('2025-05-01 08:00', '2025-05-01 08:10', 'Ski', 'Skien', { km: 9, mode: 'Ferry', operator: null }),
]
const find = (place?: string, when?: string, page?: number): string => answerTrips(TRIPS, { place, when, page }, NOW)
const count = (place: string): number => matchTrips(TRIPS, place).trips.length

describe('find_train_trips', () => {
  it('counts what has left, and names the next without counting it', () => {
    const text = find()
    expect(text).toMatch(/^You have taken 5 train trips\. Newest first:\n1\. 6 December 2026 23:03: Oslo S to Bergen, arrives 06:23, 483 km, night train\./)
    expect(text).toContain('next booked, not counted: 19 March 2027 23:01 Bergen to Oslo S')
    expect(text).toContain('181 km, 12 min late.')
  })

  it('lists what is booked, soonest first', () => {
    for (const when of ['upcoming', 'neste', 'komande']) {
      expect(find(undefined, when)).toMatch(/^2 train trips booked, soonest first:\n1\. 19 March 2027 23:01, in 86 days: Bergen to Oslo S/)
    }
    expect(find('neste togtur')).toMatch(/^2 train trips booked, soonest/)
    expect(find(undefined, 'neste')).toContain('journeys: Unraveled Tour from 19 March 2027')
  })

  it('reads a place as a station, a route, a journey or an operator', () => {
    expect(count('Oslo')).toBe(4)
    expect(count('til Oslo')).toBe(2)
    expect(count('Bergen til Oslo')).toBe(2)
    expect(count('frå Oslo til Bergen')).toBe(1)
    for (const both of ['Bergen Oslo', 'mellom Bergen og Oslo', 'Bergen - Oslo', 'Oslo and Bergen']) expect(count(both), both).toBe(3)
    expect(count('Disneyland og London 26')).toBe(2)
    expect(count('disneyland')).toBe(2)
    expect(count('SJ')).toBe(1)
    expect(count('interrail')).toBe(1)
  })

  it('folds letters, knows the English names, and prefers a whole name', () => {
    for (const name of ['København', 'Kobenhavn', 'Copenhagen']) expect(count(name), name).toBe(1)
    expect(count('Malmo')).toBe(1)
    expect(matchTrips(TRIPS, 'Skien').trips).toHaveLength(1)
    const two = [trip('2025-01-01 08:00', null, 'Skien', 'Porsgrunn'), trip('2025-01-02 08:00', null, 'Ski', 'Moss')]
    expect(matchTrips(two, 'Ski').trips.map((t) => t.to)).toEqual(['Moss'])
  })

  it('gives each direction by itself when none was asked for', () => {
    const trips = [trip('2026-12-10 08:00', '2026-12-10 08:23', 'Oslo S', 'Oslo lufthavn'), ...TRIPS]
      .sort((a, b) => b.departureAt.getTime() - a.departureAt.getTime())
    const text = answerTrips(trips, { place: 'Oslo' }, NOW)
    expect(text).toMatch(/^You have taken 1 train trip to "Oslo", and 1 train trip from "Oslo"\.\nThe newest to: 1 June 2025 08:00, Bergen to Oslo S\.\nThe newest from: 6 December 2026 23:03, Oslo S to Bergen\.\nNot counted, both ends in "Oslo": 1 trip\.\nBoth ways together\. Newest first:\n1\. 10 December 2026/)
    expect(matchTrips(trips, 'til Oslo').trips).toHaveLength(2)
    expect(answerTrips(trips, { place: 'til Oslo' }, NOW)).toMatch(/^You have taken 1 train trip for "til Oslo"\. Newest first/)
    expect(answerTrips(trips, { place: 'Oslo', when: '2025' }, NOW)).toMatch(/^You have taken 1 train trip to "Oslo", and 0 train trips from "Oslo", 2025/)
  })

  it('knows a night train', () => {
    expect(find('nattog')).toMatch(/^You have taken 1 train trip by night train\./)
    expect(find('nattog til Bergen')).toMatch(/^You have taken 1 train trip for "nattog til Bergen" by night train/)
  })

  it('says a route with a change is not one trip', () => {
    expect(find('Bergen til Stockholm')).toBe('none: no train trips for "Bergen til Stockholm".\ntry: one station, a journey or an operator. A route with a change is not one trip')
    expect(find('Bergn')).toContain('try: Bergen')
    expect(find('Alvesta', '2025')).toContain('try: leave out when')
  })

  it('takes the year out of the place', () => {
    expect(find('Bergen 2025')).toMatch(/^You have taken 0 train trips to "Bergen", and 1 train trip from "Bergen", 2025/)
  })

  it('says which train the user is on', () => {
    const on = new Date('2026-12-06T23:00:00Z')
    expect(answerTrips(TRIPS, {}, on)).toMatch(/^On the train now: Oslo S to Bergen, arrives 06:23\.\nYou have taken 5/)
    expect(answerTrips(TRIPS, { when: 'upcoming' }, on)).toMatch(/^2 train trips booked/)
    expect(answerTrips(TRIPS, { when: 'today' }, new Date('2026-12-06T22:30:00Z'))).toMatch(/^On the train now/)
  })

  it('stays inside the limit with long names, and pages', () => {
    const many = Array.from({ length: 25 }, (_, i) => trip(`2026-05-${String(28 - i).padStart(2, '0')} 08:00`, `2026-05-${String(28 - i).padStart(2, '0')} 12:00`,
      'Bruxelles-Midi - Brussel-Zuid', 'Københavns Hovedbanegård', { operator: 'Société Nationale des Chemins de Fer Luxembourgeois', journey: `A rather long journey name number ${i}` }))
    const text = answerTrips(many, {}, NOW)
    expect(text).toContain('and 15 more: page 2 of 3')
    expect(text.length).toBeLessThanOrEqual(MAX_LIST)
    expect(answerTrips(many, { page: 2 }, NOW)).toContain('\n11. ')
  })
})

describe('get_train_totals', () => {
  it('adds up what has left, and nothing booked', () => {
    const text = answerTotals(TRIPS, {}, NOW)
    expect(text).toMatch(/^You have travelled 1379 km by train, on 5 trips, 18 hours and 3 minutes on the train\.\nFirst trip: 1 May 2025, Ski to Skien/)
    expect(text).toContain('Night trains: 1')
    expect(text).toContain('Ferries, part of the numbers above: 9 km')
    expect(text).toContain('Years, most km first: 2026 887 km on 3 trips, 2025 492 km on 2 trips')
    expect(text).toContain('Next booked, not counted: 19 March 2027 Bergen to Oslo S')
    expect(text).not.toContain('Stockholm')
    expect(text.length).toBeLessThanOrEqual(MAX_LIST)
  })

  it('keeps to the period', () => {
    expect(answerTotals(TRIPS, { when: 'i år' }, NOW)).toMatch(/^You have travelled 887 km by train, this year \(2026-01-01 to 2026-12-31\), on 3 trips/)
    expect(answerTotals(TRIPS, { when: 'i år' }, NOW)).toContain('Months, most km first: 2026-12 483 km on 1 trip, 2026-04 404 km on 2 trips')
    expect(answerTotals(TRIPS, { when: '2019' }, NOW)).toMatch(/^none: no train trips, 2019/)
  })

  it('says when all of it is still ahead', () => {
    for (const when of ['neste år', 'upcoming']) {
      expect(answerTotals(TRIPS, { when }, NOW)).toMatch(/^Nothing travelled yet, .*\. Booked: 1051 km on 2 train trips, the first 19 March 2027, Bergen to Oslo S\.$/)
    }
  })
})
