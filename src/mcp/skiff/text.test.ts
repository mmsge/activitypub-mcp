import { describe, expect, it } from 'vitest'
import { fold, list, MAX_LIST, oneLine, queryWords, stamp } from './text.js'

describe('Skiff text helpers', () => {
  it('folds letters', () => {
    expect(fold('Sørgjerd ÆØÅ Öresund é')).toBe('sorgjerd aeoa oresund e')
  })

  it('takes the words of a query, without # and Scandinavian endings', () => {
    const match = (q: string | undefined) => queryWords(q).map((w) => w.match)
    expect(queryWords('Bergensbanen')).toEqual([{ shown: 'bergensbanen', match: 'bergensban' }])
    expect(match('bergensbana')).toEqual(['bergensban'])
    expect(match('#TogTut "Oslo", Oslo?')).toEqual(['togtut', 'oslo'])
    // Short words are left whole: "reise" must not become "reis".
    expect(match('reise')).toEqual(['reise'])
    expect(match(undefined)).toEqual([])
    expect(match(' # ')).toEqual([])
  })

  it('cuts on a word, on one line', () => {
    expect(oneLine('one\ntwo  three', 50)).toBe('one two three')
    expect(oneLine('one two three four', 12)).toBe('one two…')
  })

  it('writes the time in Oslo', () => {
    expect(stamp('2026-12-04T05:44:02Z')).toBe('2026-12-04 Fri 06:44')
    expect(stamp('2026-06-30T22:30:00Z')).toBe('2026-07-01 Wed 00:30')
  })

  it('keeps a full list of long posts inside the limit, and a short list nearly whole', () => {
    const item = { before: '2026-12-04 Fri 06:44 bookwyrm, reply, followers only:', text: 'ord '.repeat(400), after: `https://skvip.lol/@markus/${'1'.repeat(18)}` }
    const ten = list('12 posts with "something long to search for" on bookwyrm, last 30 days:', Array(10).fill(item), 11, 'more: page 3 of 3')
    expect(ten.length).toBeLessThanOrEqual(MAX_LIST)
    expect(ten).toContain('11. 2026')
    expect(list('1 post:', [item]).length).toBeGreaterThan(600)
  })
})
