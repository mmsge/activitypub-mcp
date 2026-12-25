import { describe, expect, it } from 'vitest'
import { gtin14, numberTracks } from './vinyl-loose.js'

const tracks = ['Ein', 'To', 'Tre'].map((title, i) => ({ position: i + 1, number: null, title, length_s: 200 }))

describe('gtin14', () => {
  it('reads a UPC and its EAN as one code, and anything else as none', () => {
    expect(gtin14('881061549406')).toBe('00881061549406')
    expect(gtin14('0 881061 549406')).toBe('00881061549406')
    for (const code of [null, '', '123', '123456789012345']) expect(gtin14(code)).toBeNull()
  })
})

describe('numberTracks', () => {
  it('numbers the tracks by side', () => {
    expect(numberTracks(tracks, { B: [3], A: [1, 2] })?.map((t) => t.number)).toEqual(['A1', 'A2', 'B1'])
  })
  it('refuses a split that is not every track once, in order', () => {
    const bad: Record<string, number[]>[] = [{ A: [1, 2] }, { A: [1, 3], B: [2] }, { A: [1, 2], B: [3, 4] }]
    for (const split of bad) {
      expect(numberTracks(tracks, split), JSON.stringify(split)).toBeNull()
    }
  })
})
