import { describe, expect, it } from 'vitest'
import { isoDays, parseWhen, WhenError } from './when.js'

// Wednesday 23 December 2026, 13:00 in Oslo.
const NOW = new Date('2026-12-23T12:00:00Z')
const range = (when: string | undefined, now = NOW, fallback?: string) => {
  const w = parseWhen(when, now, fallback)
  return [w.from?.toISOString() ?? null, w.to?.toISOString() ?? null]
}

describe('parseWhen', () => {
  it('reads days in Oslo time', () => {
    expect(range('today')).toEqual(['2026-12-22T23:00:00.000Z', '2026-12-23T23:00:00.000Z'])
    expect(range('i går')).toEqual(range('yesterday'))
    // Half past midnight in Oslo is still the day before in UTC.
    expect(range('today', new Date('2026-12-23T23:30:00Z'))[0]).toBe('2026-12-23T23:00:00.000Z')
  })

  it('knows the same words in English, Nynorsk and Bokmål', () => {
    for (const [en, ...rest] of [
      ['this week', 'denne veka', 'denne uka'], ['last week', 'førre veke', 'forrige uke'],
      ['weekend', 'i helga', 'helgen'], ['last month', 'førre månad', 'forrige måned'],
      ['this year', 'i år'], ['last year', 'i fjor'], ['last 30 days', 'siste 30 dagar', 'siste 30 dager'],
      ['monday', 'måndag', 'mandag'],
    ]) for (const other of rest) expect(range(other), other).toEqual(range(en))
  })

  it('starts the week on Monday, and takes the weekend that was', () => {
    expect(parseWhen('this week', NOW).label).toBe('this week (2026-12-21 to 2026-12-27)')
    expect(parseWhen('weekend', NOW).label).toBe('the weekend (2026-12-19 to 2026-12-20)')
    // On a Sunday it is the one under way.
    expect(parseWhen('weekend', new Date('2026-12-27T12:00:00Z')).label).toBe('the weekend (2026-12-26 to 2026-12-27)')
  })

  it('crosses New Year', () => {
    const now = new Date('2027-01-01T12:00:00Z') // a Friday
    expect(parseWhen('this week', now).label).toBe('this week (2026-12-28 to 2027-01-03)')
    expect(parseWhen('last month', now).label).toBe('last month (2026-12-01 to 2026-12-31)')
    expect(parseWhen('yesterday', now).label).toBe('yesterday (2026-12-31)')
    expect(parseWhen('december', now).label).toBe('2026-12-01 to 2026-12-31')
  })

  it('keeps a day 23 or 25 hours long when the clocks change', () => {
    const hours = (d: string) => { const [a, b] = range(d); return (Date.parse(b!) - Date.parse(a!)) / 3_600_000 }
    expect(hours('2026-03-29')).toBe(23)
    expect(hours('2026-10-25')).toBe(25)
    expect(hours('2026-12-23')).toBe(24)
  })

  it('reads years, months, dates, ranges and counts back', () => {
    expect(range('2026')).toEqual(['2025-12-31T23:00:00.000Z', '2026-12-31T23:00:00.000Z'])
    expect(range('2026-06')).toEqual(['2026-05-31T22:00:00.000Z', '2026-06-30T22:00:00.000Z'])
    expect(range('juni 2026')).toEqual(range('2026-06'))
    expect(parseWhen('desember 2025', NOW).label).toBe('2025-12-01 to 2025-12-31')
    expect(parseWhen('2026-06-05 to 2026-06-01', NOW).label).toBe('2026-06-01 to 2026-06-05')
    expect(parseWhen('last 7 days', NOW).label).toBe('last 7 days (2026-12-17 to 2026-12-23)')
    expect(parseWhen('monday', NOW).label).toBe('monday (2026-12-21)')
  })

  it('has no limits for all time, and uses the fallback for nothing', () => {
    expect(range('all')).toEqual([null, null])
    expect(range(undefined)).toEqual([null, null])
    expect(range('  ')).toEqual([null, null])
    expect(range(undefined, NOW, 'last 30 days')).toEqual(range('last 30 days'))
  })

  it('looks ahead', () => {
    expect(parseWhen('upcoming', NOW)).toMatchObject({ to: null, label: 'upcoming' })
    const label = (t: string, coming = false) => parseWhen(t, NOW, 'all', coming).label
    expect(label('i morgon')).toBe('tomorrow (2026-12-24)')
    expect(label('neste veke')).toBe('next week (2026-12-28 to 2027-01-03)')
    expect(label('neste månad')).toBe('next month (2027-01-01 to 2027-01-31)')
    expect(label('neste år')).toBe('next year (2027-01-01 to 2027-12-31)')
    expect(label('next 7 days')).toBe('next 7 days (2026-12-23 to 2026-12-29)')
    expect(label('neste helg')).toBe('the coming weekend (2026-12-26 to 2026-12-27)')
    expect(label('next wednesday')).toBe('next wednesday (2026-12-30)')
    // The same words mean the coming one only where that is asked for.
    expect([label('weekend'), label('weekend', true)]).toEqual(
      ['the weekend (2026-12-19 to 2026-12-20)', 'the coming weekend (2026-12-26 to 2026-12-27)'])
    expect([label('mars'), label('mars', true)]).toEqual(['2026-03-01 to 2026-03-31', '2027-03-01 to 2027-03-31'])
    expect(label('last weekend', true)).toBe('the weekend (2026-12-19 to 2026-12-20)')
  })

  it('reads a day the way the answers write it', () => {
    for (const day of ['24 October 2026', '24. oktober 2026', '24. Okt. 2026', '2026-10-24']) {
      expect(parseWhen(day, NOW).label, day).toBe('2026-10-24')
    }
    expect(isoDays('Kaizers 3. mai 2025 i Bergen')).toBe('Kaizers 2025-05-03 i Bergen')
    expect(isoDays('24 stolar 2026')).toBe('24 stolar 2026')
    expect(() => parseWhen('31 February 2026', NOW)).toThrow(WhenError)
  })

  it('refuses what it does not know, and says what works', () => {
    for (const bad of ['2026-13', '2026-02-31', 'soon', 'marius', 'last 0 days']) {
      expect(() => parseWhen(bad, NOW), bad).toThrow(WhenError)
    }
    expect(() => parseWhen('soon', NOW)).toThrow(/this week, weekend/)
  })
})
